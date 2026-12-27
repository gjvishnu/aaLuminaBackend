import prisma from '../db.js';
import { parseCtc, toLpa } from '../utils/ctc.js';
import { conductedDriveWhere } from '../utils/driveConducted.js';
import { meetsRoleCriteria } from '../utils/roleEligibility.js';

// Numbers for the admin / placement officer Dashboard: the stat cards and the
// Placement Trend chart. Every piece of text the screen shows (titles, formatted
// values, the year badge, "since 2022" lines) is built here, so the frontend only
// lays it out.
//
// - A student is "placement eligible" when their profile (CGPA, backlogs, department, degree,
//   graduation year and skills) meets every criterion of at least one job role of a drive
//   that is not draft or cancelled, and the placement team has not marked them as not
//   eligible (placementEligible). See utils/roleEligibility.js.
// - A student is "placed" when at least one of their applications is SELECTED (an offer).
// - Avg CTC and Highest CTC describe the CTC offered by the job roles of the drives
//   (not by students' offers). Draft and cancelled drives are left out.
//   CTC comes from the role's free-text ctcPackage (see utils/ctc.js).
// - The "placement batch" is the batch graduating at the end of the current academic
//   year (2027 during 2026-27): the students being placed now. The CTC cards cover the
//   roles open to that batch, and the trend ends at it by default.
// - Only active students count, everywhere: both their login account and their student
//   profile must be active (deactivating a user changes only the account). The student
//   cards cover every batch; the trend splits the same students by batch.

const TREND_YEARS = 5;
// Drives with these statuses are not offering jobs, so their roles are not counted.
const NOT_OFFERING_DRIVE_STATUSES = ['DRAFT', 'CANCELLED'];

const roundTo1 = (value) => Math.round(value * 10) / 10;
const percent = (part, whole) => (whole === 0 ? 0 : roundTo1((part / whole) * 100));

const formatCount = (value) => value.toLocaleString('en-IN');
const formatLpa = (lpa) => `₹${lpa.toFixed(1)} LPA`;
// Stat cards show CTC rounded in lakhs, the same way the placement trend does.
const formatCtcCard = (lpa) => (lpa === null ? '—' : formatLpa(lpa));

// The academic year runs from 1 June to 31 May; in December 2026 it is 2026-27.
const getAcademicYear = (now) => {
  const startYear = now.getUTCMonth() >= 5 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
  return {
    label: `${startYear}-${String(startYear + 1).slice(-2)}`,
    from: new Date(Date.UTC(startYear, 5, 1)),
    to: new Date(Date.UTC(startYear + 1, 4, 31)),
    // The batch graduating at the end of this academic year: the one being placed now.
    placementBatch: startYear + 1,
  };
};

// Job roles open to a batch (the role's graduationYears includes it).
const rolesOpenTo = (roles, batch) => roles.filter(({ graduationYears }) => graduationYears.includes(batch));

// Average and highest CTC across job roles. `roles` already have `rupees` (null when
// the role's ctcPackage cannot be read); those roles are left out of the figures.
const ctcStats = (roles) => {
  const withCtc = roles.filter(({ rupees }) => rupees !== null);
  const total = withCtc.reduce((sum, { rupees }) => sum + rupees, 0);
  const highest = withCtc.reduce((top, role) => (!top || role.rupees > top.rupees ? role : top), null);

  return {
    average: withCtc.length === 0 ? null : Math.round(total / withCtc.length),
    highest,
    rolesCounted: withCtc.length,
    rolesWithoutCtc: roles.length - withCtc.length,
    drivesCounted: new Set(withCtc.map(({ driveId }) => driveId)).size,
  };
};

