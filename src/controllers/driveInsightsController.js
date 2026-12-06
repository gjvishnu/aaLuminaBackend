import prisma from '../db.js';
import { formatDate } from '../utils/formatDate.js';
import { meetsRoleCriteria } from '../utils/roleEligibility.js';
import { SELECTION_PROCESS_DETAILS } from './jobController.js';

// The Campus Drive details screen (/campusdrive/:driveId): one job role of a drive at a time.
//
// - Eligible: ACTIVE, placement-eligible students who meet the role's criteria
//   (same rules as the Jobs screen and the Campus Drives list).
// - Applied: applications with any status except WITHDRAWN.
// - An application has "reached" the shortlist when its status is SHORTLISTED, INTERVIEW
//   or SELECTED, or a selection round has been set; it has reached round k when it is
//   SELECTED or its currentRound is k or more (so a student rejected in round 3 still
//   counts as having reached rounds 1-3).

class DriveInsightsError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

const NO_DEPARTMENT = { id: null, name: 'No department' };

const STATUS_LABELS = {
  APPLIED: 'Applied',
  SHORTLISTED: 'Shortlisted',
  INTERVIEW: 'Interview In Progress',
  SELECTED: 'Selected',
  REJECTED: 'Rejected',
  WITHDRAWN: 'Withdrawn',
};

const DRIVE_STATUS_LABELS = {
  DRAFT: 'Draft',
  UPCOMING: 'Upcoming',
  ONGOING: 'Ongoing',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
};

const JOB_TYPE_LABELS = {
  FULL_TIME: 'Full Time',
  PART_TIME: 'Part Time',
  INTERNSHIP: 'Internship',
  CONTRACT: 'Contract',
  APPRENTICESHIP: 'Apprenticeship',
};

// The donut: every application except withdrawn ones, by current status.
const STATUS_SEGMENTS = [
  { key: 'APPLIED', label: 'Not Started', color: '#dfe3ec' },
  { key: 'SHORTLISTED', label: 'Shortlisted', color: '#22b8cf' },
  { key: 'INTERVIEW', label: 'Interview In Progress', color: '#ffb03b' },
  { key: 'SELECTED', label: 'Selected', color: '#4db87b' },
  { key: 'REJECTED', label: 'Rejected', color: '#ef5360' },
];

// Student list tabs, in display order.
const STUDENT_GROUPS = [
  { key: 'APPLIED', label: 'Applied Students' },
  { key: 'SHORTLISTED', label: 'Shortlisted Students' },
  { key: 'INTERVIEW', label: 'Interview In Progress' },
  { key: 'SELECTED', label: 'Selected Students' },
  { key: 'REJECTED', label: 'Rejected Students' },
  { key: 'NOT_APPLIED', label: 'Not Applied Students' },
];

export const studentGroupKeys = STUDENT_GROUPS.map(({ key }) => key);

const roundTo1 = (value) => Math.round(value * 10) / 10;
const percent = (part, whole) => (whole === 0 ? null : roundTo1((part / whole) * 100));
const percentLabel = (value) => (value === null ? '—' : `${value.toFixed(1)}%`);


const roundTitle = (processKey) => SELECTION_PROCESS_DETAILS[processKey]?.title ?? processKey;

const isActive = (application) => application.status !== 'WITHDRAWN';
const reachedShortlist = (application) =>
  ['SHORTLISTED', 'INTERVIEW', 'SELECTED'].includes(application.status) ||
  application.currentRound !== null;
const reachedRound = (application, round) =>
  application.status === 'SELECTED' || (application.currentRound ?? 0) >= round;

const studentSelect = {
  id: true,
  name: true,
  registrationNumber: true,
  batch: true,
  cgpa: true,
  backlogs: true,
  departmentId: true,
  department: { select: { id: true, name: true } },
  user: { select: { email: true } },
};

const toStudent = (student) => ({
  id: student.id,
  name: student.name,
  email: student.user.email,
  registrationNumber: student.registrationNumber,
  department: student.department ?? NO_DEPARTMENT,
  batch: student.batch,
  cgpa: student.cgpa === null ? null : Number(student.cgpa),
  backlogs: student.backlogs,
});

