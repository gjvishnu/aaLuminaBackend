import { createHash } from 'node:crypto';
import prisma from '../db.js';
import { hasInventedDigits, queueWriting, writingStatus } from '../utils/aiWriter.js';
import { formatDate } from '../utils/formatDate.js';
import { chatJson, OLLAMA_MODEL } from '../utils/ollama.js';
import { failedRoleCriteria } from '../utils/roleEligibility.js';

// Lumina Insights on the admin Dashboard: a college-wide analysis in five sections.
//
//   1. Placement Readiness Score   academics, technical skills, projects, interview performance
//   2. Skill Gap Analysis          skills open jobs ask for that students lack, or don't prove
//   3. Job Compatibility Analysis  which companies and roles fit the students, and what blocks them
//   4. Career Growth               skills, projects and internships that would open more jobs
//   5. Next Best Actions           what the placement cell should do next, most important first
//
// 1. Every number, title, description and student list is worked out here from the
//    database, so the facts are always exact. Nothing is assumed: a measure with no data
//    (for example interview performance before any application is decided) says so and is
//    left out, and a finding with nothing to report is not shown.
// 2. The local Ollama model adds a recommendation and an action label per insight. Only the
//    finding is sent to it, never student names, and a reply containing a digit is rejected.
// 3. The model is slow on a laptop CPU, so the API answers at once with standard
//    recommendations and asks the model in the background, one insight at a time with the
//    first insight of each section first. Answers are cached per insight until its numbers
//    change; the response's ai.status tells the screen when to fetch again.
//
// Students analysed: ACTIVE students the placement cell has not marked "not placement
// eligible". "Job requirements" are the drive roles still open for applications: drive
// Upcoming or Ongoing, company active, apply-by date not passed.

// ---- Thresholds
const READY_AT = 80; // readiness score (%) at or above this is "ready"
const LOW_SCORE_BELOW = 50; // readiness score (%) below this needs support
const CLOSING_SOON_DAYS = 7; // an apply-by date this close makes a reminder urgent
const TOP = 3; // how many skills, companies or roles a finding names
const STUDENTS_PER_INSIGHT = 100;

const SECTIONS = [
  {
    key: 'readiness',
    label: 'Placement Readiness Score',
    description: 'Overall readiness from academics, technical skills, projects and interview performance',
    guidance: 'suggest ONE practical step that would raise the placement readiness of these students, aimed at the weakest area the finding names',
  },
  {
    key: 'skillGap',
    label: 'Skill Gap Analysis',
    description: 'Skills the open jobs ask for that students are missing, or have not shown in a project',
    guidance: 'suggest ONE practical way to close this skill gap, such as a workshop, a course or a certification, by name',
  },
  {
    key: 'compatibility',
    label: 'Job Compatibility Analysis',
    description: 'Which companies and roles suit the students, based on their profiles, skills and eligibility',
    guidance: 'suggest ONE practical step to match more students with suitable companies and roles',
  },
  {
    key: 'growth',
    label: 'Career Growth Recommendations',
    description: 'Skills, certifications, projects and learning paths that would make students more employable',
    guidance: 'suggest ONE career growth step the placement cell should offer these students: a skill course, a certification, a project idea or a learning path, by name. Write it for the placement officers, not to the students',
  },
  {
    key: 'actions',
    label: 'Next Best Actions',
    description: 'What the placement cell should do next, most important first',
    guidance: 'phrase ONE concrete action the placement cell should take now',
  },
];

const PILLARS = [
  { key: 'academics', label: 'Academics' },
  { key: 'technicalSkills', label: 'Technical skills' },
  { key: 'projects', label: 'Projects' },
  { key: 'interview', label: 'Interview performance' },
];

const CRITERIA_LABELS = {
  cgpa: 'the CGPA cut-off',
  backlogs: 'the backlog limit',
  department: 'the department',
  batch: 'the graduation year',
  skills: 'the required skills',
};

const DECIDED = new Set(['SHORTLISTED', 'INTERVIEW', 'SELECTED', 'REJECTED']);
const MOVED_FORWARD = new Set(['SHORTLISTED', 'INTERVIEW', 'SELECTED']);

const percent = (part, whole) => (whole === 0 ? 0 : Math.round((part / whole) * 100));
const average = (values) =>
  values.length === 0 ? null : Math.round(values.reduce((sum, value) => sum + value, 0) / values.length);
const average1 = (values) =>
  values.length === 0 ? null : Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 10) / 10;
const plural = (count, word, words = `${word}s`) => `${count} ${count === 1 ? word : words}`;
const verb = (count, one, many) => (count === 1 ? one : many);
const listOf = (items) =>
  items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
const DAY_MS = 24 * 60 * 60 * 1000;

