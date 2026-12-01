import { createHash } from 'node:crypto';
import prisma from '../db.js';
import { queueWriting, writingStatus } from '../utils/aiWriter.js';
import { chatJson, OLLAMA_MODEL } from '../utils/ollama.js';
import { buildPlacementReadiness, getProfileFlags } from '../utils/profileScore.js';
import { meetsRoleCriteria } from '../utils/roleEligibility.js';

// Lumina Insights on the admin Dashboard: a college-wide, department-by-department analysis.
//
// 1. Every number, title, description and student list is worked out here from the
//    database by the rules below, so the facts are always exact.
//    - Strengths and Concerns are findings about departments, compared with the college.
//    - Needs Attention covers the whole college, with where it is concentrated, plus
//      departments whose students are not applying.
// 2. The local Ollama model adds a recommendation and an action label per insight. Only the
//    finding is sent to it, never student names, and a reply containing a digit is rejected.
// 3. The model is slow on a laptop CPU, so the API answers at once with standard
//    recommendations and asks the model in the background, one insight at a time with the
//    dashboard highlights first. Answers are cached per insight until its numbers change;
//    the response's ai.status tells the screen when to fetch again.
//
// Students analysed: ACTIVE students the placement cell has not marked "not placement
// eligible". Students who already have an offer are left out of Needs Attention.

// ---- Thresholds (percentages unless noted)
const READY_AT = 80; // a department's average readiness at or above this is strong
const LOW_READINESS_BELOW = 50; // a student or department below this is low
const LOW_CGPA_BELOW = 6.5; // CGPA
const COMPARE_GAP = 10; // points above / below the college average that count as a difference
const PLACEMENT_LEAD_AT = 50; // a department placement rate at or above this is a strength
const PLACEMENT_TRAIL_GAP = 15; // points below the college placement rate
const ACTIVE_APPLYING_AT = 80; // share of a department's students who have applied
const LOW_APPLYING_BELOW = 40; // share, among its students who qualify for open roles
const ACADEMIC_GAP_AT = 30; // share of a department's students with backlogs or low CGPA

const STUDENTS_PER_INSIGHT = 100;

const TONES = [
  { tone: 'positive', label: 'Strengths', description: 'Departments doing well, compared with the college' },
  { tone: 'negative', label: 'Concerns', description: 'Departments falling behind, compared with the college' },
  {
    tone: 'attention',
    label: 'Needs Attention',
    description: 'College-wide issues the placement cell should act on, and where they are concentrated',
  },
];

const percent = (part, whole) => (whole === 0 ? 0 : Math.round((part / whole) * 100));
const average = (values) =>
  values.length === 0 ? null : Math.round(values.reduce((sum, value) => sum + value, 0) / values.length);
const average1 = (values) =>
  values.length === 0 ? null : Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 10) / 10;
const plural = (count, word, words = `${word}s`) => `${count} ${count === 1 ? word : words}`;
const verb = (count, one, many) => (count === 1 ? one : many);

// ---------------------------------------------------------------------------
// Facts from the database

