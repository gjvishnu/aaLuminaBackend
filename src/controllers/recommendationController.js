import prisma from '../db.js';
import { formatDate } from '../utils/formatDate.js';
import { computeFitScore, FIT_WEIGHTS, MATCH_BANDS } from '../utils/fitScore.js';
import { meetsRoleCriteria } from '../utils/roleEligibility.js';

// The Best Fit Recommendation screen. Each table row is one job role of a campus drive.
//
// - Eligible: ACTIVE, placement-eligible students who meet the role's criteria (same
//   rules as the Jobs screen, the Campus Drives list and Drive Details).
// - Every eligible student gets a fit score for the role (utils/fitScore.js) and falls
//   into the High, Medium or Low band.
// - Cancelled drives are left out.

const NO_DEPARTMENT = { id: null, name: 'No department' };


const roundTo1 = (value) => Math.round(value * 10) / 10;
const percent = (part, whole) => (whole === 0 ? 0 : roundTo1((part / whole) * 100));
const sameText = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

const startOfTodayUtc = () => {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
};

// Registration Open / Registration Closed for active drives; otherwise the drive status.
const driveStatus = (drive) => {
  if (drive.status === 'DRAFT') return { key: 'DRAFT', label: 'Draft' };
  if (drive.status === 'COMPLETED') return { key: 'COMPLETED', label: 'Completed' };
  if (drive.status === 'CANCELLED') return { key: 'CANCELLED', label: 'Cancelled' };
  const open = !drive.registrationEndDate || drive.registrationEndDate >= startOfTodayUtc();
  return open
    ? { key: 'REGISTRATION_OPEN', label: 'Registration Open' }
    : { key: 'REGISTRATION_CLOSED', label: 'Registration Closed' };
};

// Open drives first (soonest first), then closed, drafts, and completed (latest first).
const STATUS_ORDER = ['REGISTRATION_OPEN', 'REGISTRATION_CLOSED', 'DRAFT', 'COMPLETED'];
const compareRows = (a, b) => {
  const byStatus = STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status);
  if (byStatus !== 0) return byStatus;
  const aTime = a.driveDate ? a.driveDate.getTime() : Infinity;
  const bTime = b.driveDate ? b.driveDate.getTime() : Infinity;
  const byDate = a.status === 'COMPLETED' ? bTime - aTime : aTime - bTime;
  return byDate || a.company.name.localeCompare(b.company.name) || a.jobRole.localeCompare(b.jobRole);
};

const roleSelect = {
      id: true,
      jobRole: true,
      ctcPackage: true,
      minimumCgpa: true,
      maximumBacklogs: true,
      graduationYears: true,
      departments: { select: { departmentId: true } },
      skills: { select: { skillId: true, skill: { select: { skill: true } } } },
      drive: {
        select: {
          id: true,
          driveDate: true,
          driveTime: true,
          venue: true,
          status: true,
          registrationEndDate: true,
          company: { select: { id: true, name: true } },
        },
      },
};

const loadRoles = () =>
  prisma.driveRole.findMany({
    where: { drive: { status: { not: 'CANCELLED' } } },
    select: roleSelect,
  });

const loadStudents = () =>
  prisma.student.findMany({
    where: { status: 'ACTIVE', placementEligible: true },
    select: {
      id: true,
      cgpa: true,
      backlogs: true,
      batch: true,
      departmentId: true,
      name: true,
      registrationNumber: true,
      user: { select: { email: true } },
      department: { select: { id: true, name: true } },
      skills: { select: { skillId: true, skill: { select: { skill: true } } } },
      resume: { select: { id: true } },
      _count: { select: { projects: true, internships: true } },
    },
  });

const toCandidate = (student) => ({
  id: student.id,
  cgpa: student.cgpa === null ? null : Number(student.cgpa),
  backlogs: student.backlogs,
  batch: student.batch,
  departmentId: student.departmentId,
  department: student.department ?? NO_DEPARTMENT,
  skillIds: new Set(student.skills.map(({ skillId }) => skillId)),
  skills: student.skills.map(({ skillId, skill }) => ({ id: skillId, name: skill.skill })),
  name: student.name,
  registrationNumber: student.registrationNumber,
  email: student.user.email,
  hasResume: student.resume !== null,
  projectCount: student._count.projects,
  internshipCount: student._count.internships,
});