// Counts per key, most first (ties by name).
const ranked = (map, nameOf = (key) => key) =>
  [...map.entries()]
    .map(([key, count]) => ({ key, name: nameOf(key), count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

// ---------------------------------------------------------------------------
// Facts from the database

const loadFacts = async () => {
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);

  const [students, openRoles, skills] = await Promise.all([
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
        projects: { select: { technologies: { select: { skillId: true } } } },
        _count: { select: { internships: true } },
        applications: { select: { status: true, driveRoleId: true } },
      },
    }),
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
        jobRole: true,
        minimumCgpa: true,
        maximumBacklogs: true,
        graduationYears: true,
        departments: { select: { departmentId: true } },
        skills: { select: { skillId: true } },
        drive: { select: { registrationEndDate: true, company: { select: { id: true, name: true } } } },
      },
    }),
    prisma.skill.findMany({ select: { id: true, skill: true } }),
  ]);

  const skillName = new Map(skills.map(({ id, skill }) => [id, skill]));
  const roles = openRoles.map((role) => ({
    id: role.id,
    name: `${role.jobRole} at ${role.drive.company.name}`,
    jobRole: role.jobRole,
    company: role.drive.company,
    applyBy: role.drive.registrationEndDate,
    criteria: {
      minimumCgpa: role.minimumCgpa === null ? null : Number(role.minimumCgpa),
      maximumBacklogs: role.maximumBacklogs,
      graduationYears: role.graduationYears,
      departmentIds: role.departments.map(({ departmentId }) => departmentId),
      skillIds: role.skills.map(({ skillId }) => skillId),
    },
  }));
  const rolesWithSkills = roles.filter(({ criteria }) => criteria.skillIds.length > 0);
  const demandedSkillIds = new Set(rolesWithSkills.flatMap(({ criteria }) => criteria.skillIds));

  const facts = students.map((student) => {
    const cgpa = student.cgpa === null ? null : Number(student.cgpa);
    const skillIds = new Set(student.skills.map(({ skillId }) => skillId));
    const projectSkillIds = new Set(student.projects.flatMap(({ technologies }) => technologies.map(({ skillId }) => skillId)));
    const applications = student.applications.filter(({ status }) => status !== 'WITHDRAWN');
    const appliedRoleIds = new Set(applications.map(({ driveRoleId }) => driveRoleId));
    const decided = applications.filter(({ status }) => DECIDED.has(status));
    const movedForward = decided.filter(({ status }) => MOVED_FORWARD.has(status));
    const profile = { cgpa, backlogs: student.backlogs, departmentId: student.departmentId, batch: student.batch, skillIds };

    // Every open role, with what the student is missing for it.
    const roleChecks = roles.map((role) => ({ role, failed: failedRoleCriteria(profile, role.criteria) }));
    const eligibleRoles = roleChecks.filter(({ failed }) => failed.length === 0).map(({ role }) => role);

    // The four readiness pillars, 0-100; null when there is nothing to measure.
    const pillars = {
      // CGPA on its 10-point scale.
      academics: cgpa === null ? 0 : Math.round(cgpa * 10),
      // The best share of one open role's required skills the student has.
      technicalSkills:
        rolesWithSkills.length === 0
          ? null
          : Math.max(
              ...rolesWithSkills.map(({ criteria }) =>
                percent(criteria.skillIds.filter((id) => skillIds.has(id)).length, criteria.skillIds.length),
              ),
            ),
      projects: student.projects.length > 0 ? 100 : 0,
      // Decided applications (shortlisted, interview, selected or rejected) that moved forward.
      interview: decided.length === 0 ? null : percent(movedForward.length, decided.length),
    };
    const measured = PILLARS.filter(({ key }) => pillars[key] !== null);
    const score = average(measured.map(({ key }) => pillars[key]));
    const weakest = measured.reduce((low, pillar) => (low === null || pillars[pillar.key] < pillars[low.key] ? pillar : low), null);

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
      skillIds,
      projectSkillIds,
      projectCount: student.projects.length,
      internshipCount: student._count.internships,
      applications: applications.length,
      decided: decided.length,
      movedForward: movedForward.length,
      placed: applications.some(({ status }) => status === 'SELECTED'),
      pillars,
      score,
      weakest,
      roleChecks,
      eligibleRoles,
      notAppliedRoles: eligibleRoles.filter(({ id }) => !appliedRoleIds.has(id)),
    };
  });

  return { students: facts, roles, rolesWithSkills, demandedSkillIds, skillName, today };
};

// ---------------------------------------------------------------------------
// Helpers for insights

const studentEntry = (student, reason) => ({
  id: student.id,
  name: student.name,
  email: student.email,
  registrationNumber: student.registrationNumber,
  department: student.department,
  batch: student.batch,
  cgpa: student.cgpa,
  backlogs: student.backlogs,
  readiness: student.score,
  applications: student.applications,
  placed: student.placed,
  reason,
});

const pillarText = (student) =>
  PILLARS.map(({ key, label }) => `${label.split(' ')[0]} ${student.pillars[key] === null ? '—' : `${student.pillars[key]}%`}`).join(' · ');

const withStudents = (list, reasonFor) => ({
  studentCount: list.length,
  students: list.slice(0, STUDENTS_PER_INSIGHT).map((student) => studentEntry(student, reasonFor(student))),
});

// Students per department, most first.
const byDepartment = (students) => {
  const counts = new Map();
  for (const { department } of students) counts.set(department.name, (counts.get(department.name) ?? 0) + 1);
  return ranked(counts).map(({ name, count }) => ({ name, count }));
};

// " Most are in ECE (30) and MECH (22)."
const concentrationText = (departments) => {
  if (departments.length === 0) return '';
  if (departments.length === 1) return ` All are in ${departments[0].name}.`;
  return ` Most are in ${departments.slice(0, 2).map(({ name, count }) => `${name} (${count})`).join(' and ')}.`;
};

const scope = { type: 'college', department: null };

const insight = (section, key, tone, fields) => ({
  section,
  key: `${section}:${key}`,
  type: key.split(':')[0],
  tone,
  scope,
  ...fields,
});

// ---------------------------------------------------------------------------
// 1. Placement Readiness Score