const loadFacts = async () => {
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);

  const [departments, students, openRoles] = await Promise.all([
    prisma.department.findMany({
      where: { status: 'ACTIVE' },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    }),
    prisma.student.findMany({
      where: { status: 'ACTIVE' },
      select: {
        id: true,
        name: true,
        registrationNumber: true,
        batch: true,
        cgpa: true,
        backlogs: true,
        departmentId: true,
        placementEligible: true,
        department: { select: { id: true, name: true } },
        user: { select: { email: true } },
        resume: { select: { id: true } },
        skills: { select: { skillId: true } },
        _count: { select: { projects: true, internships: true } },
        applications: { select: { status: true, driveRoleId: true } },
      },
    }),
    // Roles students can still apply for.
    prisma.driveRole.findMany({
      where: {
        drive: {
          status: { in: ['UPCOMING', 'ONGOING'] },
          company: { status: 'ACTIVE' },
          OR: [{ registrationEndDate: null }, { registrationEndDate: { gte: today } }],
        },
      },
      select: {
        id: true,
        minimumCgpa: true,
        maximumBacklogs: true,
        graduationYears: true,
        departments: { select: { departmentId: true } },
        skills: { select: { skillId: true } },
      },
    }),
  ]);

  const roles = openRoles.map((role) => ({
    id: role.id,
    criteria: {
      minimumCgpa: role.minimumCgpa === null ? null : Number(role.minimumCgpa),
      maximumBacklogs: role.maximumBacklogs,
      graduationYears: role.graduationYears,
      departmentIds: role.departments.map(({ departmentId }) => departmentId),
      skillIds: role.skills.map(({ skillId }) => skillId),
    },
  }));

  const facts = students.map((student) => {
    const cgpa = student.cgpa === null ? null : Number(student.cgpa);
    const skillIds = new Set(student.skills.map(({ skillId }) => skillId));
    const readiness = buildPlacementReadiness(
      getProfileFlags({
        cgpa,
        hasResume: student.resume !== null,
        skillCount: skillIds.size,
        projectCount: student._count.projects,
        internshipCount: student._count.internships,
      }),
    ).percentage;
    const active = student.applications.filter(({ status }) => status !== 'WITHDRAWN');
    const appliedRoleIds = new Set(active.map(({ driveRoleId }) => driveRoleId));
    const qualifyingRoles = roles.filter((role) =>
      meetsRoleCriteria(
        { cgpa, backlogs: student.backlogs, departmentId: student.departmentId, batch: student.batch, skillIds },
        role.criteria,
      ),
    );
    const placed = active.some(({ status }) => status === 'SELECTED');

    return {
      id: student.id,
      name: student.name,
      email: student.user.email,
      registrationNumber: student.registrationNumber,
      batch: student.batch,
      department: student.department ?? { id: null, name: 'No department' },
      placementEligible: student.placementEligible,
      cgpa,
      backlogs: student.backlogs,
      hasResume: student.resume !== null,
      readiness,
      applications: active.length,
      placed,
      academicGap: (cgpa !== null && cgpa < LOW_CGPA_BELOW) || (student.backlogs ?? 0) > 0,
      openRoles: qualifyingRoles.length,
      openRolesNotApplied: placed ? 0 : qualifyingRoles.filter(({ id }) => !appliedRoleIds.has(id)).length,
    };
  });

  return { departments, students: facts };
};

// ---------------------------------------------------------------------------
// Department and college metrics

const metricsOf = (students) => {
  const n = students.length;
  const count = (test) => students.filter(test).length;
  const placed = count(({ placed: isPlaced }) => isPlaced);
  const applied = count(({ applications }) => applications > 0);
  const withResume = count(({ hasResume }) => hasResume);
  const academicGaps = count(({ academicGap }) => academicGap);

  return {
    students: n,
    avgReadiness: average(students.map(({ readiness }) => readiness)),
    avgCgpa: average1(students.filter(({ cgpa }) => cgpa !== null).map(({ cgpa }) => cgpa)),
    placed,
    placementRate: percent(placed, n),
    applied,
    applicationRate: percent(applied, n),
    withResume,
    resumeRate: percent(withResume, n),
    academicGaps,
    academicGapRate: percent(academicGaps, n),
    lowReadiness: count(({ readiness }) => readiness < LOW_READINESS_BELOW),
    atRisk: count(
      ({ placed: isPlaced, applications, readiness }) =>
        !isPlaced && (applications === 0 || readiness < LOW_READINESS_BELOW),
    ),
    missingResume: count(({ placed: isPlaced, hasResume }) => !isPlaced && !hasResume),
    missedOpportunities: count(({ openRolesNotApplied }) => openRolesNotApplied > 0),
  };
};

// How a department compares with the college, on average readiness.
const departmentStanding = (metrics, college, compare) => {
  if (metrics.students === 0) return { status: 'no-data', statusLabel: 'No students yet' };
  const readiness = metrics.avgReadiness;
  if (readiness >= READY_AT || (compare && readiness >= college.avgReadiness + COMPARE_GAP)) {
    return { status: 'strong', statusLabel: 'Strong' };
  }
  if (readiness < LOW_READINESS_BELOW || (compare && readiness <= college.avgReadiness - COMPARE_GAP)) {
    return { status: 'weak', statusLabel: 'Needs work' };
  }
  return { status: 'steady', statusLabel: 'Steady' };
};

// ---------------------------------------------------------------------------
// Rules