// The stat cards, in display order, with their text ready to show.
const buildCards = (stats) => [
  {
    key: 'TOTAL_STUDENTS',
    title: 'Total Students',
    value: formatCount(stats.totalStudents.count),
    description: 'View all students',
    link: '/students',
  },
  {
    key: 'PLACEMENT_ELIGIBLE',
    title: 'Placement Eligible',
    value: formatCount(stats.placementEligible.count),
    description: `${stats.placementEligible.percentageOfTotal}% of total students`,
    link: null,
  },
  {
    key: 'STUDENTS_PLACED',
    title: 'Students Placed',
    value: formatCount(stats.studentsPlaced.count),
    description: `${stats.studentsPlaced.placementRate}% placement rate`,
    link: null,
  },
  {
    key: 'PLACEMENT_PERCENTAGE',
    title: 'Placement %',
    value: `${stats.placementPercentage.value}%`,
    description: 'of eligible students',
    link: null,
  },
  {
    key: 'AVG_CTC',
    title: 'Avg CTC',
    value: formatCtcCard(stats.avgCtc.lpa),
    description:
      stats.avgCtc.amount === null
        ? `No job roles with a CTC for the ${stats.avgCtc.batch} batch yet`
        : `${stats.avgCtc.batch} batch · ${stats.avgCtc.rolesCounted} job role${stats.avgCtc.rolesCounted === 1 ? '' : 's'} in ${stats.avgCtc.drivesCounted} drive${stats.avgCtc.drivesCounted === 1 ? '' : 's'}`,
    link: null,
  },
  {
    key: 'HIGHEST_CTC',
    title: 'Highest CTC',
    value: formatCtcCard(stats.highestCtc.lpa),
    description: stats.highestCtc.company
      ? `${stats.highestCtc.company} · ${stats.highestCtc.jobRole}`
      : `No job roles with a CTC for the ${stats.highestCtc.batch} batch yet`,
    link: null,
  },
  {
    key: 'DRIVES_CONDUCTED',
    title: 'Drives conducted',
    value: formatCount(stats.drivesConducted.count),
    description: `Academic year ${stats.drivesConducted.academicYear.label}`,
    link: null,
  },
];

// Eligible students, placed students and the placement rate of a group of active students.
const placementOf = (cohort) => {
  const eligible = cohort.filter(({ placementEligible }) => placementEligible);
  return {
    eligible: eligible.length,
    placed: cohort.filter(({ placed }) => placed).length,
    rate: percent(eligible.filter(({ placed }) => placed).length, eligible.length),
  };
};

// `studentAccounts`: active STUDENT user accounts, whether or not the student has filled in
// a profile. `students`: the active students' profiles, every batch.
const buildStats = (students, studentAccounts, offeringRoles, drivesConducted, academicYear) => {
  const batch = academicYear.placementBatch;
  const placement = placementOf(students);
  const ctc = ctcStats(rolesOpenTo(offeringRoles, batch));

  const stats = {
    totalStudents: { count: studentAccounts },
    placementEligible: { count: placement.eligible, percentageOfTotal: percent(placement.eligible, studentAccounts) },
    studentsPlaced: { count: placement.placed, placementRate: placement.rate },
    placementPercentage: { value: placement.rate },
    avgCtc: {
      batch,
      amount: ctc.average,
      lpa: toLpa(ctc.average),
      rolesCounted: ctc.rolesCounted,
      drivesCounted: ctc.drivesCounted,
      rolesWithoutCtc: ctc.rolesWithoutCtc,
    },
    highestCtc: {
      batch,
      amount: ctc.highest?.rupees ?? null,
      lpa: toLpa(ctc.highest?.rupees ?? null),
      company: ctc.highest?.companyName ?? null,
      jobRole: ctc.highest?.jobRole ?? null,
      driveId: ctc.highest?.driveId ?? null,
    },
    drivesConducted: {
      count: drivesConducted,
      academicYear: { label: academicYear.label, from: academicYear.from, to: academicYear.to },
    },
  };

  return { ...stats, cards: buildCards(stats) };
};