// Loads the drive, the chosen role (the first role when roleId is not given), every
// eligible student and every application for the role.
const loadRoleContext = async (driveId, roleId) => {
  const drive = await prisma.campusDrive.findUnique({
    where: { id: driveId },
    select: {
      id: true,
      driveDate: true,
      driveTime: true,
      venue: true,
      registrationEndDate: true,
      status: true,
      company: { select: { id: true, name: true, location: true, website: true } },
      roles: {
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          jobRole: true,
          jobLocation: true,
          jobType: true,
          ctcPackage: true,
          numberOfOpenings: true,
          graduationYears: true,
          minimumCgpa: true,
          maximumBacklogs: true,
          degrees: true,
          selectionProcesses: true,
          departments: { select: { department: { select: { id: true, name: true } } } },
          skills: { select: { skill: { select: { id: true, skill: true } } } },
        },
      },
    },
  });

  if (!drive) throw new DriveInsightsError('Campus drive not found', 404);
  if (drive.roles.length === 0) throw new DriveInsightsError('This drive has no job roles', 404);

  const role = roleId ? drive.roles.find(({ id }) => id === roleId) : drive.roles[0];
  if (!role) throw new DriveInsightsError('Drive role not found for this campus drive', 404);

  const [students, applications] = await Promise.all([
    prisma.student.findMany({
      where: { status: 'ACTIVE', placementEligible: true },
      select: { ...studentSelect, skills: { select: { skillId: true } } },
    }),
    prisma.jobApplication.findMany({
      where: { driveRoleId: role.id },
      orderBy: { appliedAt: 'desc' },
      select: {
        id: true,
        status: true,
        currentRound: true,
        rejectionReason: true,
        appliedAt: true,
        updatedAt: true,
        student: { select: studentSelect },
      },
    }),
  ]);

  const criteria = {
    minimumCgpa: role.minimumCgpa === null ? null : Number(role.minimumCgpa),
    maximumBacklogs: role.maximumBacklogs,
    graduationYears: role.graduationYears,
    departmentIds: role.departments.map(({ department }) => department.id),
    skillIds: role.skills.map(({ skill }) => skill.id),
  };
  const eligibleStudents = students.filter((student) =>
    meetsRoleCriteria(
      {
        cgpa: student.cgpa === null ? null : Number(student.cgpa),
        backlogs: student.backlogs,
        departmentId: student.departmentId,
        batch: student.batch,
        skillIds: new Set(student.skills.map(({ skillId }) => skillId)),
      },
      criteria,
    ),
  );

  const activeApplications = applications.filter(isActive);
  const appliedStudentIds = new Set(activeApplications.map(({ student }) => student.id));
  const eligibleIds = new Set(eligibleStudents.map(({ id }) => id));

  return {
    drive,
    role,
    eligibleStudents,
    eligibleIds,
    applications,
    activeApplications,
    appliedStudentIds,
    notAppliedStudents: eligibleStudents.filter(({ id }) => !appliedStudentIds.has(id)),
  };
};

const buildFunnel = ({ role, eligibleStudents, activeApplications }) => {
  const eligible = eligibleStudents.length;
  const applied = activeApplications.length;
  const ofApplied = (count) => {
    const value = percent(count, applied);
    return { percentage: value, percentageLabel: percentLabel(value) };
  };

  const appliedPercentage = percent(applied, eligible);

  return [
    { key: 'ELIGIBLE', label: 'Eligible', count: eligible, percentage: null, percentageLabel: 'Eligible' },
    {
      key: 'APPLIED',
      label: 'Applied',
      count: applied,
      percentage: appliedPercentage,
      percentageLabel: percentLabel(appliedPercentage),
    },
    {
      key: 'SHORTLISTED',
      label: 'Shortlisted',
      count: activeApplications.filter(reachedShortlist).length,
      ...ofApplied(activeApplications.filter(reachedShortlist).length),
    },
    // One step per round of the role's selection process, in order.
    ...role.selectionProcesses.map((processKey, index) => {
      const round = index + 1;
      const count = activeApplications.filter((application) => reachedRound(application, round)).length;
      return {
        key: `ROUND_${round}`,
        round,
        process: processKey,
        label: roundTitle(processKey),
        count,
        ...ofApplied(count),
      };
    }),
    {
      key: 'SELECTED',
      label: 'Selected',
      count: activeApplications.filter(({ status }) => status === 'SELECTED').length,
      ...ofApplied(activeApplications.filter(({ status }) => status === 'SELECTED').length),
    },
  ];
};

