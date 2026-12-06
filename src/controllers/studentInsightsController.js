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

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

// The Need Attention items, in display order. `matches` decides who is in the item, for both
// the count on the card and the student list; `detail` is the reason shown next to each
// student in the list; `compare` sorts that list, worst first.
export const ATTENTION_ITEMS = [
  {
    key: 'LOW_CGPA',
    title: `Low CGPA (< ${LOW_CGPA_BELOW})`,
    description: `Students with CGPA less than ${LOW_CGPA_BELOW}`,
    matches: ({ cgpa }) => cgpa !== null && cgpa < LOW_CGPA_BELOW,
    detail: ({ cgpa }) => `CGPA ${cgpa}`,
    compare: (a, b) => a.cgpa - b.cgpa,
  },
  {
    key: 'ACTIVE_BACKLOGS',
    title: 'Active Backlogs',
    description: 'Students having active backlogs',
    matches: ({ backlogs }) => backlogs !== null && backlogs > 0,
    detail: ({ backlogs }) => plural(backlogs, 'backlog'),
    compare: (a, b) => b.backlogs - a.backlogs,
  },
  {
    key: 'NO_RESUME',
    title: 'No Resume Uploaded',
    description: "Students who haven't uploaded resume",
    matches: ({ hasResume }) => !hasResume,
    detail: () => 'Resume not uploaded',
    compare: () => 0,
  },
  {
    key: 'INCOMPLETE_PROFILE',
    title: 'Incomplete Profile',
    description: `Students with profile completion < ${INCOMPLETE_PROFILE_BELOW}%`,
    matches: ({ profileCompletion }) => profileCompletion < INCOMPLETE_PROFILE_BELOW,
    detail: ({ profileCompletion, missingItems }) =>
      `${profileCompletion}% complete${missingItems.length ? ` · Missing: ${missingItems.join(', ')}` : ''}`,
    compare: (a, b) => a.profileCompletion - b.profileCompletion,
  },
  {
    key: 'NO_DRIVE_APPLICATIONS',
    title: 'No Drive Applications',
    description: "Eligible students who haven't applied",
    matches: ({ placementEligible, applications }) => placementEligible && applications === 0,
    detail: () => 'Eligible, no applications yet',
    compare: () => 0,
  },
];

const buildNeedAttention = (students) =>
  ATTENTION_ITEMS.map(({ key, title, description, matches }) => ({
    key,
    title,
    description,
    count: students.filter(matches).length,
  }));

// Every ACTIVE student with the numbers the insights are worked out from.
const loadInsightStudents = async () => {
  const rawStudents = await prisma.student.findMany({
    where: { status: 'ACTIVE' },
    select: {
      id: true,
      registrationNumber: true,
      departmentId: true,
      department: { select: { id: true, name: true } },
      batch: true,
      semester: true,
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
  });

  return rawStudents.map((student) => {
    const cgpa = student.cgpa === null ? null : Number(student.cgpa);
    const hasResume = student.resume !== null;
    const flags = getProfileFlags({
      cgpa,
      hasResume,
      skillCount: student._count.skills,
      projectCount: student._count.projects,
      internshipCount: student._count.internships,
    });
    const completion = buildProfileCompletion({ ...student, email: student.user.email }, flags);

    return {
      id: student.id,
      name: student.name,
      email: student.user.email,
      registrationNumber: student.registrationNumber,
      departmentId: student.departmentId,
      department: student.department,
      batch: student.batch,
      semester: student.semester,
      cgpa,
      backlogs: student.backlogs,
      placementEligible: student.placementEligible,
      hasResume,
      applications: student._count.applications,
      profileCompletion: completion.percentage,
      missingItems: completion.checklist.filter(({ done }) => !done).map(({ label }) => label),
    };
  });
};

// Need Attention follows the Department and Batch dropdowns.
const inScope = ({ departmentId, batch }) => (student) =>
  (!departmentId || student.departmentId === departmentId) &&
  (batch === undefined || student.batch === batch);

export const getStudentInsights = async (req, res) => {
  try {
    // Department and batch filters apply to Need Attention only; the department chart
    // always compares every department.
    const { departmentId, batch } = req.validatedQuery ?? {};
    const [departments, students] = await Promise.all([
      prisma.department.findMany({
        select: { id: true, name: true, status: true },
        orderBy: { name: 'asc' },
      }),
      loadInsightStudents(),
    ]);

    return res.status(200).json({
      totalStudents: students.length,
      departmentWiseEligible: buildDepartmentWise(
        departments,
        students.filter(({ placementEligible }) => placementEligible),
      ),
      needAttention: buildNeedAttention(students.filter(inScope({ departmentId, batch }))),
      needAttentionScope: { departmentId: departmentId ?? null, batch: batch ?? null },
    });
  } catch (error) {
    console.error('Failed to fetch student insights:', error.message);
    return res.status(500).json({ message: 'Failed to fetch student insights' });
  }
};

// GET /api/students/insights/attention: the students behind one Need Attention item,
// one page at a time. Uses the same rules and filters as the counts on the card.
export const getAttentionStudents = async (req, res) => {
  try {
    const { key, departmentId, batch, search, page, pageSize } = req.validatedQuery;
    const item = ATTENTION_ITEMS.find((attentionItem) => attentionItem.key === key);
    const term = search?.toLowerCase();

    const matching = (await loadInsightStudents())
      .filter(inScope({ departmentId, batch }))
      .filter(item.matches)
      .filter(
        (student) =>
          !term ||
          [student.name, student.email, student.registrationNumber].some((value) =>
            value?.toLowerCase().includes(term),
          ),
      )
      .sort(
        (a, b) =>
          item.compare(a, b) || (a.name ?? a.email).localeCompare(b.name ?? b.email),
      );

    const total = matching.length;

    return res.status(200).json({
      key: item.key,
      title: item.title,
      description: item.description,
      students: matching
        .slice((page - 1) * pageSize, page * pageSize)
        .map(({ departmentId: _departmentId, missingItems, ...student }) => ({
          ...student,
          missingItems,
          detail: item.detail({ ...student, missingItems }),
        })),
      pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    });
  } catch (error) {
    console.error('Failed to fetch need-attention students:', error.message);
    return res.status(500).json({ message: 'Failed to fetch need-attention students' });
  }
};