const readinessInsights = ({ students }) => {
  const n = students.length;
  const pillarAverage = (key) => average(students.map(({ pillars }) => pillars[key]).filter((value) => value !== null));
  const score = average(students.map((student) => student.score));
  const values = Object.fromEntries(PILLARS.map(({ key }) => [key, pillarAverage(key)]));
  const avgCgpa = average1(students.filter(({ cgpa }) => cgpa !== null).map(({ cgpa }) => cgpa));
  const withProjects = students.filter(({ projectCount }) => projectCount > 0).length;
  const decided = students.reduce((sum, student) => sum + student.decided, 0);
  const movedForward = students.reduce((sum, student) => sum + student.movedForward, 0);
  const ready = students.filter((student) => student.score >= READY_AT);
  const support = students.filter((student) => student.score < LOW_SCORE_BELOW);
  const developing = n - ready.length - support.length;

  const parts = [
    `Academics ${values.academics}%${avgCgpa === null ? ' (no CGPA recorded)' : ` (average CGPA ${avgCgpa})`}`,
    values.technicalSkills === null
      ? 'technical skills not scored, as no open role lists required skills'
      : `technical skills ${values.technicalSkills}% (best match with an open role's required skills)`,
    `projects ${values.projects}% (${withProjects} of ${n} students have one)`,
    values.interview === null
      ? 'interview performance not counted yet, as no application has been shortlisted or rejected'
      : `interview performance ${values.interview}% (${movedForward} of ${plural(decided, 'decided application')} moved forward)`,
  ];

  // The lowest measured pillar.
  const weakest = PILLARS.filter(({ key }) => values[key] !== null).reduce((low, pillar) => (low === null || values[pillar.key] < values[low.key] ? pillar : low), null);

  const insights = [
    insight('readiness', 'READINESS_SCORE', score >= READY_AT ? 'positive' : score < LOW_SCORE_BELOW ? 'negative' : 'attention', {
      score: 100,
      title: `College placement readiness is ${score}%`,
      description: `${listOf(parts)}. The weakest area is ${weakest.label.toLowerCase()} (${values[weakest.key]}%). ${ready.length} ${verb(ready.length, 'student is', 'students are')} ready (${READY_AT}% or more), ${developing} developing and ${support.length} below ${LOW_SCORE_BELOW}%.`,
      metrics: { score, weakest: weakest.label, ...Object.fromEntries(PILLARS.map(({ key }) => [key, values[key] ?? 'not measured'])), ready: ready.length, developing, needSupport: support.length, students: n },
      pillars: PILLARS.map(({ key, label }) => ({ key, label, value: values[key] })),
      recommendation: 'Run mock interviews and profile reviews for the students below the college average.',
      actionLabel: 'Raise readiness',
      ...withStudents([...students].sort((a, b) => a.score - b.score), pillarText),
    }),
  ];

  if (support.length > 0) {
    const weakest = ranked(
      support.reduce((map, { weakest: pillar }) => map.set(pillar.label, (map.get(pillar.label) ?? 0) + 1), new Map()),
    )[0];
    const departments = byDepartment(support);
    insights.push(
      insight('readiness', 'NEEDS_SUPPORT', 'negative', {
        score: 90,
        title: `${plural(support.length, 'student needs', 'students need')} placement support`,
        description: `${verb(support.length, 'This student scores', 'These students score')} below ${LOW_SCORE_BELOW}% on placement readiness. The weakest area for most of them is ${weakest.name.toLowerCase()} (${weakest.count} of ${support.length}).${concentrationText(departments)}`,
        metrics: { count: support.length, students: n, weakest: weakest.name, weakestCount: weakest.count },
        byDepartment: departments,
        recommendation: 'Plan small-group mentoring that starts with each student\'s weakest area.',
        actionLabel: 'Mentor students',
        ...withStudents([...support].sort((a, b) => a.score - b.score), (student) => `Score ${student.score}% · weakest: ${student.weakest.label.toLowerCase()} (${student.pillars[student.weakest.key]}%)`),
      }),
    );
  }

  return insights;
};

// ---------------------------------------------------------------------------
// 2. Skill Gap Analysis