const buildStatusBreakdown = ({ applications, activeApplications }) => {
  const total = activeApplications.length;
  return {
    title: 'Application Status',
    total,
    totalLabel: 'Total Applied',
    segments: STATUS_SEGMENTS.map((segment) => {
      const count = activeApplications.filter(({ status }) => status === segment.key).length;
      const value = percent(count, total);
      return { ...segment, count, percentage: value, percentageLabel: percentLabel(value) };
    }),
    withdrawn: applications.length - total,
  };
};

const buildDepartments = ({ role, eligibleStudents, activeApplications, appliedStudentIds }) => {
  const rows = new Map();
  const rowFor = (department) => {
    const key = department?.id ?? null;
    if (!rows.has(key)) {
      rows.set(key, {
        department: department ?? NO_DEPARTMENT,
        eligible: 0,
        applied: 0,
        notApplied: 0,
        shortlisted: 0,
        interviewInProgress: 0,
        selected: 0,
        rejected: 0,
      });
    }
    return rows.get(key);
  };

  // The role's departments are always listed, even with 0 students.
  role.departments.forEach(({ department }) => rowFor(department));

  for (const student of eligibleStudents) {
    const row = rowFor(student.department);
    row.eligible += 1;
    if (!appliedStudentIds.has(student.id)) row.notApplied += 1;
  }

  for (const application of activeApplications) {
    const row = rowFor(application.student.department);
    row.applied += 1;
    if (reachedShortlist(application)) row.shortlisted += 1;
    if (application.status === 'INTERVIEW') row.interviewInProgress += 1;
    if (application.status === 'SELECTED') row.selected += 1;
    if (application.status === 'REJECTED') row.rejected += 1;
  }

  const sum = (key) => [...rows.values()].reduce((total, row) => total + row[key], 0);
  const totals = {
    eligible: sum('eligible'),
    applied: sum('applied'),
    notApplied: sum('notApplied'),
    shortlisted: sum('shortlisted'),
    interviewInProgress: sum('interviewInProgress'),
    selected: sum('selected'),
    rejected: sum('rejected'),
  };

  // Adds the percentages shown next to each number.
  const withRates = (row, totalEligible) => ({
    ...row,
    eligibleShare: percent(row.eligible, totalEligible),
    appliedRate: percent(row.applied, row.eligible),
    notAppliedRate: percent(row.notApplied, row.eligible),
    shortlistedRate: percent(row.shortlisted, row.applied),
    interviewInProgressRate: percent(row.interviewInProgress, row.applied),
    selectedRate: percent(row.selected, row.applied),
    rejectedRate: percent(row.rejected, row.applied),
  });

  const list = [...rows.values()]
    .sort(
      (a, b) =>
        (a.department.id === null) - (b.department.id === null) ||
        b.eligible - a.eligible ||
        b.applied - a.applied ||
        a.department.name.localeCompare(b.department.name),
    )
    .map((row) => withRates(row, totals.eligible));

  return { rows: list, totals: withRates({ department: { id: null, name: 'Total' }, ...totals }, totals.eligible) };
};

const buildHeader = ({ drive, role }) => ({
  title: `${drive.company.name} – ${role.jobRole} Drive`,
  status: drive.status,
  statusLabel: DRIVE_STATUS_LABELS[drive.status] ?? drive.status,
  company: drive.company,
  driveDate: drive.driveDate,
  driveDateLabel: formatDate(drive.driveDate),
  driveTime: drive.driveTime,
  venue: drive.venue,
  ctcPackage: role.ctcPackage,
});

