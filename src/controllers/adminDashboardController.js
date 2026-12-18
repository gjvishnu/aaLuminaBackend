import prisma from '../db.js';
import { parseCtc, toLpa } from '../utils/ctc.js';
import { conductedDriveWhere } from '../utils/driveConducted.js';

// Numbers for the admin / placement officer Dashboard: the stat cards and the
// Placement Trend chart. Every piece of text the screen shows (titles, formatted
// values, the year badge, "since 2022" lines) is built here, so the frontend only
// lays it out.
//
// - A student is "placed" when at least one of their applications is SELECTED (an offer).
// - Avg CTC and Highest CTC describe the CTC offered by the job roles of the drives
//   (not by students' offers). Draft and cancelled drives are left out.
//   CTC comes from the role's free-text ctcPackage (see utils/ctc.js).
// - The "placement batch" is the batch graduating at the end of the current academic
//   year (2027 during 2026-27): the students being placed now. The CTC cards cover the
//   roles open to that batch, and the trend ends at it by default, so the cards always
//   match the trend's latest year.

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

// `studentAccounts`: active STUDENT user accounts, whether or not the student has filled in
// a profile. Total Students shows every student entry; eligibility, placements and the
// trend need profile details (batch, eligibility), so they use the student records.
const buildStats = (students, studentAccounts, offeringRoles, drivesConducted, academicYear) => {
  const active = students.filter(({ status }) => status === 'ACTIVE');
  const eligible = active.filter(({ placementEligible }) => placementEligible);
  const placed = active.filter(({ placed: isPlaced }) => isPlaced);
  const placedEligible = eligible.filter(({ placed: isPlaced }) => isPlaced);
  const placementPercentage = percent(placedEligible.length, eligible.length);
  const batch = academicYear.placementBatch;
  const ctc = ctcStats(rolesOpenTo(offeringRoles, batch));

  const stats = {
    totalStudents: { count: studentAccounts },
    placementEligible: {
      count: eligible.length,
      percentageOfTotal: percent(eligible.length, studentAccounts),
    },
    studentsPlaced: { count: placed.length, placementRate: placementPercentage },
    placementPercentage: { value: placementPercentage },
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

// The chart lines, in display order. `format` turns a value into display text and
// `formatChange` turns the difference between the first and last year into text.
const TREND_METRICS = [
  {
    key: 'placementRate',
    label: 'Placement %',
    color: '#0891b2',
    format: (value) => `${value}%`,
    formatChange: (change) => `${Math.abs(change).toFixed(1)} pts`,
  },
  {
    key: 'avgCtcLpa',
    label: 'Avg CTC',
    color: '#7c3aed',
    format: formatLpa,
    formatChange: (change) => formatLpa(Math.abs(change)),
  },
  {
    key: 'highestCtcLpa',
    label: 'Highest CTC',
    color: '#f59e0b',
    format: formatLpa,
    formatChange: (change) => formatLpa(Math.abs(change)),
  },
  {
    key: 'companies',
    label: 'Companies',
    color: '#16a34a',
    format: formatCount,
    formatChange: (change) => formatCount(Math.abs(change)),
  },
  {
    key: 'studentsPlaced',
    label: 'Students placed',
    color: '#2563eb',
    format: formatCount,
    formatChange: (change) => formatCount(Math.abs(change)),
  },
];

const buildMetric = (metric, points) => {
  const latest = points.at(-1);
  // Compare against the earliest year that has a value, e.g. "since 2024" when the
  // first CTC data is from 2024; fall back to the first year of the range.
  const first = points.find((point) => point[metric.key] !== null) ?? points[0];
  const firstValue = first[metric.key];
  const latestValue = latest[metric.key];
  const change =
    firstValue === null || latestValue === null || first === latest
      ? null
      : roundTo1(latestValue - firstValue);

  let direction;
  let changeLabel;
  if (latestValue === null) {
    direction = 'none';
    changeLabel = `No data for ${latest.year}`;
  } else if (change === null) {
    direction = 'none';
    changeLabel = `First data in ${latest.year}`;
  } else if (change === 0) {
    direction = 'flat';
    changeLabel = `No change since ${first.year}`;
  } else {
    direction = change > 0 ? 'up' : 'down';
    changeLabel = `${change > 0 ? '↑' : '↓'} ${metric.formatChange(change)} since ${first.year}`;
  }

  return {
    key: metric.key,
    label: metric.label,
    color: metric.color,
    latest: latestValue,
    latestLabel: latestValue === null ? '—' : metric.format(latestValue),
    first: firstValue,
    firstYear: first.year,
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
    // The batch graduating that year, active or not, so past batches stay complete.
    const cohort = students.filter(({ batch }) => batch === year);
    const eligible = cohort.filter(({ placementEligible }) => placementEligible);
    const placed = cohort.filter(({ placed: isPlaced }) => isPlaced);
    // Job roles open to this batch: their CTCs and companies.
    const rolesForBatch = rolesOpenTo(offeringRoles, year);
    const ctc = ctcStats(rolesForBatch);

    return {
      year,
      label: String(year),
      students: cohort.length,
      eligibleStudents: eligible.length,
      studentsPlaced: placed.length,
      placementRate: percent(
        eligible.filter(({ placed: isPlaced }) => isPlaced).length,
        eligible.length,
      ),
      avgCtcLpa: toLpa(ctc.average),
      highestCtcLpa: toLpa(ctc.highest?.rupees ?? null),
      companies: new Set(rolesForBatch.map(({ companyId }) => companyId)).size,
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
    hasData: points.some(({ students: count }) => count > 0),
    emptyState: {
      title: 'No placement data yet',
      description: `There are no students in the ${fromYear} to ${toYear} batches yet.`,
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
        select: {
          status: true,
          batch: true,
          placementEligible: true,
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
          drive: { select: { id: true, companyId: true, company: { select: { name: true } } } },
        },
      }),
    ]);

    const students = rawStudents.map((student) => ({
      status: student.status,
      batch: student.batch,
      placementEligible: student.placementEligible,
      placed: student._count.applications > 0,
    }));

    const offeringRoles = rawRoles.map((role) => ({
      jobRole: role.jobRole,
      rupees: parseCtc(role.ctcPackage),
      graduationYears: role.graduationYears,
      driveId: role.drive.id,
      companyId: role.drive.companyId,
      companyName: role.drive.company.name,
    }));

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