const skillGapInsights = ({ students, rolesWithSkills, roles, demandedSkillIds, skillName }) => {
  if (rolesWithSkills.length === 0) return [];
  const n = students.length;
  const insights = [];

  // Demand: open roles per skill. Supply: students per skill.
  const gaps = [...demandedSkillIds]
    .map((skillId) => {
      const demandRoles = rolesWithSkills.filter(({ criteria }) => criteria.skillIds.includes(skillId));
      const holders = students.filter(({ skillIds }) => skillIds.has(skillId)).length;
      const demandShare = percent(demandRoles.length, roles.length);
      const supplyShare = percent(holders, n);
      return { skillId, name: skillName.get(skillId) ?? 'Unknown skill', demandRoles, holders, demandShare, supplyShare, gap: demandShare - supplyShare };
    })
    .filter(({ gap }) => gap > 0)
    .sort((a, b) => b.gap - a.gap || b.demandRoles.length - a.demandRoles.length || a.name.localeCompare(b.name));

  gaps.slice(0, TOP).forEach((gap, index) => {
    const companies = [...new Set(gap.demandRoles.map(({ company }) => company.name))];
    const lacking = students.filter(({ skillIds }) => !skillIds.has(gap.skillId));
    insights.push(
      insight('skillGap', `SKILL_GAP:${gap.skillId}`, gap.holders === 0 ? 'negative' : 'attention', {
        score: 100 - index,
        title: `${gap.name}: asked for by ${gap.demandShare}% of open roles, known by ${gap.supplyShare}% of students`,
        description: `${plural(gap.demandRoles.length, 'open role')} at ${listOf(companies.slice(0, TOP))}${companies.length > TOP ? ` and ${plural(companies.length - TOP, 'other company', 'other companies')}` : ''} ${verb(gap.demandRoles.length, 'asks', 'ask')} for ${gap.name}, but ${gap.holders === 0 ? 'no student lists it' : `only ${gap.holders} of ${n} students ${verb(gap.holders, 'lists', 'list')} it`}.`,
        metrics: { skill: gap.name, roles: gap.demandRoles.length, openRoles: roles.length, demandShare: gap.demandShare, holders: gap.holders, students: n, supplyShare: gap.supplyShare },
        recommendation: `Run a hands-on ${gap.name} workshop for students who don't list it yet.`,
        actionLabel: `Teach ${gap.name}`.slice(0, 30),
        ...withStudents([...lacking].sort((a, b) => b.score - a.score), (student) => `Missing ${gap.name} · readiness ${student.score}%`),
      }),
    );
  });

  // Weak skills: in-demand skills a student lists but uses in none of their projects.
  const unproven = students
    .map((student) => ({
      student,
      skills: [...student.skillIds].filter((id) => demandedSkillIds.has(id) && !student.projectSkillIds.has(id)),
      listed: [...student.skillIds].filter((id) => demandedSkillIds.has(id)).length,
    }))
    .filter(({ skills }) => skills.length > 0);
  if (unproven.length > 0) {
    const entries = unproven.reduce((sum, { skills }) => sum + skills.length, 0);
    const listed = students.reduce((sum, student) => sum + [...student.skillIds].filter((id) => demandedSkillIds.has(id)).length, 0);
    const common = ranked(
      unproven.reduce((map, { skills }) => {
        for (const id of skills) map.set(id, (map.get(id) ?? 0) + 1);
        return map;
      }, new Map()),
      (id) => skillName.get(id) ?? 'Unknown skill',
    ).slice(0, TOP);
    const reasons = new Map(unproven.map(({ student, skills }) => [student.id, skills.map((id) => skillName.get(id)).join(', ')]));
    insights.push(
      insight('skillGap', 'UNPROVEN_SKILLS', 'attention', {
        score: 50,
        title: `${plural(unproven.length, 'student lists', 'students list')} in-demand skills no project shows`,
        description: `${entries} of the ${listed} in-demand skills students list ${verb(entries, "isn't", "aren't")} used in any of their projects, so recruiters can't see proof. ${common[0].count > 1 ? `Most often: ${listOf(common.map(({ name, count }) => `${name} (${count})`))}` : `They include ${listOf(common.map(({ name }) => name))}`}.`,
        metrics: { students: unproven.length, entries, listed },
        recommendation: 'Ask these students to add a project that uses each skill they list.',
        actionLabel: 'Prove skills',
        ...withStudents(unproven.map(({ student }) => student), (student) => `Not in a project: ${reasons.get(student.id)}`),
      }),
    );
  }

  return insights;
};

// ---------------------------------------------------------------------------
// 3. Job Compatibility Analysis

// The criterion that blocks the most role checks, over the given students and roles.
const mainBlocker = (checks) =>
  ranked(
    checks.reduce((map, { failed }) => {
      for (const key of failed) map.set(key, (map.get(key) ?? 0) + 1);
      return map;
    }, new Map()),
  )[0] ?? null;