const buildSchedule = ({ drive, role }) => [
  { label: 'Date', value: formatDate(drive.driveDate) },
  { label: 'Time', value: drive.driveTime || '—' },
  { label: 'Venue', value: drive.venue || '—' },
  { label: 'Apply By', value: formatDate(drive.registrationEndDate) },
  { label: 'Job Role', value: role.jobRole },
  { label: 'Job Type', value: JOB_TYPE_LABELS[role.jobType] ?? role.jobType },
  { label: 'Job Location', value: role.jobLocation || '—' },
  { label: 'CTC', value: role.ctcPackage || '—' },
  { label: 'Openings', value: String(role.numberOfOpenings) },
  {
    label: 'Selection Process',
    value:
      role.selectionProcesses.length === 0
        ? '—'
        : role.selectionProcesses.map((processKey) => roundTitle(processKey)).join(' → '),
  },
];

const handleError = (res, error, action) => {
  if (error instanceof DriveInsightsError) {
    return res.status(error.status).json({ message: error.message });
  }
  console.error(`Failed to ${action}:`, error.message);
  return res.status(500).json({ message: `Failed to ${action}` });
};

export const getDriveOverview = async (req, res) => {
  try {
    const context = await loadRoleContext(req.params.id, req.validatedQuery.roleId);
    const { drive, role } = context;

    return res.status(200).json({
      driveId: drive.id,
      roleId: role.id,
      roles: drive.roles.map(({ id, jobRole, ctcPackage }) => ({ id, jobRole, ctcPackage })),
      header: buildHeader(context),
      schedule: buildSchedule(context),
      selectionProcess: role.selectionProcesses.map((processKey, index) => ({
        round: index + 1,
        process: processKey,
        title: roundTitle(processKey),
      })),
      funnel: buildFunnel(context),
      statusBreakdown: buildStatusBreakdown(context),
      departments: buildDepartments(context),
    });
  } catch (error) {
    return handleError(res, error, 'fetch drive overview');
  }
};

const matchesSearch = (student, search) => {
  if (!search) return true;
  const text = search.toLowerCase();
  return [student.name, student.registrationNumber, student.email]
    .filter(Boolean)
    .some((value) => value.toLowerCase().includes(text));
};

export const getDriveStudents = async (req, res) => {
  try {
    const { roleId, group, search, page, pageSize } = req.validatedQuery;
    const context = await loadRoleContext(req.params.id, roleId);
    const { role, applications, activeApplications, eligibleIds, notAppliedStudents } = context;

    const toApplicationRow = (application) => ({
      applicationId: application.id,
      student: toStudent(application.student),
      meetsCriteria: eligibleIds.has(application.student.id),
      status: application.status,
      statusLabel: STATUS_LABELS[application.status],
      currentRound: application.currentRound,
      currentRoundLabel:
        application.currentRound === null
          ? null
          : `Round ${application.currentRound}: ${roundTitle(role.selectionProcesses[application.currentRound - 1])}`,
      rejectionReason: application.rejectionReason,
      appliedAt: application.appliedAt,
      updatedAt: application.updatedAt,
    });

    const byGroup = {
      APPLIED: activeApplications,
      SHORTLISTED: activeApplications.filter(({ status }) => ['SHORTLISTED', 'INTERVIEW', 'SELECTED'].includes(status)),
      INTERVIEW: activeApplications.filter(({ status }) => status === 'INTERVIEW'),
      SELECTED: activeApplications.filter(({ status }) => status === 'SELECTED'),
      REJECTED: applications.filter(({ status }) => status === 'REJECTED'),
      NOT_APPLIED: notAppliedStudents,
    };

    const rows =
      group === 'NOT_APPLIED'
        ? notAppliedStudents.map((student) => ({
            applicationId: null,
            student: toStudent(student),
            meetsCriteria: true,
            status: null,
            statusLabel: 'Not Applied',
            currentRound: null,
            currentRoundLabel: null,
            rejectionReason: null,
            appliedAt: null,
            updatedAt: null,
          }))
        : byGroup[group].map(toApplicationRow);

    const filtered = rows.filter((row) => matchesSearch(row.student, search));
    const total = filtered.length;

    return res.status(200).json({
      driveId: context.drive.id,
      roleId: role.id,
      group,
      tabs: STUDENT_GROUPS.map(({ key, label }) => ({ key, label, count: byGroup[key].length })),
      data: filtered.slice((page - 1) * pageSize, page * pageSize),
      pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    });
  } catch (error) {
    return handleError(res, error, 'fetch drive students');
  }
};
