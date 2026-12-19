import { createHash } from 'node:crypto';
import prisma from '../db.js';
import { OPEN_DRIVE_STATUSES, handleError, loadStudent, todayUtc } from './jobController.js';
import { queueWriting, writingStatus } from '../utils/aiWriter.js';
import { checkPoint } from '../utils/insightChecks.js';
import { chatJson, OLLAMA_MODEL } from '../utils/ollama.js';
import { blockersOf, buildInsights, daysBetween, pickFocusJob, summariseReviews } from '../utils/studentInsightRules.js';

// "Lumina's AI Insights" on the student dashboard.
//
// 1. Every fact comes from the database, and utils/studentInsightRules.js turns the facts
//    into points: strengths, negatives, risks, things to improve, things to do and what
//    companies expect. Each point has a standard sentence.
// 2. The local AI model rewrites those points as personal advice, in four short requests
//    (one long one can pass the timeout on a laptop CPU). Only the points and a few facts
//    are sent, never the student's name or contact details. Every sentence is checked
//    against its own point; one that states another number, skill or job, or that changes
//    the meaning, is dropped and that point keeps its standard sentence.
// 3. While the model is writing, or out of service, the standard sentences are shown, so
//    the card is always complete and correct.

const STUDENT_PRIORITY = 1; // ahead of the admin insights in the AI queue
const ACTIVE_STATUSES = ['APPLIED', 'SHORTLISTED', 'INTERVIEW'];

// ---------------------------------------------------------------------------
// Facts from the database

const loadFacts = async (studentId, user) => {
  const student = await loadStudent(studentId, user); // checks access, like the Jobs APIs
  const today = todayUtc();
  const skillSelect = { select: { skill: { select: { id: true, skill: true } } } };
  const toSkills = (rows) => rows.map(({ skill }) => ({ id: skill.id, name: skill.skill }));

  const [profile, roles] = await Promise.all([
    prisma.student.findUnique({
      where: { id: studentId },
      select: {
        resume: { select: { id: true } },
        skills: skillSelect,
        projects: { orderBy: { createdAt: 'desc' }, select: { title: true, technologies: skillSelect } },
        internships: { orderBy: { startDate: 'desc' }, select: { title: true, companyName: true } },
      },
    }),
    // Open jobs, and jobs the student applied to whose registration has closed since.
    prisma.driveRole.findMany({
      where: {
        drive: { status: { in: OPEN_DRIVE_STATUSES }, company: { status: 'ACTIVE' } },
        OR: [
          { drive: { OR: [{ registrationEndDate: null }, { registrationEndDate: { gte: today } }] } },
          { applications: { some: { studentId, status: { in: ACTIVE_STATUSES } } } },
        ],
      },
      select: {
        id: true,
        jobRole: true,
        minimumCgpa: true,
        maximumBacklogs: true,
        graduationYears: true,
        numberOfOpenings: true,
        selectionProcesses: true,
        departments: { select: { departmentId: true } },
        skills: skillSelect,
        drive: {
          select: { driveDate: true, registrationEndDate: true, company: { select: { id: true, name: true } } },
        },
      },
    }),
  ]);

  const jobs = roles.map((row) => {
    const role = {
      id: row.id,
      jobRole: row.jobRole,
      company: row.drive.company.name,
      companyId: row.drive.company.id,
      minimumCgpa: row.minimumCgpa === null ? null : Number(row.minimumCgpa),
      maximumBacklogs: row.maximumBacklogs,
      graduationYears: row.graduationYears,
      departmentIds: row.departments.map(({ departmentId }) => departmentId),
      skills: toSkills(row.skills),
      rounds: row.selectionProcesses,
      openings: row.numberOfOpenings,
    };
    const status = student.applicationsByRoleId.get(row.id)?.status ?? null;
    const daysLeft = row.drive.registrationEndDate ? daysBetween(today, row.drive.registrationEndDate) : null;
    return {
      ...role,
      open: daysLeft === null || daysLeft >= 0,
      daysLeft,
      driveDays: daysBetween(today, row.drive.driveDate),
      blockers: blockersOf(role, student),
      applied: status !== null && status !== 'WITHDRAWN',
      applicationStatus: status,
    };
  });

  const statuses = [...student.applicationsByRoleId.values()].map(({ status }) => status);
  const count = (...wanted) => statuses.filter((status) => wanted.includes(status)).length;

  return {
    student,
    skills: toSkills(profile.skills),
    hasResume: profile.resume !== null,
    projects: profile.projects.map(({ title, technologies }) => ({ title, skills: toSkills(technologies) })),
    internships: profile.internships.map(({ title, companyName }) => ({ title, company: companyName })),
    jobs,
    applications: { active: count(...ACTIVE_STATUSES), offers: count('SELECTED'), rejected: count('REJECTED') },
    focus: await loadFocus(pickFocusJob(jobs), studentId),
  };
};

