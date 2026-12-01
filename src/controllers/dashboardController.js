import prisma from '../db.js';
import {
  OPEN_DRIVE_STATUSES,
  eligibleRoleWhere,
  handleError,
  listRoleSelect,
  loadStudent,
  toJob,
} from './jobController.js';
import {
  buildPlacementReadiness,
  buildProfileCompletion,
  getProfileFlags,
} from '../utils/profileScore.js';

const roleWithDepartmentsSelect = {
  ...listRoleSelect,
  departments: { select: { department: { select: { id: true, name: true } } } },
};

const openRoleWhere = {
  drive: { status: { in: OPEN_DRIVE_STATUSES }, company: { status: 'ACTIVE' } },
};

const buildApplicationActivity = (groupedCounts) => {
  const count = (status) =>
    groupedCounts.find((group) => group.status === status)?._count._all ?? 0;
  const total = groupedCounts.reduce((sum, group) => sum + group._count._all, 0);

  return {
    total,
    applied: total,
    shortlisted: count('SHORTLISTED'),
    interviews: count('INTERVIEW'),
    offers: count('SELECTED'),
    rejected: count('REJECTED'),
    withdrawn: count('WITHDRAWN'),
  };
};

const toDriveItem = (job) => ({
  jobId: job.id,
  driveId: job.drive.id,
  company: { id: job.company.id, name: job.company.name },
  jobRole: job.jobRole,
  ctcPackage: job.ctcPackage,
  driveDate: job.drive.driveDate,
  driveTime: job.drive.driveTime,
  driveStatus: job.drive.status,
  applyBy: job.applyBy,
  daysLeft: job.daysLeft,
  application: job.application,
});

const buildUpcomingDrives = (jobs, limit) => {
  const sorted = [...jobs].sort(
    (a, b) =>
      a.drive.driveDate - b.drive.driveDate || a.drive.driveTime.localeCompare(b.drive.driveTime),
  );
  const drivesByStatus = (status) =>
    new Set(jobs.filter((job) => job.drive.status === status).map((job) => job.drive.id)).size;

  return {
    counts: {
      ongoing: drivesByStatus('ONGOING'),
      upcoming: drivesByStatus('UPCOMING'),
    },
    totalJobs: jobs.length,
    items: sorted.slice(0, limit).map(toDriveItem),
  };
};

const applyByTime = (job) => (job.applyBy ? job.applyBy.getTime() : Number.POSITIVE_INFINITY);

const buildRecommended = (eligibleJobs, departmentsByRoleId, limit) => {
  const notApplied = eligibleJobs.filter((job) => job.application === null);
  const sorted = [...notApplied].sort(
    (a, b) => b.match.percentage - a.match.percentage || applyByTime(a) - applyByTime(b),
  );

  return {
    total: notApplied.length,
    items: sorted.slice(0, limit).map((job) => ({
      jobId: job.id,
      driveId: job.drive.id,
      company: { id: job.company.id, name: job.company.name },
      jobRole: job.jobRole,
      ctcPackage: job.ctcPackage,
      match: job.match,
      departments: departmentsByRoleId.get(job.id) ?? [],
      graduationYears: job.eligibility.graduationYears,
      applyBy: job.applyBy,
      daysLeft: job.daysLeft,
    })),
  };
};

// Counts, for each skill, how many companies with open drives ask for it.
const buildSkillsInDemand = (openRoles, student, limit) => {
  const companiesBySkill = new Map();
  const allCompanies = new Set();

  for (const role of openRoles) {
    allCompanies.add(role.drive.companyId);
    for (const { skill } of role.skills) {
      const entry = companiesBySkill.get(skill.id) ?? { skill, companies: new Set() };
      entry.companies.add(role.drive.companyId);
      companiesBySkill.set(skill.id, entry);
    }
  }

  const items = [...companiesBySkill.values()]
    .map(({ skill, companies }) => ({
      skillId: skill.id,
      skill: skill.skill,
      companyCount: companies.size,
      studentHasSkill: student.skillIds.has(skill.id),
    }))
    .sort((a, b) => b.companyCount - a.companyCount || a.skill.localeCompare(b.skill));

  return {
    totalCompanies: allCompanies.size,
    totalSkills: items.length,
    items: items.slice(0, limit),
  };
};

export const getStudentDashboard = async (req, res) => {
  try {
    const { studentId, driveLimit, recommendedLimit, skillLimit } = req.validatedQuery;
    const student = await loadStudent(studentId, req.user);
    const appliedRoleIds = [...student.applicationsByRoleId.keys()];

    const [profile, eligibleRoles, appliedOpenRoles, openRoles, groupedCounts] =
      await Promise.all([
        prisma.student.findUnique({
          where: { id: studentId },
          select: {
            name: true,
            phone: true,
            dateOfBirth: true,
            location: true,
            resume: { select: { id: true } },
            user: { select: { email: true } },
            _count: { select: { projects: true, internships: true } },
          },
        }),
        prisma.driveRole.findMany({
          where: eligibleRoleWhere(student),
          select: roleWithDepartmentsSelect,
        }),
        // Open drives the student already applied to stay on the dashboard even after
        // the apply-by date passes or the student stops meeting the criteria.
        prisma.driveRole.findMany({
          where: { id: { in: appliedRoleIds }, ...openRoleWhere },
          select: roleWithDepartmentsSelect,
        }),
        prisma.driveRole.findMany({
          where: openRoleWhere,
          select: {
            skills: { select: { skill: { select: { id: true, skill: true } } } },
            drive: { select: { companyId: true } },
          },
        }),
        prisma.jobApplication.groupBy({
          by: ['status'],
          where: { studentId },
          _count: { _all: true },
          orderBy: { status: 'asc' },
        }),
      ]);

    const departmentsByRoleId = new Map(
      [...eligibleRoles, ...appliedOpenRoles].map((role) => [
        role.id,
        role.departments.map(({ department }) => department),
      ]),
    );

    const eligibleJobs = eligibleRoles.map((role) => toJob(role, student)).filter(Boolean);
    const eligibleRoleIds = new Set(eligibleJobs.map((job) => job.id));

    const driveJobs = [
      ...eligibleJobs,
      ...appliedOpenRoles
        .filter((role) => !eligibleRoleIds.has(role.id))
        .map((role) => toJob(role, student, { requireSkillMatch: false })),
    ];

    const flags = getProfileFlags({
      cgpa: student.cgpa,
      hasResume: profile.resume !== null,
      skillCount: student.skillIds.size,
      projectCount: profile._count.projects,
      internshipCount: profile._count.internships,
    });

    return res.status(200).json({
      placementOverview: {
        profileCompletion: buildProfileCompletion({ ...profile, email: profile.user.email }, flags),
        placementReadiness: buildPlacementReadiness(flags),
        applicationActivity: buildApplicationActivity(groupedCounts),
      },
      upcomingDrives: buildUpcomingDrives(driveJobs, driveLimit),
      recommendedJobs: buildRecommended(eligibleJobs, departmentsByRoleId, recommendedLimit),
      skillsInDemand: buildSkillsInDemand(openRoles, student, skillLimit),
    });
  } catch (error) {
    return handleError(res, error, 'fetch student dashboard');
  }
};
