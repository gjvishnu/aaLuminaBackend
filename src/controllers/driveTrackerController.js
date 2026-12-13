import prisma from '../db.js';
import { formatDate } from '../utils/formatDate.js';
import { SELECTION_PROCESS_DETAILS } from './jobController.js';
import { queueNewJobNotifications } from '../utils/notifications.js';

// The Track & Update Status screen: every campus drive with its applicants and status,
// and changing the status of one or more drives.

export const DRIVE_STATUS_LABELS = {
  DRAFT: 'Draft',
  UPCOMING: 'Upcoming',
  ONGOING: 'Ongoing',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
};

const IN_PROGRESS = ['APPLIED', 'SHORTLISTED', 'INTERVIEW'];

// Ongoing first, then upcoming (soonest first), drafts, completed and cancelled (latest first).
const STATUS_ORDER = ['ONGOING', 'UPCOMING', 'DRAFT', 'COMPLETED', 'CANCELLED'];
const NEWEST_FIRST = new Set(['COMPLETED', 'CANCELLED']);


// A readable, stable drive code: DRV-<company>-<year>-<first 4 characters of the drive id>,
// e.g. DRV-TCS-2026-DDE3. The id part keeps it unique when a company has several drives a year.
export const driveCode = (drive) => {
  const company = drive.company.name.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4) || 'DRV';
  return `DRV-${company}-${drive.driveDate.getUTCFullYear()}-${drive.id.slice(0, 4).toUpperCase()}`;
};

const toRow = (drive) => {
  const applications = drive.roles.flatMap((role) => role.applications);
  const active = applications.filter(({ status }) => status !== 'WITHDRAWN');
  const lastUpdated = [drive.updatedAt, ...drive.roles.map(({ updatedAt }) => updatedAt), ...applications.map(({ updatedAt }) => updatedAt)]
    .reduce((latest, date) => (date > latest ? date : latest));
  const roleNames = drive.roles.map(({ jobRole }) => jobRole);

  return {
    id: drive.id,
    code: driveCode(drive),
    company: drive.company,
    roles: drive.roles.map(({ id, jobRole }) => ({ id, jobRole })),
    roleLabel:
      roleNames.length === 0 ? 'No job roles' : roleNames.length === 1 ? roleNames[0] : `${roleNames[0]} +${roleNames.length - 1}`,
    driveDate: drive.driveDate,
    driveDateLabel: formatDate(drive.driveDate),
    driveTime: drive.driveTime,
    venue: drive.venue,
    status: drive.status,
    statusLabel: DRIVE_STATUS_LABELS[drive.status],
    applicants: active.length,
    // Applications still waiting for an outcome; worth finishing before marking the drive completed.
    pendingApplications: active.filter(({ status }) => IN_PROGRESS.includes(status)).length,
    lastUpdated,
  };
};

const compareRows = (a, b) => {
  const byStatus = STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status);
  if (byStatus !== 0) return byStatus;
  const byDate = a.driveDate - b.driveDate;
  return (NEWEST_FIRST.has(a.status) ? -byDate : byDate) || a.company.name.localeCompare(b.company.name);
};

const matchesSearch = (row, search) => {
  if (!search) return true;
  const text = search.toLowerCase();
  return [row.code, row.id, row.company.name, row.venue, ...row.roles.map(({ jobRole }) => jobRole)].some((value) =>
    value.toLowerCase().includes(text),
  );
};