// What other students' results say about the job the advice is about. Totals and averages
// only; buildInsights shows them from three students up.
const loadFocus = async (job, studentId) => {
  if (!job) return null;
  const [applicants, selected, reviews] = await Promise.all([
    prisma.jobApplication.count({ where: { driveRoleId: job.id, status: { not: 'WITHDRAWN' } } }),
    prisma.jobApplication.findMany({
      where: {
        status: 'SELECTED',
        studentId: { not: studentId },
        driveRole: { drive: { companyId: job.companyId } },
        student: { cgpa: { not: null } },
      },
      distinct: ['studentId'],
      select: { student: { select: { cgpa: true } } },
    }),
    prisma.companyReview.findMany({
      where: { companyId: job.companyId, toughestRound: { not: null } },
      select: { toughestRound: true },
    }),
  ]);
  const cgpas = selected.map(({ student }) => Number(student.cgpa));
  return {
    applicants,
    openings: job.openings,
    selected: cgpas.length,
    averageCgpa: cgpas.length ? Math.round((cgpas.reduce((sum, cgpa) => sum + cgpa, 0) / cgpas.length) * 10) / 10 : null,
    toughest: summariseReviews(reviews.map(({ toughestRound }) => toughestRound)),
  };
};

// ---------------------------------------------------------------------------
// Advice from the model

const SHARED_RULES = `Speak to the student as "you", in plain and simple English. Each text is ONE sentence of 8 to 28 words.
Keep every skill, job, company and project name exactly as written. Use only the numbers in that point. Never add a skill, company, number or fact that is not in that point.
A "backlog" is a college subject the student has failed and not cleared yet. The skills a job looks for are not all required.
Reply with JSON only, in this shape, with every key once:
{"points": [{"key": string, "text": string}]}`;

const FACTS_PROMPT = `You are Lumina, a friendly and honest placement mentor for a college student.
You get a list of points about the student, each with a key. Rewrite each point so it is clear, personal and useful, and keep its exact meaning: something good stays good, a problem stays a problem.
${SHARED_RULES}

Example point: - strengths.cgpa: Your CGPA of 8.2 clears the cut-off of all 5 active jobs for your department and batch.
Example reply: {"points": [{"key": "strengths.cgpa", "text": "With a CGPA of 8.2, you already clear the cut-off of all 5 active jobs for your department and batch."}]}`;

const ADVICE_PROMPT = `You are Lumina, a friendly and practical placement mentor for a college student.
You get a list of actions for the student, each with a key. Rewrite each action as concrete advice: keep the action and say HOW to start it or what to focus on, so the student can begin today.
Do not mention cover letters. Do not promise results.
${SHARED_RULES}

Example action: - todo.mock: Do one mock interview and note the questions you struggled with.
Example reply: {"points": [{"key": "todo.mock", "text": "Ask a friend to run a mock interview with you, then write down the questions that made you pause and practise those answers."}]}`;