const buildMatch = (scores) => {
  const total = scores.length;
  return MATCH_BANDS.map(({ key, label, color }) => {
    const count = scores.filter(({ band }) => band === key).length;
    return { key, label, color, count, percentage: percent(count, total) };
  });
};

// Eligible students of a role with their fit scores, best first (ties: higher CGPA, then name).
const scoreRole = (role, candidates) => {
  const criteria = {
    minimumCgpa: role.minimumCgpa === null ? null : Number(role.minimumCgpa),
    maximumBacklogs: role.maximumBacklogs,
    graduationYears: role.graduationYears,
    departmentIds: role.departments.map(({ departmentId }) => departmentId),
    skillIds: role.skills.map(({ skillId }) => skillId),
  };

  return candidates
    .filter((student) => meetsRoleCriteria(student, criteria))
    .map((student) => ({ student, ...computeFitScore(student, criteria.skillIds) }))
    .sort(
      (a, b) =>
        b.score - a.score ||
        (b.student.cgpa ?? -1) - (a.student.cgpa ?? -1) ||
        (a.student.name ?? '').localeCompare(b.student.name ?? ''),
    );
};

const buildRow = (role, candidates) => {
  const scores = scoreRole(role, candidates);

  const byDepartment = new Map();
  for (const { student } of scores) {
    const key = student.department.id;
    const entry = byDepartment.get(key) ?? { department: student.department, eligible: 0 };
    entry.eligible += 1;
    byDepartment.set(key, entry);
  }

  const status = driveStatus(role.drive);
  const eligible = scores.length;

  return {
    roleId: role.id,
    driveId: role.drive.id,
    jobRole: role.jobRole,
    company: role.drive.company,
    ctcPackage: role.ctcPackage,
    driveDate: role.drive.driveDate,
    driveDateLabel: formatDate(role.drive.driveDate),
    driveTime: role.drive.driveTime,
    venue: role.drive.venue,
    status: status.key,
    statusLabel: status.label,
    eligible,
    averageFitScore:
      eligible === 0 ? null : Math.round(scores.reduce((sum, { score }) => sum + score, 0) / eligible),
    match: buildMatch(scores),
    departments: [...byDepartment.values()]
      .sort(
        (a, b) =>
          (a.department.id === null) - (b.department.id === null) ||
          b.eligible - a.eligible ||
          a.department.name.localeCompare(b.department.name),
      )
      .map((entry) => ({ ...entry, percentage: percent(entry.eligible, eligible) })),
    // Kept for the summary cards; removed before the row is sent.
    _scores: scores,
  };
};

// One entry per eligible student across the listed roles, at their best score.
const buildCards = (rows) => {
  const bestByStudent = new Map();
  for (const row of rows) {
    for (const { student, score, band } of row._scores) {
      const best = bestByStudent.get(student.id);
      if (!best || score > best.score) bestByStudent.set(student.id, { score, band });
    }
  }

  const drives = new Set(rows.map(({ driveId }) => driveId)).size;
  const students = [...bestByStudent.values()];
  const bandCount = (key) => students.filter(({ band }) => band === key).length;

  return [
    {
      key: 'TOTAL_DRIVES',
      title: 'Total Drives',
      value: drives,
      caption: `${rows.length} job role${rows.length === 1 ? '' : 's'}`,
    },
    {
      key: 'TOTAL_ELIGIBLE',
      title: 'Total Eligible Students',
      value: students.length,
      caption: 'Across all drives',
    },
    ...MATCH_BANDS.map(({ key, label, caption }) => ({
      key: `${key}_MATCH`,
      title: `${label === 'Low' ? 'Lowest' : label === 'High' ? 'Highest' : label} Match Students`,
      value: bandCount(key),
      caption,
    })),
  ];
};

export const getRecommendations = async (req, res) => {
  try {
    const { driveId, departmentId, batch, jobRole, page, pageSize } = req.validatedQuery;
    const [roles, students] = await Promise.all([loadRoles(), loadStudents()]);

    const candidates = students
      .map(toCandidate)
      .filter((student) => !departmentId || student.departmentId === departmentId)
      .filter((student) => batch === undefined || student.batch === batch);

    const rows = roles
      .filter((role) => !driveId || role.drive.id === driveId)
      .filter((role) => !jobRole || sameText(role.jobRole, jobRole))
      .map((role) => buildRow(role, candidates))
      .sort(compareRows);

    const total = rows.length;

    return res.status(200).json({
      cards: buildCards(rows),
      matchBands: MATCH_BANDS.map(({ key, label, min, max, color }) => ({ key, label, min, max, color })),
      fitWeights: FIT_WEIGHTS,
      data: rows
        .slice((page - 1) * pageSize, page * pageSize)
        .map(({ _scores, ...row }) => row),
      pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    });
  } catch (error) {
    console.error('Failed to fetch recommendations:', error.message);
    return res.status(500).json({ message: 'Failed to fetch recommendations' });
  }
};