export const getDriveTracker = async (req, res) => {
  try {
    const { search, status, page, pageSize } = req.validatedQuery;

    const drives = await prisma.campusDrive.findMany({
      select: {
        id: true,
        driveDate: true,
        driveTime: true,
        venue: true,
        status: true,
        updatedAt: true,
        company: { select: { id: true, name: true } },
        roles: {
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            jobRole: true,
            updatedAt: true,
            applications: { select: { status: true, updatedAt: true } },
          },
        },
      },
    });

    const rows = drives.map(toRow).sort(compareRows);
    const listed = rows.filter((row) => (!status || row.status === status) && matchesSearch(row, search));
    const total = listed.length;
    const countStatus = (key) => rows.filter((row) => row.status === key).length;

    return res.status(200).json({
      // The cards cover every drive, ignoring search and the status filter.
      summary: {
        totalDrives: rows.length,
        totalApplicants: rows.reduce((sum, row) => sum + row.applicants, 0),
        ongoingDrives: countStatus('ONGOING'),
        completedDrives: countStatus('COMPLETED'),
      },
      statuses: Object.entries(DRIVE_STATUS_LABELS).map(([value, label]) => ({ value, label, count: countStatus(value) })),
      data: listed.slice((page - 1) * pageSize, page * pageSize),
      pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    });
  } catch (error) {
    console.error('Failed to fetch drive tracker:', error.message);
    return res.status(500).json({ message: 'Failed to fetch drives' });
  }
};

// Sets the status of one or more drives, all or nothing.
export const updateDriveStatuses = async (req, res) => {
  try {
    const { driveIds, status } = req.body;
    const ids = [...new Set(driveIds)];

    const found = await prisma.campusDrive.findMany({ where: { id: { in: ids } }, select: { id: true } });
    const missing = ids.filter((id) => !found.some((drive) => drive.id === id));
    if (missing.length > 0) {
      return res.status(404).json({ message: 'Some campus drives were not found', missingDriveIds: missing });
    }

    const drives = await prisma.$transaction(async (tx) => {
      await tx.campusDrive.updateMany({ where: { id: { in: ids } }, data: { status } });
      return tx.campusDrive.findMany({
        where: { id: { in: ids } },
        select: { id: true, status: true, updatedAt: true },
      });
    });

    queueNewJobNotifications(ids);
    return res.status(200).json({
      message: `Updated ${drives.length} drive${drives.length === 1 ? '' : 's'} to ${DRIVE_STATUS_LABELS[status]}`,
      updated: drives.length,
      drives: drives.map((drive) => ({ ...drive, statusLabel: DRIVE_STATUS_LABELS[drive.status] })),
    });
  } catch (error) {
    console.error('Failed to update drive statuses:', error.message);
    return res.status(500).json({ message: 'Failed to update drive statuses' });
  }
};

// ---------------------------------------------------------------------------
// One drive's applicants: /status-tracker/:driveId

const APPLICATION_STATUS_LABELS = {
  APPLIED: 'Applied',
  SHORTLISTED: 'Shortlisted',
  INTERVIEW: 'Interview',
  SELECTED: 'Selected',
  REJECTED: 'Rejected',
  WITHDRAWN: 'Withdrawn',
};

const NO_DEPARTMENT = { id: null, name: 'No department' };

// Quick picks for the rejection reason box: the reasons officers have used most, then
// these common ones until there are SUGGESTION_COUNT.
const DEFAULT_REJECTION_REASONS = [
  'Did not clear technical round',
  'Did not clear aptitude test',
  'Low coding score',
  'Poor communication',
  'Did not attend',
  'Active backlogs',
];
const SUGGESTION_COUNT = 6;

const loadRejectionReasonSuggestions = async () => {
  const used = await prisma.jobApplication.groupBy({
    by: ['rejectionReason'],
    where: { status: 'REJECTED', rejectionReason: { not: null } },
    _count: { _all: true },
    orderBy: { _count: { rejectionReason: 'desc' } },
    take: SUGGESTION_COUNT,
  });
  const suggestions = used.map(({ rejectionReason }) => rejectionReason);
  for (const reason of DEFAULT_REJECTION_REASONS) {
    if (suggestions.length >= SUGGESTION_COUNT) break;
    if (!suggestions.some((existing) => existing.toLowerCase() === reason.toLowerCase())) suggestions.push(reason);
  }
  return suggestions;
};