// One request to the model for some of the points. Returns { key: text } with the sentences
// that passed, or null when none did.
const writePoints = async ({ system, points, context, keepMeaning, knownNames }) => {
  const reply = await chatJson({ system, user: promptFor(points, context), temperature: 0.3, maxTokens: 120 + points.length * 90 });
  const items = Array.isArray(reply?.points) ? reply.points : [];
  const written = {};
  for (const point of points) {
    const text = checkPoint(items.find((item) => item?.key === point.key)?.text, point, { keepMeaning, knownNames });
    if (text) written[point.key] = text;
  }
  return Object.keys(written).length > 0 ? written : null;
};

const promptFor = (points, context) => [...context, ...points.map(({ key, text }) => `- ${key}: ${text}`)].join('\n');

// ---------------------------------------------------------------------------
// Response

export const getStudentAiInsights = async (req, res) => {
  try {
    const { studentId, refresh } = req.validatedQuery;
    const [facts, catalog] = await Promise.all([
      loadFacts(studentId, req.user),
      prisma.skill.findMany({ select: { skill: true } }),
    ]);
    const { nextBestAction: nextStep, sections, ...insights } = buildInsights(facts);
    const { fallback, ...nextBestAction } = nextStep;
    const knownNames = [
      ...new Set([...catalog.map(({ skill }) => skill), ...facts.jobs.flatMap(({ jobRole, company }) => [jobRole, company])]),
    ];

    const pointsOf = (...names) =>
      names.flatMap((name) => sections[name].filter(({ fixed }) => !fixed).map((point) => ({ ...point, key: `${name}.${point.key}` })));
    const nextStepPoint = { key: 'nextStep', text: `${nextStep.action} (${nextStep.outcome.replace(/\.$/, '')}). ${fallback}`, names: [] };
    const context = [`The student's skills: ${facts.skills.map(({ name }) => name).join(', ') || 'none added'}.`];

    const requests = [
      { system: FACTS_PROMPT, keepMeaning: true, context: ['Points:'], points: pointsOf('strengths', 'negatives') },
      { system: FACTS_PROMPT, keepMeaning: true, context: ['Points:'], points: pointsOf('risks', 'expectations') },
      { system: ADVICE_PROMPT, keepMeaning: false, context: [...context, 'Actions:'], points: [nextStepPoint, ...pointsOf('improvements')] },
      { system: ADVICE_PROMPT, keepMeaning: false, context: [...context, 'Actions:'], points: pointsOf('todo') },
    ]
      .filter(({ points }) => points.length > 0)
      .map((request) => ({
        hash: createHash('sha1').update(JSON.stringify(['student-insight', studentId, request.system, promptFor(request.points, request.context)])).digest('hex'),
        label: `student ${studentId}`,
        priority: STUDENT_PRIORITY,
        write: () => writePoints({ ...request, knownNames }),
      }));

    queueWriting(requests, { refresh: refresh === 'true' });
    const { wordings, ...ai } = writingStatus(requests.map(({ hash }) => hash));
    const written = Object.assign({}, ...wordings.filter(Boolean));
    const withWording = (name, { key, text }) => {
      const reworded = written[`${name}.${key}`];
      return { key, text: reworded ?? text, source: reworded ? 'ai' : 'rules' };
    };

    return res.status(200).json({
      generatedAt: new Date().toISOString(),
      // ready: the model has answered; generating: fetch again in a few seconds; offline:
      // the model is out of service until retryAt; failed: a reply was rejected. A point the
      // model has not written (source "rules") has its standard sentence.
      ai: { status: ai.status, model: OLLAMA_MODEL, error: ai.error, retryAt: ai.retryAt },
      ...insights,
      nextBestAction: { ...nextBestAction, detail: written.nextStep ?? fallback, source: written.nextStep ? 'ai' : 'rules' },
      sections: Object.fromEntries(Object.entries(sections).map(([name, points]) => [name, points.map((point) => withWording(name, point))])),
    });
  } catch (error) {
    return handleError(res, error, 'build student AI insights');
  }
};