const compatibilityInsights = ({ students, roles }) => {
  if (roles.length === 0) return [];
  const n = students.length;
  const insights = [];

  // Companies by how many students qualify for at least one of their roles.
  const companies = new Map();
  for (const student of students) {
    for (const role of student.eligibleRoles) {
      if (!companies.has(role.company.id)) companies.set(role.company.id, { name: role.company.name, students: new Set(), roles: new Set() });
      companies.get(role.company.id).students.add(student.id);
      companies.get(role.company.id).roles.add(role.jobRole);
    }
  }
  const bestCompanies = [...companies.values()]
    .map((company) => ({ ...company, count: company.students.size }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

  const matched = students.filter(({ eligibleRoles }) => eligibleRoles.length > 0);
  if (matched.length > 0) {
    const avgRoles = average1(students.map(({ eligibleRoles }) => eligibleRoles.length));
    const share = percent(matched.length, n);
    const top = bestCompanies.slice(0, TOP);
    // Every company tied for the most students.
    const leaders = bestCompanies.filter(({ count }) => count === top[0].count);
    insights.push(
      insight('compatibility', 'BEST_FIT', share >= LOW_SCORE_BELOW ? 'positive' : 'attention', {
        score: 100,
        title:
          leaders.length === 1
            ? `${leaders[0].name} fits the most students`
            : leaders.length <= TOP
              ? `${listOf(leaders.map(({ name }) => name))} fit the most students`
              : `${leaders.length} companies tie for the most eligible students`,
        description: `${matched.length} of ${n} students (${share}%) qualify for at least one of the ${plural(roles.length, 'open role')}; on average a student qualifies for ${avgRoles}. Best-fit companies: ${listOf(top.map(({ name, count, roles: names }) => `${name} (${plural(count, 'student')}, ${listOf([...names].slice(0, 2))})`))}.`,
        metrics: { matched: matched.length, students: n, share, openRoles: roles.length, avgRoles, topCompany: top[0].name, topCompanyStudents: top[0].count },
        recommendation: 'Invite the matching students to these companies\' pre-placement talks.',
        actionLabel: 'Shortlist students',
        ...withStudents(
          [...matched].sort((a, b) => b.eligibleRoles.length - a.eligibleRoles.length),
          (student) => `Qualifies for ${plural(student.eligibleRoles.length, 'role')}: ${student.eligibleRoles.slice(0, 2).map(({ name }) => name).join('; ')}${student.eligibleRoles.length > 2 ? '…' : ''}`,
        ),
      }),
    );
  }

  // Open roles no student qualifies for, and what blocks them.
  const unfilled = roles
    .map((role) => ({ role, checks: students.map((student) => ({ student, failed: student.roleChecks.find((check) => check.role.id === role.id).failed })) }))
    .filter(({ checks }) => checks.every(({ failed }) => failed.length > 0));
  if (unfilled.length > 0) {
    const described = unfilled.slice(0, TOP).map(({ role, checks }) => {
      const blocker = mainBlocker(checks);
      return `${role.name}, mostly ${CRITERIA_LABELS[blocker.key]} (${blocker.count} of ${n} students miss it)`;
    });
    // Near misses: students one criterion away from one of these roles.
    const nearMiss = new Map();
    for (const { role, checks } of unfilled) {
      for (const { student, failed } of checks) {
        if (failed.length === 1 && !nearMiss.has(student.id)) nearMiss.set(student.id, { student, text: `${role.name}: only ${CRITERIA_LABELS[failed[0]]} missing` });
      }
    }
    insights.push(
      insight('compatibility', 'UNFILLED_ROLES', 'negative', {
        score: 90,
        title: `${plural(unfilled.length, 'open role has', 'open roles have')} no eligible student`,
        description: `${listOf(described)}.${unfilled.length > TOP ? ` ${plural(unfilled.length - TOP, 'more role')} also ${verb(unfilled.length - TOP, 'has', 'have')} no eligible student.` : ''}${nearMiss.size > 0 ? ` ${plural(nearMiss.size, 'student is', 'students are')} one criterion away from one of them.` : ''}`,
        metrics: { roles: unfilled.length, openRoles: roles.length, nearMiss: nearMiss.size },
        recommendation: 'Ask these companies whether they can relax the criterion that blocks most students.',
        actionLabel: 'Talk to recruiters',
        ...withStudents([...nearMiss.values()].map(({ student }) => student), (student) => nearMiss.get(student.id).text),
      }),
    );
  }

  // Students who qualify for no open role.
  const unmatched = students.filter(({ eligibleRoles, placed }) => !placed && eligibleRoles.length === 0);
  if (unmatched.length > 0) {
    const blocker = mainBlocker(unmatched.flatMap(({ roleChecks }) => roleChecks));
    const departments = byDepartment(unmatched);
    insights.push(
      insight('compatibility', 'NO_MATCH', 'attention', {
        score: 80,
        title: `${plural(unmatched.length, 'student qualifies', 'students qualify')} for no open role`,
        description: `Across the ${plural(roles.length, 'open role')}, what most often keeps them out is ${CRITERIA_LABELS[blocker.key]}.${concentrationText(departments)}`,
        metrics: { count: unmatched.length, students: n, openRoles: roles.length, blocker: blocker.key },
        byDepartment: departments,
        recommendation: 'Review these profiles and point each student to the roles they are closest to.',
        actionLabel: 'Review profiles',
        ...withStudents(unmatched, (student) => `Mostly blocked by ${CRITERIA_LABELS[mainBlocker(student.roleChecks).key]}`),
      }),
    );
  }

  return insights;
};

// ---------------------------------------------------------------------------
// 4. Career Growth Recommendations

const growthInsights = ({ students, rolesWithSkills, demandedSkillIds, skillName }) => {
  const n = students.length;
  const insights = [];

  // Skills that would make a student eligible: they meet every other criterion of a role
  // and lack all of its skills, and this skill is one of them.
  const unlocks = new Map(); // skillId -> Map(studentId -> Set(role names))
  for (const student of students) {
    if (student.placed) continue;
    for (const { role, failed } of student.roleChecks) {
      if (failed.length !== 1 || failed[0] !== 'skills') continue;
      for (const skillId of role.criteria.skillIds) {
        if (!unlocks.has(skillId)) unlocks.set(skillId, new Map());
        const perStudent = unlocks.get(skillId);
        if (!perStudent.has(student.id)) perStudent.set(student.id, new Set());
        perStudent.get(student.id).add(role.name);
      }
    }
  }
  const studentById = new Map(students.map((student) => [student.id, student]));
  // Skills that open exactly the same roles to the same students are one finding: a role
  // needs only one of its skills, so any of them will do.
  const groups = new Map();
  for (const [skillId, perStudent] of unlocks) {
    const signature = JSON.stringify([...perStudent.entries()].map(([id, names]) => [id, [...names].sort()]).sort());
    if (!groups.has(signature)) groups.set(signature, { skillIds: [], perStudent });
    groups.get(signature).skillIds.push(skillId);
  }
  [...groups.values()]
    .map(({ skillIds, perStudent }) => {
      const names = skillIds.map((id) => skillName.get(id) ?? 'Unknown skill').sort();
      return {
        key: [...skillIds].sort().join('+'),
        names,
        name: names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}`,
        perStudent,
        roles: new Set([...perStudent.values()].flatMap((roleNames) => [...roleNames])),
      };
    })
    .sort((a, b) => b.perStudent.size - a.perStudent.size || b.roles.size - a.roles.size || a.name.localeCompare(b.name))
    .slice(0, TOP)
    .forEach((unlock, index) => {
      const roleNames = [...unlock.roles];
      const any = unlock.names.length > 1;
      insights.push(
        insight('growth', `LEARN_SKILL:${unlock.key}`, 'positive', {
          score: 100 - index,
          title: `Learning ${any ? 'any of ' : ''}${unlock.name} would open ${unlock.roles.size > 1 ? 'up to ' : ''}${plural(unlock.roles.size, 'more role')} to ${plural(unlock.perStudent.size, 'student')}`,
          description: `${unlock.roles.size === 1 ? `${verb(unlock.perStudent.size, 'This student meets', 'These students meet')} every other requirement of ${roleNames[0]}, which asks` : `${verb(unlock.perStudent.size, 'This student meets', 'Each of these students meets')} every other requirement of at least one of ${listOf(roleNames.slice(0, TOP))}${roleNames.length > TOP ? ` and ${plural(roleNames.length - TOP, 'other role')}` : ''}, which ask`} for ${any ? `at least one of ${listOf(unlock.names)}` : unlock.name}.`,
          metrics: { skill: unlock.name, students: unlock.perStudent.size, roles: unlock.roles.size },
          recommendation: `Offer a short ${unlock.names[0]} course with a certificate to these students.`,
          actionLabel: `Learn ${unlock.names[0]}`.slice(0, 30),
          ...withStudents(
            [...unlock.perStudent.keys()].map((id) => studentById.get(id)),
            (student) => `Opens: ${[...unlock.perStudent.get(student.id)].slice(0, 2).join('; ')}${unlock.perStudent.get(student.id).size > 2 ? '…' : ''}`,
          ),
        }),
      );
    });

  // The skills open roles ask for most, for project ideas.
  const topDemanded = ranked(
    rolesWithSkills.reduce((map, { criteria }) => {
      for (const id of criteria.skillIds) map.set(id, (map.get(id) ?? 0) + 1);
      return map;
    }, new Map()),
    (id) => skillName.get(id) ?? 'Unknown skill',
  ).slice(0, TOP);

  const noProject = students.filter(({ projectCount, placed }) => !placed && projectCount === 0);
  if (noProject.length > 0) {
    insights.push(
      insight('growth', 'NO_PROJECT', 'attention', {
        score: 60,
        title: `${plural(noProject.length, 'student has', 'students have')} no project yet`,
        description: `${noProject.length} of ${n} students have not added a project${topDemanded.length > 0 ? `. A project using the skills open roles ask for most (${listOf(topDemanded.map(({ name }) => name))}) would raise both their project and technical skill scores` : ''}.`,
        metrics: { count: noProject.length, students: n, topSkills: topDemanded.map(({ name }) => name).join(', ') },
        recommendation: 'Set up a guided mini-project built around the most requested skills.',
        actionLabel: 'Start a project',
        ...withStudents(noProject, (student) => `No project · readiness ${student.score}%`),
      }),
    );
  }

  const noInternship = students.filter(({ internshipCount, placed }) => !placed && internshipCount === 0);
  if (noInternship.length > 0) {
    insights.push(
      insight('growth', 'NO_INTERNSHIP', 'attention', {
        score: 50,
        title: `${plural(noInternship.length, 'student has', 'students have')} no internship experience`,
        description: `${noInternship.length} of ${n} students have not added an internship, which recruiters look for alongside projects.`,
        metrics: { count: noInternship.length, students: n },
        recommendation: 'Share internship openings and help these students apply before placements.',
        actionLabel: 'Find internships',
        ...withStudents(noInternship, (student) => `No internship · ${plural(student.projectCount, 'project')}`),
      }),
    );
  }

  // In-demand skills nobody has yet: a learning path only a course can start.
  const nobody = [...demandedSkillIds].filter((id) => !students.some(({ skillIds }) => skillIds.has(id)));
  if (nobody.length > 0 && insights.length === 0) {
    const names = nobody.map((id) => skillName.get(id) ?? 'Unknown skill').sort();
    insights.push(
      insight('growth', 'NEW_SKILLS', 'attention', {
        score: 40,
        title: `No student has ${listOf(names.slice(0, TOP))} yet`,
        description: `Open roles ask for ${plural(nobody.length, 'skill')} that no student lists: ${listOf(names)}.`,
        metrics: { skills: nobody.length },
        recommendation: 'Start a learning path that covers these skills.',
        actionLabel: 'Plan a course',
        studentCount: 0,
        students: [],
      }),
    );
  }

  return insights;
};

// ---------------------------------------------------------------------------
// 5. Next Best Actions

const actionInsights = ({ students, roles, rolesWithSkills, today }, growth) => {
  const n = students.length;
  const unplaced = students.filter(({ placed }) => !placed);
  const actions = [];

  // Apply reminders: qualifies for open roles they haven't applied to.
  const notApplied = unplaced.filter(({ notAppliedRoles }) => notAppliedRoles.length > 0);
  if (notApplied.length > 0) {
    const openings = notApplied.reduce((sum, { notAppliedRoles }) => sum + notAppliedRoles.length, 0);
    const deadlines = notApplied.flatMap(({ notAppliedRoles }) => notAppliedRoles).filter(({ applyBy }) => applyBy);
    const soonest = deadlines.sort((a, b) => a.applyBy - b.applyBy)[0];
    const daysLeft = soonest ? Math.round((soonest.applyBy - today) / DAY_MS) : null;
    const urgent = daysLeft !== null && daysLeft <= CLOSING_SOON_DAYS;
    const earliestOf = (student) => student.notAppliedRoles.filter(({ applyBy }) => applyBy).sort((a, b) => a.applyBy - b.applyBy)[0];
    actions.push({
      urgent,
      count: notApplied.length,
      insight: insight('actions', 'APPLY_REMINDER', urgent ? 'negative' : 'attention', {
        title: `Remind ${plural(notApplied.length, 'student')} to apply for jobs they qualify for`,
        description: `Between them, ${plural(openings, 'application', 'applications')} they are eligible to make ${verb(openings, "hasn't", "haven't")} been made yet, across ${plural(new Set(notApplied.flatMap(({ notAppliedRoles }) => notAppliedRoles.map(({ id }) => id))).size, 'open role')}.${soonest ? ` The first to close is ${soonest.name}, on ${formatDate(soonest.applyBy)} (${plural(daysLeft, 'day')} left).` : ''}`,
        metrics: { students: notApplied.length, openings, closesOn: soonest ? formatDate(soonest.applyBy) : 'no date', daysLeft: daysLeft ?? 'no date' },
        recommendation: 'Send each student a reminder listing the roles they qualify for.',
        actionLabel: 'Send reminders',
        ...withStudents(notApplied, (student) => {
          const first = earliestOf(student);
          return `Not applied: ${plural(student.notAppliedRoles.length, 'role')}${first ? ` · first closes ${formatDate(first.applyBy)}` : ''}`;
        }),
      }),
    });
  }

  const noResume = unplaced.filter(({ hasResume }) => !hasResume);
  if (noResume.length > 0) {
    actions.push({
      urgent: false,
      count: noResume.length,
      insight: insight('actions', 'COLLECT_RESUMES', 'attention', {
        title: `Collect resumes from ${plural(noResume.length, 'student')}`,
        description: `${percent(noResume.length, unplaced.length)}% of the students still looking for a job (${noResume.length} of ${unplaced.length}) haven't uploaded a resume, which recruiters ask for.`,
        metrics: { count: noResume.length, unplaced: unplaced.length },
        recommendation: 'Hold a resume clinic and set a deadline to upload.',
        actionLabel: 'Collect resumes',
        ...withStudents(noResume, (student) => `No resume · readiness ${student.score}%`),
      }),
    });
  }

  const noSkills = unplaced.filter(({ skillIds }) => skillIds.size === 0);
  if (noSkills.length > 0 && rolesWithSkills.length > 0) {
    actions.push({
      urgent: false,
      count: noSkills.length,
      insight: insight('actions', 'ADD_SKILLS', 'attention', {
        title: `Get ${plural(noSkills.length, 'student')} to add their skills`,
        description: `Without skills on their profile they can't qualify for the ${plural(rolesWithSkills.length, 'open role')} (of ${roles.length}) that ${verb(rolesWithSkills.length, 'lists', 'list')} required skills.`,
        metrics: { count: noSkills.length, rolesWithSkills: rolesWithSkills.length, openRoles: roles.length },
        recommendation: 'Ask these students to complete the skills section of their profile.',
        actionLabel: 'Complete profiles',
        ...withStudents(noSkills, () => 'No skills on profile'),
      }),
    });
  }

  // The top skill from Career Growth, as a workshop to run.
  const topSkill = growth.find(({ type }) => type === 'LEARN_SKILL');
  if (topSkill) {
    actions.push({
      urgent: false,
      count: topSkill.studentCount,
      insight: insight('actions', 'RUN_WORKSHOP', 'positive', {
        title: `Run a workshop on ${topSkill.metrics.skill} for ${plural(topSkill.studentCount, 'student')}`,
        description: `It would make them eligible for ${plural(topSkill.metrics.roles, 'more open role')}: they meet every other requirement already.`,
        metrics: { skill: topSkill.metrics.skill, students: topSkill.studentCount, roles: topSkill.metrics.roles },
        recommendation: `Schedule a workshop on ${topSkill.metrics.skill} before the next apply-by date.`,
        actionLabel: 'Plan workshop',
        studentCount: topSkill.studentCount,
        students: topSkill.students,
      }),
    });
  }

  const backlogged = unplaced.filter(({ backlogs }) => (backlogs ?? 0) > 0);
  if (backlogged.length > 0) {
    const blocked = new Set(backlogged.flatMap(({ roleChecks }) => roleChecks.filter(({ failed }) => failed.includes('backlogs')).map(({ role }) => role.id)));
    actions.push({
      urgent: false,
      count: backlogged.length,
      insight: insight('actions', 'CLEAR_BACKLOGS', 'attention', {
        title: `Support ${plural(backlogged.length, 'student')} in clearing backlogs`,
        description: `${blocked.size > 0 ? `Their backlogs exceed the limit set by ${plural(blocked.size, 'open role')}.` : 'No open role is blocked by their backlogs yet, but many companies screen for them.'}`,
        metrics: { count: backlogged.length, rolesBlocked: blocked.size },
        recommendation: 'Arrange remedial classes and track backlog clearance each semester.',
        actionLabel: 'Academic support',
        ...withStudents(backlogged, (student) => `${plural(student.backlogs, 'backlog')} · CGPA ${student.cgpa ?? '—'}`),
      }),
    });
  }

  // Interview preparation, only when there are interview results to learn from.
  const rejected = unplaced.filter(({ decided, movedForward }) => decided > 0 && movedForward < decided);
  if (rejected.length > 0) {
    actions.push({
      urgent: false,
      count: rejected.length,
      insight: insight('actions', 'INTERVIEW_PREP', 'attention', {
        title: `Prepare ${plural(rejected.length, 'student')} who ${verb(rejected.length, 'was', 'were')} rejected for interviews`,
        description: `${verb(rejected.length, 'This student has', 'These students have')} at least one rejected application and no offer yet.`,
        metrics: { count: rejected.length },
        recommendation: 'Run mock interviews focused on the rounds where they were rejected.',
        actionLabel: 'Mock interviews',
        ...withStudents(rejected, (student) => `${student.decided - student.movedForward} of ${plural(student.decided, 'decision')} rejected`),
      }),
    });
  }

  // Most important first: an apply-by date closing soon, then by students affected.
  actions.sort((a, b) => Number(b.urgent) - Number(a.urgent) || b.count - a.count);
  return actions.map(({ insight: action }, index) => ({ ...action, priority: index + 1, score: 100 - index, metrics: { ...action.metrics, priority: index + 1 } }));
};

