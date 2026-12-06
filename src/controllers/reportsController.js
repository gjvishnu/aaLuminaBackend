import prisma from '../db.js';
import { isDriveConducted } from '../utils/driveConducted.js';
import { SELECTION_PROCESS_DETAILS } from './jobController.js';

// The Reports screen. Filters: department and batch (graduation year).
//
// - Students in scope: every student (active or not, so past batches stay complete) of
//   the department and batch.
// - Applications in scope: those students' applications, except WITHDRAWN ones.
// - Drives in scope: drives that are not DRAFT or CANCELLED and have a job role open to
//   the department and batch (a role with no departments or graduation years is open to all).
//   "Conducted" drives follow utils/driveConducted.js.
// - Rejection reasons: the reason the officer gave, or else the round the student had
//   reached when rejected.

const IN_PROGRESS = ['APPLIED', 'SHORTLISTED', 'INTERVIEW'];

const roundTo1 = (value) => Math.round(value * 10) / 10;
const percent = (part, whole) => (whole === 0 ? 0 : roundTo1((part / whole) * 100));
const formatCount = (value) => value.toLocaleString('en-IN');

const roundTitle = (processKey) => SELECTION_PROCESS_DETAILS[processKey]?.title ?? processKey;

const rejectionReason = (application) => {
  if (application.rejectionReason) return application.rejectionReason;
  const processKey =
    application.currentRound === null
      ? null
      : application.driveRole.selectionProcesses[application.currentRound - 1];
  return processKey ? `Did not clear ${roundTitle(processKey)}` : 'Not shortlisted';
};

const roleOpenTo = (role, { departmentId, batch }) =>
  (batch === undefined || role.graduationYears.length === 0 || role.graduationYears.includes(batch)) &&
  (!departmentId ||
    role.departments.length === 0 ||
    role.departments.some((entry) => entry.departmentId === departmentId));

const loadData = async () => {
  const [drives, students, applications] = await Promise.all([
    prisma.campusDrive.findMany({
      where: { status: { notIn: ['DRAFT', 'CANCELLED'] } },
      select: {
        id: true,
        status: true,
        driveDate: true,
        company: { select: { id: true, name: true } },
        roles: {
          select: {
            graduationYears: true,
            departments: { select: { departmentId: true } },
          },
        },
      },
    }),
    prisma.student.findMany({
      select: { id: true, batch: true, departmentId: true, placementEligible: true },
    }),
    prisma.jobApplication.findMany({
      where: { status: { not: 'WITHDRAWN' } },
      select: {
        studentId: true,
        status: true,
        currentRound: true,
        rejectionReason: true,
        driveRole: {
          select: {
            selectionProcesses: true,
            drive: { select: { company: { select: { id: true, name: true } } } },
          },
        },
      },
    }),
  ]);
  return { drives, students, applications };
};

// Everything the screen counts, for one department / batch scope.
const scopeData = ({ drives, students, applications }, scope) => {
  const scopedStudents = students.filter(
    (student) =>
      (!scope.departmentId || student.departmentId === scope.departmentId) &&
      (scope.batch === undefined || student.batch === scope.batch),
  );
  const studentIds = new Set(scopedStudents.map(({ id }) => id));
  const scopedApplications = applications.filter(({ studentId }) => studentIds.has(studentId));
  const scopedDrives = drives.filter((drive) => drive.roles.some((role) => roleOpenTo(role, scope)));
  const conductedDrives = scopedDrives.filter((drive) => isDriveConducted(drive));

  const selected = scopedApplications.filter(({ status }) => status === 'SELECTED');
  const placedIds = new Set(selected.map(({ studentId }) => studentId));
  const eligible = scopedStudents.filter(({ placementEligible }) => placementEligible);

  return {
    scopedDrives,
    conductedDrives,
    scopedApplications,
    companiesVisited: new Set(conductedDrives.map(({ company }) => company.id)).size,
    drivesConducted: conductedDrives.length,
    applications: scopedApplications.length,
    inProgress: scopedApplications.filter(({ status }) => IN_PROGRESS.includes(status)).length,
    selected: selected.length,
    rejected: scopedApplications.filter(({ status }) => status === 'REJECTED').length,
    studentsPlaced: placedIds.size,
    eligibleStudents: eligible.length,
    placementRate: percent(eligible.filter(({ id }) => placedIds.has(id)).length, eligible.length),
  };
};