// The chart lines, in display order. `format` turns a value into display text.
const TREND_METRICS = [
  {
    key: 'placementRate',
    label: 'Placement %',
    color: '#0891b2',
    format: (value) => `${value}%`,
  },
  {
    key: 'avgCtcLpa',
    label: 'Avg CTC',
    color: '#7c3aed',
    format: formatLpa,
  },
  {
    key: 'highestCtcLpa',
    label: 'Highest CTC',
    color: '#f59e0b',
    format: formatLpa,
  },
  {
    key: 'companies',
    label: 'Companies',
    color: '#16a34a',
    format: formatCount,
  },
  {
    key: 'studentsPlaced',
    label: 'Students placed',
    color: '#2563eb',
    format: formatCount,
  },
];

const buildMetric = (metric, points) => {
  const latest = points.at(-1);
  const latestValue = latest[metric.key];
  // Compare with the most recent earlier year that has data, and name it: "↑ Up from
  // ₹6.0 LPA in 2026". Years without data (no students, no drives) are skipped.
  const previous = points.slice(0, -1).findLast((point) => point[metric.key] !== null) ?? null;
  const previousValue = previous?.[metric.key] ?? null;
  const change = latestValue === null || previousValue === null ? null : roundTo1(latestValue - previousValue);

  let direction;
  let changeLabel;
  if (latestValue === null) {
    direction = 'none';
    changeLabel = `No data for ${latest.year} yet`;
  } else if (change === null) {
    direction = 'none';
    changeLabel = 'No earlier year to compare';
  } else if (change === 0) {
    direction = 'flat';
    changeLabel = `Same as ${previous.year}`;
  } else {
    direction = change > 0 ? 'up' : 'down';
    changeLabel = `${change > 0 ? '↑ Up' : '↓ Down'} from ${metric.format(previousValue)} in ${previous.year}`;
  }

  return {
    key: metric.key,
    label: metric.label,
    color: metric.color,
    latest: latestValue,
    latestLabel: latestValue === null ? '—' : metric.format(latestValue),
    previous: previousValue,
    previousYear: previous?.year ?? null,
    change,
    changeLabel,
    direction,
    // One entry per year for the chart line; `value` is null when there is no data.
    series: points.map((point) => ({
      year: point.year,
      value: point[metric.key],
      label:
        point[metric.key] === null
          ? `${metric.label} ${point.year}: no data`
          : `${metric.label} ${point.year}: ${metric.format(point[metric.key])}`,
    })),
  };
};

const buildTrend = (students, offeringRoles, years, isDefaultRange) => {
  const points = years.map((year) => {
    // The active students graduating that year.
    const cohort = students.filter(({ batch }) => batch === year);
    const placement = placementOf(cohort);
    // Job roles open to this batch: their CTCs and companies.
    const rolesForBatch = rolesOpenTo(offeringRoles, year);
    const ctc = ctcStats(rolesForBatch);

    return {
      year,
      label: String(year),
      students: cohort.length,
      eligibleStudents: placement.eligible,
      // null when the year has nothing to measure, so the chart shows "no data", not 0.
      studentsPlaced: cohort.length === 0 ? null : placement.placed,
      placementRate: placement.eligible === 0 ? null : placement.rate,
      avgCtcLpa: toLpa(ctc.average),
      highestCtcLpa: toLpa(ctc.highest?.rupees ?? null),
      companies: rolesForBatch.length === 0 ? null : new Set(rolesForBatch.map(({ companyId }) => companyId)).size,
    };
  });

  const fromYear = years[0];
  const toYear = years.at(-1);

  return {
    title: 'Placement Trend',
    subtitle: isDefaultRange
      ? `Placement performance across the last ${years.length} years`
      : `Placement performance from ${fromYear} to ${toYear}`,
    rangeLabel: fromYear === toYear ? String(fromYear) : `${fromYear} – ${toYear}`,
    fromYear,
    toYear,
    // Shown once any batch in the range has students or a drive open to it, so drives and
    // their CTCs show up even before students are registered.
    hasData: points.some(({ students: count, companies }) => count > 0 || (companies ?? 0) > 0),
    emptyState: {
      title: 'No placement data yet',
      description: `There are no students or campus drives for the ${fromYear} to ${toYear} batches yet.`,
    },
    points,
    metrics: TREND_METRICS.map((metric) => buildMetric(metric, points)),
  };
};

