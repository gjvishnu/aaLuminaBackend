import prisma from '../db.js';
import { buildProfileCompletion, getProfileFlags } from '../utils/profileScore.js';

// Campus-wide numbers for the admin Students screen: the "Department-wise Eligible
// Students" chart and the "Need Attention" card. Only ACTIVE students are counted.

const LOW_CGPA_BELOW = 6.5;
const INCOMPLETE_PROFILE_BELOW = 80;

const roundTo1 = (value) => Math.round(value * 10) / 10;

const buildDepartmentWise = (departments, eligibleStudents) => {
  const countByDepartment = new Map();
  for (const { departmentId } of eligibleStudents) {
    countByDepartment.set(departmentId, (countByDepartment.get(departmentId) ?? 0) + 1);
  }

  const total = eligibleStudents.length;
  const percentage = (count) => (total === 0 ? 0 : roundTo1((count / total) * 100));

  // Every active department is listed, even with 0 eligible students. A deactivated
  // department is listed only while eligible students are still assigned to it, so
  // the rows always add up to the total.
  const rows = departments
    .map((department) => {
      const eligible = countByDepartment.get(department.id) ?? 0;
      return {
        id: department.id,
        name: department.name,
        status: department.status,
        eligible,
        percentage: percentage(eligible),
      };
    })
    .filter(({ status, eligible }) => status === 'ACTIVE' || eligible > 0);

  rows.sort((a, b) => b.eligible - a.eligible || a.name.localeCompare(b.name));

  // Eligible students without a department get their own row, so the rows add up to the total.
  const withoutDepartment = countByDepartment.get(null) ?? 0;
  if (withoutDepartment > 0) {
    rows.push({
      id: null,
      name: 'No department',
      status: null,
      eligible: withoutDepartment,
      percentage: percentage(withoutDepartment),
    });
  }

  return { totalEligible: total, departments: rows };
};

const buildNeedAttention = (students) => {
  const count = (predicate) => students.filter(predicate).length;

  return [
    {
      key: 'LOW_CGPA',
      title: `Low CGPA (< ${LOW_CGPA_BELOW})`,
      description: `Students with CGPA less than ${LOW_CGPA_BELOW}`,
      count: count(({ cgpa }) => cgpa !== null && cgpa < LOW_CGPA_BELOW),
    },
    {
      key: 'ACTIVE_BACKLOGS',
      title: 'Active Backlogs',
      description: 'Students having active backlogs',
      count: count(({ backlogs }) => backlogs !== null && backlogs > 0),
    },
    {
      key: 'NO_RESUME',
      title: 'No Resume Uploaded',
      description: "Students who haven't uploaded resume",
      count: count(({ hasResume }) => !hasResume),
    },
    {
      key: 'INCOMPLETE_PROFILE',
      title: 'Incomplete Profile',
      description: `Students with profile completion < ${INCOMPLETE_PROFILE_BELOW}%`,
      count: count(({ profileCompletion }) => profileCompletion < INCOMPLETE_PROFILE_BELOW),
    },
    {
      key: 'NO_DRIVE_APPLICATIONS',
      title: 'No Drive Applications',
      description: "Eligible students who haven't applied",
      count: count(({ placementEligible, applications }) => placementEligible && applications === 0),
    },
  ];
};

export const getStudentInsights = async (req, res) => {
  try {
    // Department and batch filters apply to Need Attention only; the department chart
    // always compares every department.
    const { departmentId, batch } = req.validatedQuery ?? {};
    const [departments, rawStudents] = await Promise.all([
      prisma.department.findMany({
        select: { id: true, name: true, status: true },
        orderBy: { name: 'asc' },
      }),
      prisma.student.findMany({
        where: { status: 'ACTIVE' },
        select: {
          departmentId: true,
          batch: true,
          cgpa: true,
          backlogs: true,
          placementEligible: true,
          name: true,
          phone: true,
          dateOfBirth: true,
          location: true,
          user: { select: { email: true } },
          resume: { select: { id: true } },
          _count: {
            select: { skills: true, projects: true, internships: true, applications: true },
          },
        },
      }),
    ]);

    const students = rawStudents.map((student) => {
      const cgpa = student.cgpa === null ? null : Number(student.cgpa);
      const hasResume = student.resume !== null;
      const flags = getProfileFlags({
        cgpa,
        hasResume,
        skillCount: student._count.skills,
        projectCount: student._count.projects,
        internshipCount: student._count.internships,
      });

      return {
        departmentId: student.departmentId,
        batch: student.batch,
        cgpa,
        backlogs: student.backlogs,
        placementEligible: student.placementEligible,
        hasResume,
        applications: student._count.applications,
        profileCompletion: buildProfileCompletion(
          { ...student, email: student.user.email },
          flags,
        ).percentage,
      };
    });

    return res.status(200).json({
      totalStudents: students.length,
      departmentWiseEligible: buildDepartmentWise(
        departments,
        students.filter(({ placementEligible }) => placementEligible),
      ),
      needAttention: buildNeedAttention(
        students.filter(
          (student) =>
            (!departmentId || student.departmentId === departmentId) &&
            (batch === undefined || student.batch === batch),
        ),
      ),
      needAttentionScope: { departmentId: departmentId ?? null, batch: batch ?? null },
    });
  } catch (error) {
    console.error('Failed to fetch student insights:', error.message);
    return res.status(500).json({ message: 'Failed to fetch student insights' });
  }
};