// Change against the previous batch: a percentage for counts, points for a rate.
const buildChange = (current, previous, previousBatch, isRate) => {
  if (previous === null) return { value: null, direction: 'none', label: 'Select a batch to compare' };
  const suffix = ` vs ${previousBatch}`;
  if (isRate) {
    const diff = roundTo1(current - previous);
    if (diff === 0) return { value: 0, direction: 'flat', label: `No change${suffix}` };
    return { value: diff, direction: diff > 0 ? 'up' : 'down', label: `${diff > 0 ? '↑' : '↓'} ${Math.abs(diff).toFixed(1)} pts${suffix}` };
  }
  if (current === previous) return { value: 0, direction: 'flat', label: `No change${suffix}` };
  if (previous === 0) return { value: null, direction: 'up', label: `New${suffix}` };
  const change = roundTo1(((current - previous) / previous) * 100);
  return { value: change, direction: change > 0 ? 'up' : 'down', label: `${change > 0 ? '↑' : '↓'} ${Math.abs(change).toFixed(1)}%${suffix}` };
};

const buildCards = (current, previous, previousBatch) => {
  const card = (key, title, value, valueLabel, isRate = false) => ({
    key,
    title,
    value,
    valueLabel,
    change: buildChange(value, previous ? previous[key] : null, previousBatch, isRate),
  });

  return [
    card('companiesVisited', 'Companies Visited', current.companiesVisited, formatCount(current.companiesVisited)),
    card('drivesConducted', 'Total Drives Conducted', current.drivesConducted, formatCount(current.drivesConducted)),
    card('applications', 'Total Applications', current.applications, formatCount(current.applications)),
    card('studentsPlaced', 'Students Placed', current.studentsPlaced, formatCount(current.studentsPlaced)),
    card('rejected', 'Students Rejected', current.rejected, formatCount(current.rejected)),
    card('placementRate', 'Placement Rate', current.placementRate, `${current.placementRate}%`, true),
  ];
};

const buildOverview = (current) => {
  const total = current.applications;
  const stage = (key, label, count) => ({
    key,
    label,
    count,
    percentage: percent(count, total),
    caption: `${percent(count, total)}% of applications`,
  });

  return {
    stages: [
      stage('RECEIVED', 'Applications Received', total),
      stage('IN_PROGRESS', 'Applications In Progress', current.inProgress),
      stage('COMPLETED', 'Completed Outcomes', current.selected + current.rejected),
      stage('SELECTED', 'Selected (Offers)', current.selected),
      stage('REJECTED', 'Rejected', current.rejected),
    ],
    outcome: {
      total,
      totalLabel: 'Total Applications',
      placementRateLabel: `${current.placementRate}% placement rate`,
      segments: [
        { key: 'IN_PROGRESS', label: 'Applications In Progress', color: '#dfe4ed', count: current.inProgress, percentage: percent(current.inProgress, total) },
        { key: 'SELECTED', label: 'Selected (Offers)', color: '#4db77f', count: current.selected, percentage: percent(current.selected, total) },
        { key: 'REJECTED', label: 'Rejected', color: '#f05262', count: current.rejected, percentage: percent(current.rejected, total) },
      ],
    },
  };
};

const buildHistory = (current, years) => {
  const rows = new Map();
  const rowFor = (company) => {
    if (!rows.has(company.id)) {
      rows.set(company.id, {
        company,
        totalDrives: 0,
        drivesByYear: Object.fromEntries(years.map((year) => [year, 0])),
        applications: 0,
        placedIds: new Set(),
        rejected: 0,
        reasons: new Map(),
      });
    }
    return rows.get(company.id);
  };

  current.scopedDrives.forEach(({ company }) => rowFor(company));
  for (const drive of current.conductedDrives) {
    const row = rowFor(drive.company);
    row.totalDrives += 1;
    const year = drive.driveDate?.getUTCFullYear();
    if (year in row.drivesByYear) row.drivesByYear[year] += 1;
  }
  for (const application of current.scopedApplications) {
    const row = rowFor(application.driveRole.drive.company);
    row.applications += 1;
    if (application.status === 'SELECTED') row.placedIds.add(application.studentId);
    if (application.status === 'REJECTED') {
      row.rejected += 1;
      const reason = rejectionReason(application);
      row.reasons.set(reason, (row.reasons.get(reason) ?? 0) + 1);
    }
  }

  return [...rows.values()]
    .map(({ placedIds, reasons, ...row }) => ({
      ...row,
      studentsPlaced: placedIds.size,
      reasons: [...reasons.entries()]
        .map(([label, count]) => ({ label, count }))
        .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)),
    }))
    .sort(
      (a, b) =>
        b.applications - a.applications ||
        b.totalDrives - a.totalDrives ||
        a.company.name.localeCompare(b.company.name),
    );
};