const buildInsights = (facts) => {
  const students = facts.students.filter(({ placementEligible }) => placementEligible);
  const scoped = { ...facts, students };
  if (students.length === 0) return { sections: SECTIONS.map((section) => ({ ...section, insights: [] })), analysed: 0, notEligible: facts.students.length, readiness: null, names: [] };

  const growth = growthInsights(scoped);
  const bySection = {
    readiness: readinessInsights(scoped),
    skillGap: skillGapInsights(scoped),
    compatibility: compatibilityInsights(scoped),
    growth,
    actions: actionInsights(scoped, growth),
  };
  return {
    sections: SECTIONS.map((section) => ({ ...section, insights: bySection[section.key].sort((a, b) => b.score - a.score) })),
    analysed: students.length,
    notEligible: facts.students.length - students.length,
    readiness: average(students.map(({ score }) => score)),
    openRoles: facts.roles.length,
    names: [...facts.skillName.values(), ...facts.roles.flatMap(({ jobRole, company }) => [jobRole, company.name])],
  };
};

// ---------------------------------------------------------------------------
// Recommendations from the model
//
// The facts (title, description, counts, students) always come from the rules above.
// The model adds one practical next step and a button label per insight. It writes no
// numbers: a reply containing a digit is rejected, so it can never state a wrong figure.