// Options for the Drives, Department, Batch and Job Role filters.
export const getRecommendationFilters = async (req, res) => {
  try {
    const [roles, departments, studentBatches] = await Promise.all([
      loadRoles(),
      prisma.department.findMany({
        where: { status: 'ACTIVE' },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
      prisma.student.findMany({
        where: { status: 'ACTIVE', batch: { not: null } },
        distinct: ['batch'],
        select: { batch: true },
      }),
    ]);

    const drives = new Map();
    for (const { drive } of roles) {
      if (!drives.has(drive.id)) {
        drives.set(drive.id, {
          value: drive.id,
          label: `${drive.company.name} · ${formatDate(drive.driveDate)}`,
          driveDate: drive.driveDate,
        });
      }
    }

    const jobRoles = new Map();
    for (const { jobRole } of roles) {
      const key = jobRole.trim().toLowerCase();
      if (!jobRoles.has(key)) jobRoles.set(key, { value: jobRole.trim(), label: jobRole.trim() });
    }

    const batches = new Set(studentBatches.map(({ batch }) => batch));
    roles.forEach(({ graduationYears }) => graduationYears.forEach((year) => batches.add(year)));

    return res.status(200).json({
      drives: [...drives.values()]
        .sort((a, b) => (b.driveDate?.getTime() ?? 0) - (a.driveDate?.getTime() ?? 0))
        .map(({ value, label }) => ({ value, label })),
      departments: departments.map(({ id, name }) => ({ value: id, label: name })),
      batches: [...batches].sort((a, b) => b - a).map((year) => ({ value: year, label: String(year) })),
      jobRoles: [...jobRoles.values()].sort((a, b) => a.label.localeCompare(b.label)),
    });
  } catch (error) {
    console.error('Failed to fetch recommendation filters:', error.message);
    return res.status(500).json({ message: 'Failed to fetch recommendation filters' });
  }
};

// ---------------------------------------------------------------------------
// Drive Students screen (/jdrecommendation/:driveId/students?roleId=): one role's
// eligible students, ranked by fit score.

const roleHeader = (role) => {
  const status = driveStatus(role.drive);
  return {
    roleId: role.id,
    driveId: role.drive.id,
    jobRole: role.jobRole,
    company: role.drive.company,
    ctcPackage: role.ctcPackage,
    driveDate: role.drive.driveDate,
    driveDateLabel: formatDate(role.drive.driveDate),
    driveTime: role.drive.driveTime,
    venue: role.drive.venue,
    status: status.key,
    statusLabel: status.label,
    skills: role.skills.map(({ skillId, skill }) => ({ id: skillId, name: skill.skill })),
  };
};

const loadRoleOr404 = async (roleId, res) => {
  const role = await prisma.driveRole.findUnique({ where: { id: roleId }, select: roleSelect });
  if (!role) res.status(404).json({ message: 'Job role not found' });
  return role;
};

const studentRow = (entry, rank, roleSkillIds) => ({
  rank,
  studentId: entry.student.id,
  name: entry.student.name,
  registrationNumber: entry.student.registrationNumber,
  email: entry.student.email,
  department: entry.student.department,
  batch: entry.student.batch,
  cgpa: entry.student.cgpa,
  backlogs: entry.student.backlogs,
  // The role's skills the student has come first.
  skills: entry.student.skills
    .map((skill) => ({ ...skill, matched: roleSkillIds.has(skill.id) }))
    .sort((a, b) => b.matched - a.matched || a.name.localeCompare(b.name)),
  fitScore: entry.score,
  band: entry.band,
  breakdown: entry.breakdown,
  matchedSkills: entry.matchedSkills,
  totalSkills: entry.totalSkills,
});

const matchesSearch = (entry, search) => {
  if (!search) return true;
  const text = search.toLowerCase();
  return (
    [entry.student.name, entry.student.registrationNumber, entry.student.email]
      .filter(Boolean)
      .some((value) => value.toLowerCase().includes(text)) ||
    entry.student.skills.some(({ name }) => name.toLowerCase().includes(text))
  );
};

const option = (value, label) => ({ value, label });

export const getRoleRecommendationStudents = async (req, res) => {
  try {
    const role = await loadRoleOr404(req.params.roleId, res);
    if (!role) return undefined;

    const { band, search, departmentId, batch, page, pageSize } = req.validatedQuery;
    const allScores = scoreRole(role, (await loadStudents()).map(toCandidate));

    // Department and batch options come from every eligible student of the role.
    const departments = new Map();
    const batches = new Set();
    for (const { student } of allScores) {
      departments.set(student.department.id, student.department);
      if (student.batch !== null) batches.add(student.batch);
    }

    const scores = allScores
      // 'NONE' picks the students without a department.
      .filter(({ student }) => !departmentId || student.departmentId === (departmentId === 'NONE' ? null : departmentId))
      .filter(({ student }) => batch === undefined || student.batch === batch);
    const ranked = scores.map((entry, index) => ({ entry, rank: index + 1 }));
    const listed = ranked
      .filter(({ entry }) => !band || entry.band === band)
      .filter(({ entry }) => matchesSearch(entry, search));

    const roleSkillIds = new Set(role.skills.map(({ skillId }) => skillId));
    const total = listed.length;

    return res.status(200).json({
      role: roleHeader(role),
      summary: { eligible: scores.length, match: buildMatch(scores) },
      matchBands: MATCH_BANDS.map(({ key, label, min, max, color }) => ({ key, label, min, max, color })),
      fitWeights: FIT_WEIGHTS,
      filters: {
        departments: [...departments.values()]
          .sort((a, b) => (a.id === null) - (b.id === null) || a.name.localeCompare(b.name))
          .map(({ id, name }) => option(id ?? 'NONE', name)),
        batches: [...batches].sort((a, b) => b - a).map((year) => option(year, String(year))),
      },
      data: listed
        .slice((page - 1) * pageSize, page * pageSize)
        .map(({ entry, rank }) => studentRow(entry, rank, roleSkillIds)),
      pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    });
  } catch (error) {
    console.error('Failed to fetch role recommendation students:', error.message);
    return res.status(500).json({ message: 'Failed to fetch recommended students' });
  }
};

// The "View Details" pop-up: one eligible student's fit for the role.
export const getRoleRecommendationStudent = async (req, res) => {
  try {
    const role = await loadRoleOr404(req.params.roleId, res);
    if (!role) return undefined;

    const scores = scoreRole(role, (await loadStudents()).map(toCandidate));
    const index = scores.findIndex(({ student }) => student.id === req.params.studentId);
    if (index === -1) {
      return res.status(404).json({ message: 'This student is not eligible for this job role' });
    }

    const entry = scores[index];
    const roleSkillIds = new Set(role.skills.map(({ skillId }) => skillId));
    const [profile, application] = await Promise.all([
      prisma.student.findUnique({
        where: { id: entry.student.id },
        select: {
          phone: true,
          resume: { select: { url: true, fileName: true, mimeType: true } },
          projects: {
            orderBy: { createdAt: 'desc' },
            select: {
              id: true,
              title: true,
              projectType: true,
              technologies: { select: { skill: { select: { skill: true } } } },
            },
          },
          internships: {
            orderBy: { startDate: 'desc' },
            select: { id: true, title: true, companyName: true, startDate: true, endDate: true },
          },
        },
      }),
      prisma.jobApplication.findUnique({
        where: { studentId_driveRoleId: { studentId: entry.student.id, driveRoleId: role.id } },
        select: { id: true, status: true, appliedAt: true },
      }),
    ]);

    const studentSkillIds = entry.student.skillIds;
    return res.status(200).json({
      role: roleHeader(role),
      student: {
        ...studentRow(entry, index + 1, roleSkillIds),
        phone: profile.phone,
        resume: profile.resume,
        projects: profile.projects.map((project) => ({
          id: project.id,
          title: project.title,
          projectType: project.projectType,
          technologies: project.technologies.map(({ skill }) => skill.skill),
        })),
        internships: profile.internships,
        missingSkills: role.skills
          .filter(({ skillId }) => !studentSkillIds.has(skillId))
          .map(({ skillId, skill }) => ({ id: skillId, name: skill.skill })),
        application,
      },
      eligibleStudents: scores.length,
    });
  } catch (error) {
    console.error('Failed to fetch role recommendation student:', error.message);
    return res.status(500).json({ message: 'Failed to fetch student details' });
  }
};