const studentEntry = (student, reason) => ({
  id: student.id,
  name: student.name,
  email: student.email,
  registrationNumber: student.registrationNumber,
  department: student.department,
  batch: student.batch,
  cgpa: student.cgpa,
  backlogs: student.backlogs,
  readiness: student.readiness,
  applications: student.applications,
  placed: student.placed,
  reason,
});

const describeStudent = (student) =>
  [
    student.cgpa === null ? 'No CGPA' : `CGPA ${student.cgpa}`,
    student.backlogs ? plural(student.backlogs, 'backlog') : null,
    `Readiness ${student.readiness}%`,
    student.placed ? 'Has an offer' : plural(student.applications, 'application'),
  ]
    .filter(Boolean)
    .join(' · ');

const withStudents = (list, reasonFor = describeStudent) => ({
  studentCount: list.length,
  students: list.slice(0, STUDENTS_PER_INSIGHT).map((student) => studentEntry(student, reasonFor(student))),
});

// Students per department, most first.
const concentration = (students) => {
  const byDepartment = new Map();
  for (const { department } of students) {
    byDepartment.set(department.name, (byDepartment.get(department.name) ?? 0) + 1);
  }
  return [...byDepartment.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
};

// " Most are in ECE (30) and MECH (22)."
const concentrationText = (ranked) => {
  if (ranked.length === 0) return '';
  if (ranked.length === 1) return ` All are in ${ranked[0].name}.`;
  return ` Most are in ${ranked
    .slice(0, 2)
    .map(({ name, count }) => `${name} (${count})`)
    .join(' and ')}.`;
};

const scopeOf = (department) =>
  department ? { type: 'department', department } : { type: 'college', department: null };

const departmentInsights = (department, members, college, compare) => {
  const insights = [];
  const m = metricsOf(members);
  const name = department.name;
  const scope = scopeOf(department);
  const id = department.id ?? 'none';
  const vsCollege = (collegeValue) => (compare ? `, against ${collegeValue}% across the college` : '');
  const collegeMetrics = {
    collegeReadiness: college.avgReadiness,
    collegePlacementRate: college.placementRate,
    collegeApplicationRate: college.applicationRate,
  };
  const add = (type, tone, score, metrics, fallback, students) =>
    insights.push({ key: `${type}:${id}`, type, tone, scope, score, metrics: { department: name, students: m.students, ...metrics }, fallback, ...students });

  // ----- Strengths
  if (m.placed > 0 && (m.placementRate >= PLACEMENT_LEAD_AT || (compare && m.placementRate >= college.placementRate + COMPARE_GAP))) {
    add(
      'PLACEMENT_LEADER',
      'positive',
      m.placementRate,
      { placed: m.placed, placementRate: m.placementRate, ...collegeMetrics },
      {
        title: `${name} leads placements`,
        description: `${m.placed} of ${plural(m.students, `${name} student`)} (${m.placementRate}%) ${verb(m.placed, 'has', 'have')} an offer${vsCollege(college.placementRate)}.`,
        recommendation: `Ask placed ${name} students to share their interview experience with other departments.`,
        actionLabel: 'Share success',
      },
      withStudents(members.filter(({ placed }) => placed)),
    );
  }

  if (
    m.avgReadiness >= READY_AT ||
    (compare && m.avgReadiness >= college.avgReadiness + COMPARE_GAP && m.avgReadiness >= LOW_READINESS_BELOW)
  ) {
    add(
      'HIGH_READINESS',
      'positive',
      m.avgReadiness,
      { avgReadiness: m.avgReadiness, readyAt: READY_AT, ...collegeMetrics },
      {
        title: `${name} students have strong readiness`,
        description: `${name} averages ${m.avgReadiness}% placement readiness${vsCollege(college.avgReadiness)}.`,
        recommendation: `Keep ${name} students applying and put them forward for upcoming drives.`,
        actionLabel: 'Keep momentum',
      },
      withStudents([...members].sort((a, b) => b.readiness - a.readiness)),
    );
  }

  if (m.applicationRate >= ACTIVE_APPLYING_AT) {
    add(
      'ACTIVE_APPLICANTS',
      'positive',
      m.applicationRate - 10,
      { applied: m.applied, applicationRate: m.applicationRate, ...collegeMetrics },
      {
        title: `${name} students are actively applying`,
        description: `${m.applied} of ${plural(m.students, `${name} student`)} (${m.applicationRate}%) ${verb(m.applied, 'has', 'have')} applied for at least one job${vsCollege(college.applicationRate)}.`,
        recommendation: 'Keep sharing new drives with them as soon as they open.',
        actionLabel: 'Keep it up',
      },
      withStudents(members.filter(({ applications }) => applications > 0)),
    );
  }

  // ----- Concerns
  if (m.avgReadiness < LOW_READINESS_BELOW || (compare && m.avgReadiness <= college.avgReadiness - COMPARE_GAP)) {
    const gap = college.avgReadiness - m.avgReadiness;
    add(
      'LOW_READINESS',
      'negative',
      (compare ? gap : LOW_READINESS_BELOW - m.avgReadiness) + 20,
      { avgReadiness: m.avgReadiness, lowReadiness: m.lowReadiness, gap, ...collegeMetrics },
      {
        title: `${name} readiness is lagging`,
        description: compare
          ? `${name} averages ${m.avgReadiness}% placement readiness, ${gap} points below the college average of ${college.avgReadiness}%.`
          : `${name} averages only ${m.avgReadiness}% placement readiness; ${m.lowReadiness} of ${plural(m.students, 'student')} ${verb(m.lowReadiness, 'is', 'are')} below ${LOW_READINESS_BELOW}%.`,
        recommendation: 'Run targeted aptitude and interview practice, and help students complete their profiles.',
        actionLabel: 'Focus area',
      },
      withStudents([...members].sort((a, b) => a.readiness - b.readiness)),
    );
  }

  if (m.academicGaps > 0 && m.academicGapRate >= ACADEMIC_GAP_AT) {
    add(
      'ACADEMIC_GAPS',
      'negative',
      m.academicGapRate,
      { academicGaps: m.academicGaps, academicGapRate: m.academicGapRate, cgpaBelow: LOW_CGPA_BELOW, collegeAcademicGapRate: college.academicGapRate },
      {
        title: `${name} has academic gaps`,
        description: `${m.academicGaps} of ${plural(m.students, `${name} student`)} (${m.academicGapRate}%) ${verb(m.academicGaps, 'has', 'have')} backlogs or a CGPA below ${LOW_CGPA_BELOW}${vsCollege(college.academicGapRate)}; many companies screen these students out.`,
        recommendation: 'Plan backlog-clearing support and steer these students to drives without strict academic cut-offs.',
        actionLabel: 'Academic support',
      },
      withStudents(members.filter(({ academicGap }) => academicGap)),
    );
  }

  if (compare && college.placed > 0 && m.placementRate <= college.placementRate - PLACEMENT_TRAIL_GAP) {
    add(
      'PLACEMENT_TRAIL',
      'negative',
      college.placementRate - m.placementRate,
      { placed: m.placed, placementRate: m.placementRate, ...collegeMetrics },
      {
        title: `${name} trails in placements`,
        description: `${m.placementRate}% of ${name} students have an offer, against ${college.placementRate}% across the college.`,
        recommendation: 'Review which drives these students applied for and where they were rejected.',
        actionLabel: 'Review results',
      },
      withStudents(members.filter(({ placed }) => !placed)),
    );
  }

  // ----- Needs attention: qualified for open jobs, yet not applying
  const qualified = members.filter(({ placed, openRoles }) => !placed && openRoles > 0);
  const notApplying = qualified.filter(({ applications }) => applications === 0);
  const applyingRate = percent(qualified.length - notApplying.length, qualified.length);
  if (qualified.length > 0 && applyingRate < LOW_APPLYING_BELOW) {
    add(
      'NOT_APPLYING',
      'attention',
      100 - applyingRate,
      { qualified: qualified.length, notApplying: notApplying.length, applyingRate },
      {
        title: `${name} students aren't applying`,
        description: `${notApplying.length} of ${plural(qualified.length, `${name} student`)} who qualify for open jobs ${verb(notApplying.length, 'has', 'have')} not applied for any.`,
        recommendation: `Hold a session with ${name} students about open drives and how to apply.`,
        actionLabel: 'Drive awareness',
      },
      withStudents(notApplying, (student) => `Qualifies for ${plural(student.openRoles, 'open role')} · no applications`),
    );
  }

  return insights;
};

const COLLEGE_WIDE = [
  {
    type: 'AT_RISK_UNPLACED',
    score: 1000,
    select: ({ placed, applications, readiness }) => !placed && (applications === 0 || readiness < LOW_READINESS_BELOW),
    title: (n) => `${plural(n, 'student is', 'students are')} at risk of remaining unplaced`,
    description: (n) =>
      `${verb(n, 'This student has', 'These students have')} no offer and either no applications or less than ${LOW_READINESS_BELOW}% placement readiness.`,
    recommendation: 'Review them department by department and plan mentoring sessions.',
    actionLabel: 'Needs review',
    reason: (student) =>
      [student.applications === 0 ? 'No applications' : null, student.readiness < LOW_READINESS_BELOW ? `Readiness ${student.readiness}%` : null]
        .filter(Boolean)
        .join(' · '),
  },
  {
    type: 'MISSED_OPPORTUNITIES',
    score: 900,
    select: ({ openRolesNotApplied }) => openRolesNotApplied > 0,
    title: (n) => `${plural(n, 'student qualifies', 'students qualify')} for open jobs but ${verb(n, "hasn't", "haven't")} applied`,
    description: () => 'They meet the criteria of jobs still taking applications.',
    recommendation: 'Remind them before the apply-by dates pass.',
    actionLabel: 'Send reminder',
    reason: (student) => `Not yet applied to ${plural(student.openRolesNotApplied, 'open role')}`,
  },
  {
    type: 'MISSING_RESUMES',
    score: 800,
    select: ({ placed, hasResume }) => !placed && !hasResume,
    title: (n) => `${plural(n, 'student has', 'students have')} no resume`,
    description: (n, total) =>
      `${percent(n, total)}% of students still looking for a job ${verb(n, 'has', 'have')} not uploaded a resume, which recruiters ask for.`,
    recommendation: 'Run a resume drive and set a deadline to upload.',
    actionLabel: 'Collect resumes',
    reason: describeStudent,
  },
];

const buildInsights = ({ departments, students: all }) => {
  const students = all.filter(({ placementEligible }) => placementEligible);
  const college = metricsOf(students);

  const membersByDepartment = new Map();
  for (const student of students) {
    const key = student.department.id ?? 'none';
    if (!membersByDepartment.has(key)) membersByDepartment.set(key, []);
    membersByDepartment.get(key).push(student);
  }

  // Every active department, plus "No department" when some students have none.
  const rows = departments.map((department) => ({ department, members: membersByDepartment.get(department.id) ?? [] }));
  if (membersByDepartment.has('none')) {
    rows.push({ department: { id: null, name: 'No department' }, members: membersByDepartment.get('none') });
  }
  const populated = rows.filter(({ members }) => members.length > 0);
  // Comparing with the college average only means something with two or more departments.
  const compare = populated.length >= 2;

  const departmentsOverview = rows.map(({ department, members }) => {
    const metrics = metricsOf(members);
    return {
      department,
      notEligible: all.filter(({ placementEligible, department: dept }) => !placementEligible && dept.id === department.id).length,
      ...metrics,
      ...departmentStanding(metrics, college, compare),
    };
  });

  const insights = populated.flatMap(({ department, members }) => departmentInsights(department, members, college, compare));

  for (const rule of COLLEGE_WIDE) {
    const list = students.filter(rule.select);
    if (list.length === 0) continue;
    const ranked = concentration(list);
    insights.push({
      key: rule.type,
      type: rule.type,
      tone: 'attention',
      scope: scopeOf(null),
      score: rule.score,
      metrics: {
        count: list.length,
        students: students.length,
        share: percent(list.length, students.length),
        topDepartment: ranked[0].name,
        topDepartmentCount: ranked[0].count,
      },
      byDepartment: ranked,
      fallback: {
        title: rule.title(list.length),
        description: `${rule.description(list.length, students.length)}${concentrationText(ranked)}`,
        recommendation: rule.recommendation,
        actionLabel: rule.actionLabel,
      },
      ...withStudents(list, rule.reason),
    });
  }

  insights.sort((a, b) => b.score - a.score);
  return { insights, college, departmentsOverview, analysedStudents: students.length, notEligible: all.length - students.length };
};

// ---------------------------------------------------------------------------
// Recommendations from the model
//
// The facts (title, description, counts, students) always come from the rules above.
// The model adds one practical next step and a button label per insight. It writes no
// numbers: a reply containing a digit is rejected, so it can never state a wrong figure.

const SYSTEM_PROMPT = `You advise the placement cell of a college.
Given one finding about a department or the whole college, suggest ONE practical next step for the placement officers.
Do not repeat or invent numbers; write no digits.
Reply with JSON only: {"recommendation": "<one sentence, at most 20 words>", "actionLabel": "<a 2 or 3 word button label>"}`;

const validRecommendation = (reply) => {
  const recommendation = typeof reply?.recommendation === 'string' ? reply.recommendation.trim() : '';
  const actionLabel = typeof reply?.actionLabel === 'string' ? reply.actionLabel.trim().replace(/[.!]$/, '') : '';
  if (!recommendation || recommendation.length > 180 || /\d/.test(recommendation)) return null;
  if (!actionLabel || actionLabel.length > 30 || actionLabel.split(/\s+/).length > 4 || /\d/.test(actionLabel)) return null;
  return { recommendation, actionLabel };
};

const askModel = async (insight) =>
  chatJson({
    system: SYSTEM_PROMPT,
    user: `Finding (${insight.tone}, ${insight.scope.type === 'college' ? 'whole college' : `${insight.scope.department.name} department`}): ${insight.fallback.title}. ${insight.fallback.description}`,
  });

// Each insight is written again only when its numbers change.
const hashOf = (insight) =>
  createHash('sha1').update(JSON.stringify(['admin-insight', insight.key, insight.tone, insight.metrics])).digest('hex');

// ---------------------------------------------------------------------------
// Response

export const getAiInsights = async (req, res) => {
  try {
    const refresh = req.query.refresh === 'true';
    const built = buildInsights(await loadFacts());

    // The dashboard highlights (the weightiest insight of each tone) are written first.
    const highlightKeys = new Set(
      TONES.map(({ tone }) => built.insights.find((insight) => insight.tone === tone)?.key).filter(Boolean),
    );
    const ordered = [
      ...built.insights.filter(({ key }) => highlightKeys.has(key)),
      ...built.insights.filter(({ key }) => !highlightKeys.has(key)),
    ];
    queueWriting(
      ordered.map((insight, index) => ({
        hash: hashOf(insight),
        label: insight.key,
        // Below a student waiting on their own dashboard; highlights before the rest.
        priority: -index / (ordered.length + 1),
        write: async () => validRecommendation(await askModel(insight)),
      })),
      { refresh },
    );

    const { wordings, ...ai } = writingStatus(built.insights.map(hashOf));
    const insights = built.insights.map(({ fallback, score: _score, ...insight }, index) => {
      const wording = wordings[index];
      return { ...insight, ...fallback, ...(wording ?? {}), source: wording ? 'ai' : 'rules' };
    });

    const highlights = TONES.map(({ tone }) => insights.find((insight) => insight.tone === tone))
      .filter(Boolean)
      .map(({ students: _students, ...insight }) => insight);

    return res.status(200).json({
      generatedAt: new Date().toISOString(),
      // ready: every recommendation is from the model; generating: fetch again in a few
      // seconds; offline: the AI is out of service until retryAt (standard recommendations
      // are shown); failed: some replies were rejected; none: no insights.
      ai: { status: ai.status, model: OLLAMA_MODEL, error: ai.error, retryAt: ai.retryAt, written: ai.written, total: ai.total },
      summary: {
        students: built.analysedStudents,
        notEligible: built.notEligible,
        departments: built.departmentsOverview.filter(({ students }) => students > 0).length,
        collegeReadiness: built.college.avgReadiness,
        collegePlacementRate: built.college.placementRate,
        positive: insights.filter(({ tone }) => tone === 'positive').length,
        negative: insights.filter(({ tone }) => tone === 'negative').length,
        attention: insights.filter(({ tone }) => tone === 'attention').length,
      },
      college: built.college,
      departments: built.departmentsOverview,
      highlights,
      groups: TONES.map((group) => ({ ...group, insights: insights.filter(({ tone }) => tone === group.tone) })),
    });
  } catch (error) {
    console.error('Failed to build AI insights:', error.message);
    return res.status(500).json({ message: 'Failed to build insights' });
  }
};