export const getReport = async (req, res) => {
  try {
    const { departmentId, batch, page, pageSize } = req.validatedQuery;
    const data = await loadData();
    const current = scopeData(data, { departmentId, batch });
    const previous =
      batch === undefined ? null : scopeData(data, { departmentId, batch: batch - 1 });

    // One column per year that has a conducted drive in scope, so the year columns always
    // add up to Total Drives. The current year is shown when there are none.
    const driveYears = new Set(current.conductedDrives.map(({ driveDate }) => driveDate.getUTCFullYear()));
    const years = driveYears.size > 0 ? [...driveYears].sort((a, b) => a - b) : [new Date().getUTCFullYear()];
    const history = buildHistory(current, years);

    const department = departmentId
      ? await prisma.department.findUnique({ where: { id: departmentId }, select: { name: true } })
      : null;
    if (departmentId && !department) {
      return res.status(404).json({ message: 'Department not found' });
    }

    const sum = (key) => history.reduce((total, row) => total + row[key], 0);
    const total = history.length;

    return res.status(200).json({
      scope: {
        departmentId: departmentId ?? null,
        batch: batch ?? null,
        label: `${department ? department.name : 'All departments'} · ${batch === undefined ? 'All batches' : `Batch ${batch}`}`,
        summaryLabel: `${current.companiesVisited} compan${current.companiesVisited === 1 ? 'y' : 'ies'} · ${current.drivesConducted} drive${current.drivesConducted === 1 ? '' : 's'}`,
        comparedWithBatch: previous ? batch - 1 : null,
      },
      cards: buildCards(current, previous, batch === undefined ? null : batch - 1),
      overview: buildOverview(current),
      driveHistory: {
        years,
        data: history.slice((page - 1) * pageSize, page * pageSize),
        totals: {
          totalDrives: sum('totalDrives'),
          drivesByYear: Object.fromEntries(
            years.map((year) => [year, history.reduce((count, row) => count + row.drivesByYear[year], 0)]),
          ),
          applications: sum('applications'),
          studentsPlaced: sum('studentsPlaced'),
          rejected: sum('rejected'),
        },
        pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
      },
    });
  } catch (error) {
    console.error('Failed to fetch report:', error.message);
    return res.status(500).json({ message: 'Failed to fetch report' });
  }
};

export const getReportFilters = async (req, res) => {
  try {
    const [departments, studentBatches, roles] = await Promise.all([
      prisma.department.findMany({
        where: { status: 'ACTIVE' },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
      prisma.student.findMany({
        where: { batch: { not: null } },
        distinct: ['batch'],
        select: { batch: true },
      }),
      prisma.driveRole.findMany({
        where: { drive: { status: { notIn: ['DRAFT', 'CANCELLED'] } } },
        select: { graduationYears: true },
      }),
    ]);

    const batches = new Set(studentBatches.map(({ batch }) => batch));
    roles.forEach(({ graduationYears }) => graduationYears.forEach((year) => batches.add(year)));
    const sorted = [...batches].sort((a, b) => b - a);
    const thisYear = new Date().getUTCFullYear();

    return res.status(200).json({
      departments: departments.map(({ id, name }) => ({ value: id, label: name })),
      batches: sorted.map((year) => ({ value: year, label: String(year) })),
      // The current year when it is a batch, otherwise the latest batch.
      defaultBatch: sorted.includes(thisYear) ? thisYear : (sorted[0] ?? null),
    });
  } catch (error) {
    console.error('Failed to fetch report filters:', error.message);
    return res.status(500).json({ message: 'Failed to fetch report filters' });
  }
};