const roundLabel = (application) => {
  if (application.currentRound === null) return null;
  const processKey = application.driveRole.selectionProcesses[application.currentRound - 1];
  return `Round ${application.currentRound}: ${SELECTION_PROCESS_DETAILS[processKey]?.title ?? processKey ?? '—'}`;
};

export const getDriveApplicants = async (req, res) => {
  try {
    const { search, status, departmentId, roleId, page, pageSize } = req.validatedQuery;

    const drive = await prisma.campusDrive.findUnique({
      where: { id: req.params.id },
      select: {
        id: true,
        driveDate: true,
        driveTime: true,
        venue: true,
        status: true,
        updatedAt: true,
        company: { select: { id: true, name: true } },
        roles: {
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            jobRole: true,
            updatedAt: true,
            selectionProcesses: true,
            applications: {
              orderBy: { appliedAt: 'asc' },
              select: {
                id: true,
                status: true,
                currentRound: true,
                rejectionReason: true,
                appliedAt: true,
                updatedAt: true,
                student: {
                  select: {
                    id: true,
                    name: true,
                    registrationNumber: true,
                    batch: true,
                    department: { select: { id: true, name: true } },
                    user: { select: { email: true } },
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!drive) return res.status(404).json({ message: 'Campus drive not found' });
    const rejectionReasonSuggestions = await loadRejectionReasonSuggestions();

    const applications = drive.roles
      .flatMap((role) => role.applications.map((application) => ({ ...application, driveRole: role })))
      .sort((a, b) => a.appliedAt - b.appliedAt || (a.student.name ?? '').localeCompare(b.student.name ?? ''));

    const rows = applications.map((application) => ({
      applicationId: application.id,
      student: {
        id: application.student.id,
        name: application.student.name,
        email: application.student.user.email,
        registrationNumber: application.student.registrationNumber,
        department: application.student.department ?? NO_DEPARTMENT,
        batch: application.student.batch,
      },
      role: { id: application.driveRole.id, jobRole: application.driveRole.jobRole },
      status: application.status,
      statusLabel: APPLICATION_STATUS_LABELS[application.status],
      currentRound: application.currentRound,
      currentRoundLabel: roundLabel(application),
      rejectionReason: application.rejectionReason,
      appliedAt: application.appliedAt,
      appliedOnLabel: formatDate(application.appliedAt),
      updatedAt: application.updatedAt,
    }));

    const text = search?.toLowerCase();
    const listed = rows.filter(
      (row) =>
        (!status || row.status === status) &&
        (!departmentId || (row.student.department.id ?? 'NONE') === departmentId) &&
        (!roleId || row.role.id === roleId) &&
        (!text ||
          [row.student.name, row.student.registrationNumber, row.student.email, row.student.department.name, row.role.jobRole]
            .filter(Boolean)
            .some((value) => value.toLowerCase().includes(text))),
    );

    const departments = new Map();
    rows.forEach(({ student }) => departments.set(student.department.id ?? 'NONE', student.department.name));
    const total = listed.length;

    return res.status(200).json({
      drive: { ...toRow(drive), roles: drive.roles.map(({ id, jobRole }) => ({ id, jobRole })) },
      // Counts over every applicant of the drive, ignoring the filters.
      statusCounts: Object.entries(APPLICATION_STATUS_LABELS).map(([value, label]) => ({
        value,
        label,
        count: rows.filter((row) => row.status === value).length,
      })),
      filters: {
        departments: [...departments.entries()]
          .map(([value, label]) => ({ value, label }))
          .sort((a, b) => (a.value === 'NONE') - (b.value === 'NONE') || a.label.localeCompare(b.label)),
        roles: drive.roles.map(({ id, jobRole }) => ({ value: id, label: jobRole })),
      },
      rejectionReasonSuggestions,
      data: listed.slice((page - 1) * pageSize, page * pageSize),
      pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    });
  } catch (error) {
    console.error('Failed to fetch drive applicants:', error.message);
    return res.status(500).json({ message: 'Failed to fetch drive applicants' });
  }
};