export const getAdminDashboard = async (req, res) => {
  try {
    const now = new Date();
    const academicYear = getAcademicYear(now);
    const { fromYear: requestedFrom, toYear: requestedTo } = req.validatedQuery;
    // By default: the batch being placed now and the 4 batches before it.
    const toYear = requestedTo ?? academicYear.placementBatch;
    const fromYear = requestedFrom ?? toYear - (TREND_YEARS - 1);
    const years = Array.from({ length: toYear - fromYear + 1 }, (_, index) => fromYear + index);

    const [rawStudents, studentAccounts, drivesConducted, rawRoles] = await Promise.all([
      prisma.student.findMany({
        where: { status: 'ACTIVE', user: { status: 'ACTIVE' } },
        select: {
          batch: true,
          placementEligible: true,
          cgpa: true,
          backlogs: true,
          departmentId: true,
          degree: { select: { degreeName: true } },
          skills: { select: { skillId: true } },
          // Number of offers (SELECTED applications).
          _count: { select: { applications: { where: { status: 'SELECTED' } } } },
        },
      }),
      // Every student entry, profile filled in or not (deleted accounts are INACTIVE).
      prisma.user.count({ where: { role: 'STUDENT', status: 'ACTIVE' } }),
      prisma.campusDrive.count({
        where: {
          ...conductedDriveWhere(),
          driveDate: { gte: academicYear.from, lte: academicYear.to },
        },
      }),
      // Every job role of the drives that are offering jobs (not draft or cancelled).
      prisma.driveRole.findMany({
        where: { drive: { status: { notIn: NOT_OFFERING_DRIVE_STATUSES } } },
        select: {
          jobRole: true,
          ctcPackage: true,
          graduationYears: true,
          minimumCgpa: true,
          maximumBacklogs: true,
          degrees: true,
          departments: { select: { departmentId: true } },
          skills: { select: { skillId: true } },
          drive: { select: { id: true, companyId: true, company: { select: { name: true } } } },
        },
      }),
    ]);

    const offeringRoles = rawRoles.map((role) => ({
      jobRole: role.jobRole,
      rupees: parseCtc(role.ctcPackage),
      graduationYears: role.graduationYears,
      minimumCgpa: role.minimumCgpa === null ? null : Number(role.minimumCgpa),
      maximumBacklogs: role.maximumBacklogs,
      degrees: role.degrees,
      departmentIds: role.departments.map(({ departmentId }) => departmentId),
      skillIds: role.skills.map(({ skillId }) => skillId),
      driveId: role.drive.id,
      companyId: role.drive.companyId,
      companyName: role.drive.company.name,
    }));

    // Deactivated students are left out of every number.
    const students = rawStudents.map((student) => {
      const profile = {
        cgpa: student.cgpa === null ? null : Number(student.cgpa),
        backlogs: student.backlogs,
        departmentId: student.departmentId,
        batch: student.batch,
        degreeName: student.degree?.degreeName ?? null,
        skillIds: new Set(student.skills.map(({ skillId }) => skillId)),
      };
      return {
        batch: student.batch,
        placementEligible: student.placementEligible && offeringRoles.some((role) => meetsRoleCriteria(profile, role)),
        placed: student._count.applications > 0,
      };
    });

    return res.status(200).json({
      stats: buildStats(students, studentAccounts, offeringRoles, drivesConducted, academicYear),
      placementTrend: buildTrend(
        students,
        offeringRoles,
        years,
        requestedFrom === undefined && requestedTo === undefined,
      ),
    });
  } catch (error) {
    console.error('Failed to fetch admin dashboard:', error.message);
    return res.status(500).json({ message: 'Failed to fetch admin dashboard' });
  }
};