const systemPrompt = (section) => `You advise the placement cell of a college.
Given one finding from the college's placement data, ${section.guidance}.
Do not repeat or invent numbers; write no digits.
Reply with JSON only: {"recommendation": "<one sentence, at most 22 words>", "actionLabel": "<a 2 or 3 word button label>"}`;

// names: skill, company and role names, which may contain digits (for example "ES6").
const validRecommendation = (reply, names) => {
  const recommendation = typeof reply?.recommendation === 'string' ? reply.recommendation.trim() : '';
  const actionLabel = typeof reply?.actionLabel === 'string' ? reply.actionLabel.trim().replace(/[.!]$/, '') : '';
  if (!recommendation || recommendation.length > 200 || hasInventedDigits(recommendation, names)) return null;
  if (!actionLabel || actionLabel.length > 30 || actionLabel.split(/\s+/).length > 4 || hasInventedDigits(actionLabel, names)) return null;
  return { recommendation, actionLabel };
};

const askModel = (section, finding) =>
  chatJson({
    system: systemPrompt(section),
    user: `Section: ${section.label}. Finding: ${finding.title}. ${finding.description}`,
  });

// Each insight is written again only when its numbers change.
const hashOf = (finding) =>
  createHash('sha1').update(JSON.stringify(['admin-insight-v3', finding.key, finding.tone, finding.metrics])).digest('hex');

