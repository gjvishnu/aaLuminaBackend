import prisma from '../db.js';
import { formatDate } from '../utils/formatDate.js';
import { buildProfileCompletion, getProfileFlags } from '../utils/profileScore.js';
import {
  eligibilityStudentSelect,
  isPlacementEligible,
  loadOfferingRoleCriteria,
} from '../utils/placementEligibility.js';

// Numbers for the admin Students screen: the "Department-wise Eligible Students" chart
// and the "Need Attention" card. Only active students are counted (active student profile
// and active login account, as on the Dashboard). Both follow the screen's Department and
// Batch dropdowns. "Eligible" is the Dashboard's rule (utils/placementEligibility.js):
// eligible for at least one job role currently offering jobs, so both screens agree.

const LOW_CGPA_BELOW = 6.5;
const INCOMPLETE_PROFILE_BELOW = 80;

const roundTo1 = (value) => Math.round(value * 10) / 10;

// `allDepartmentsTotal` is what the percentages are shares of: the eligible students of every
// department (in the batch filter). Without a department filter it equals the total, so the
// rows add up to 100%; with one, the single row shows that department's real share.
const buildDepartmentWise = (departments, eligibleStudents, allDepartmentsTotal = eligibleStudents.length) => {
  const countByDepartment = new Map();
  for (const { departmentId } of eligibleStudents) {
    countByDepartment.set(departmentId, (countByDepartment.get(departmentId) ?? 0) + 1);
  }

  const total = eligibleStudents.length;
  const percentage = (count) =>
    allDepartmentsTotal === 0 ? 0 : roundTo1((count / allDepartmentsTotal) * 100);

  // Every active department (of the ones passed in) is listed, even with 0 eligible
  // students. A deactivated department is listed only while eligible students are still
  // assigned to it, so the rows always add up to the total.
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

  return { totalEligible: total, allDepartmentsEligible: allDepartmentsTotal, departments: rows };
};

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

// The Need Attention items, in display order. `matches` decides who is in the item, for both
// the count on the card and the student list; `detail` is the reason shown next to each
// student in the list; `compare` sorts that list, worst first.
// Most items look at student records. An item with `source: 'accounts'` looks instead at
// active STUDENT user accounts that have no student record yet.
export const ATTENTION_ITEMS = [
  {
    key: 'PROFILE_NOT_CREATED',
    title: 'Profile Not Created',
    description: "Student accounts that haven't created their student profile",
    source: 'accounts',
    matches: () => true,
    detail: ({ createdAt }) => `Account created ${formatDate(createdAt)} · no student profile yet`,
    // Waiting longest first.
    compare: (a, b) => a.createdAt - b.createdAt,
  },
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

// The people an item is about, within the Department and Batch dropdowns. Accounts without
// a student record have no department or batch, so a department or batch filter leaves
// none of them (the Student Directory works the same way).
const itemPeople = (item, { students, accounts }, scope) =>
  item.source === 'accounts'
    ? scope.departmentId || scope.batch !== undefined
      ? []
      : accounts
    : students.filter(inScope(scope));

const buildNeedAttention = (people, scope) =>
  ATTENTION_ITEMS.map((item) => ({
    key: item.key,
    title: item.title,
    description: item.description,
    count: itemPeople(item, people, scope).filter(item.matches).length,
  }));

// Active STUDENT accounts with no student record yet, shaped like the student rows of the
// Need Attention list (no profile fields; `id` is null because there is no record).
const loadAccountsWithoutProfile = async () => {
  const users = await prisma.user.findMany({
    where: { role: 'STUDENT', status: 'ACTIVE', student: { is: null } },
    select: { userUuid: true, email: true, createdAt: true },
  });

  return users.map((user) => ({
    id: null,
    userUuid: user.userUuid,
    profileCompleted: false,
    name: null,
    email: user.email,
    registrationNumber: null,
    departmentId: null,
    department: null,
    batch: null,
    semester: null,
    cgpa: null,
    backlogs: null,
    placementEligible: false,
    hasResume: false,
    applications: 0,
    profileCompletion: 0,
    missingItems: [],
    createdAt: user.createdAt,
  }));
};

// Every active student with the numbers the insights are worked out from.
const loadInsightStudents = async () => {
  const [rawStudents, roleCriteria] = await Promise.all([
    prisma.student.findMany({
      where: { status: 'ACTIVE', user: { status: 'ACTIVE' } },
      select: {
        ...eligibilityStudentSelect,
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
    }),
    loadOfferingRoleCriteria(),
  ]);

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
      profileCompleted: true,
      name: student.name,
      email: student.user.email,
      registrationNumber: student.registrationNumber,
      departmentId: student.departmentId,
      department: student.department,
      batch: student.batch,
      semester: student.semester,
      cgpa,
      backlogs: student.backlogs,
      placementEligible: isPlacementEligible(student, roleCriteria),
      hasResume,
      applications: student._count.applications,
      profileCompletion: completion.percentage,
      missingItems: completion.checklist.filter(({ done }) => !done).map(({ label }) => label),
    };
  });
};

// The chart and Need Attention follow the Department and Batch dropdowns.
const inScope = ({ departmentId, batch }) => (student) =>
  (!departmentId || student.departmentId === departmentId) &&
  (batch === undefined || student.batch === batch);

export const getStudentInsights = async (req, res) => {
  try {
    // The Department and Batch dropdowns narrow both the chart and Need Attention.
    const { departmentId, batch } = req.validatedQuery ?? {};
    const scope = { departmentId, batch };
    const [departments, students, accounts] = await Promise.all([
      prisma.department.findMany({
        select: { id: true, name: true, status: true },
        orderBy: { name: 'asc' },
      }),
      loadInsightStudents(),
      loadAccountsWithoutProfile(),
    ]);

    const scopedStudents = students.filter(inScope(scope));
    // Eligible students of every department in the batch: the base for the percentages.
    const eligibleInBatch = students.filter(
      (student) => student.placementEligible && inScope({ batch })(student),
    );
    // With a department picked, the chart lists only that department.
    const chartDepartments = departmentId
      ? departments.filter(({ id }) => id === departmentId)
      : departments;
    const appliedScope = { departmentId: departmentId ?? null, batch: batch ?? null };

    return res.status(200).json({
      totalStudents: scopedStudents.length,
      departmentWiseEligible: buildDepartmentWise(
        chartDepartments,
        scopedStudents.filter(({ placementEligible }) => placementEligible),
        eligibleInBatch.length,
      ),
      needAttention: buildNeedAttention({ students, accounts }, scope),
      // The filters applied to the whole response; needAttentionScope is kept for older clients.
      scope: appliedScope,
      needAttentionScope: appliedScope,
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

    const people =
      item.source === 'accounts'
        ? { students: [], accounts: await loadAccountsWithoutProfile() }
        : { students: await loadInsightStudents(), accounts: [] };

    const matching = itemPeople(item, people, { departmentId, batch })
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
        .map(({ departmentId: _departmentId, createdAt: _createdAt, missingItems, ...student }) => ({
          ...student,
          missingItems,
          detail: item.detail({ ...student, missingItems, createdAt: _createdAt }),
        })),
      pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    });
  } catch (error) {
    console.error('Failed to fetch need-attention students:', error.message);
    return res.status(500).json({ message: 'Failed to fetch need-attention students' });
  }
};