// ---------------------------------------------------------------------------
// Response

export const getAiInsights = async (req, res) => {
  try {
    const refresh = req.query.refresh === 'true';
    const built = buildInsights(await loadFacts());
    const sectionOf = new Map(SECTIONS.map((section) => [section.key, section]));
    const all = built.sections.flatMap(({ insights }) => insights);

    // The first insight of each section (the dashboard card) is written first.
    const firsts = built.sections.map(({ insights }) => insights[0]).filter(Boolean);
    const firstKeys = new Set(firsts.map(({ key }) => key));
    const ordered = [...firsts, ...all.filter(({ key }) => !firstKeys.has(key))];
    queueWriting(
      ordered.map((finding, index) => ({
        hash: hashOf(finding),
        label: finding.key,
        // Below a student waiting on their own dashboard; highlights before the rest.
        priority: -index / (ordered.length + 1),
        write: async () => validRecommendation(await askModel(sectionOf.get(finding.section), finding), built.names),
      })),
      { refresh },
    );

    const { wordings, ...ai } = writingStatus(all.map(hashOf));
    const wordingByKey = new Map(all.map(({ key }, index) => [key, wordings[index]]));
    const present = ({ score: _score, ...finding }) => {
      const wording = wordingByKey.get(finding.key);
      return { ...finding, ...(wording ?? {}), source: wording ? 'ai' : 'rules' };
    };
    const groups = built.sections.map(({ key, label, description, insights }) => ({ key, label, description, insights: insights.map(present) }));

    return res.status(200).json({
      generatedAt: new Date().toISOString(),
      // ready: every recommendation is from the model; generating: fetch again in a few
      // seconds; offline: the AI is out of service until retryAt (standard recommendations
      // are shown); failed: some replies were rejected; none: no insights.
      ai: { status: ai.status, model: OLLAMA_MODEL, error: ai.error, retryAt: ai.retryAt, written: ai.written, total: ai.total },
      summary: {
        students: built.analysed,
        notEligible: built.notEligible,
        readinessScore: built.readiness,
        openRoles: built.openRoles ?? 0,
        insights: all.length,
      },
      highlights: groups.map(({ insights }) => insights[0]).filter(Boolean).map(({ students: _students, ...finding }) => finding),
      groups,
    });
  } catch (error) {
    console.error('Failed to build AI insights:', error.message);
    return res.status(500).json({ message: 'Failed to build insights' });
  }
};
