import { createHash } from 'node:crypto';
import prisma from '../db.js';
import { detailRoleSelect, eligibleRoleWhere, handleError, loadStudent, toJob } from './jobController.js';
import { buildTips } from './jobMatchController.js';
import { queueWriting, writingStatus } from '../utils/aiWriter.js';
import { ROUND_NAMES, ROUND_PREP } from '../utils/selectionRounds.js';
import { chatJson, OLLAMA_MODEL } from '../utils/ollama.js';

// GET /api/jobs/:roleId/insights: "Lumina's AI Placement Insights" on the student Job Details
// screen. The student's current strengths, weaknesses and things to improve for one job,
// and the "Tips Before Applying" (the same tips as GET /api/jobs/:roleId/match, reworded).
//
// 1. Every fact is read from the database: the student's CGPA, backlogs, department, degree,
//    skills, projects (with their technologies), internships and resume, and the role's
//    skills, criteria, selection rounds and job description. Same access and eligibility
//    rules as GET /api/jobs/:roleId.
// 2. Standard strengths, weaknesses and improvements are worked out from those facts.
// 3. The local AI model (Qwen, through Ollama) rewrites them, and then the tips, as personal
//    advice (two requests, one after the other). A tip keeps its key and its link; only its wording changes. Only the
//    facts below are sent (no name or contact details). A reply is rejected when a list is
//    empty or too long, an item is too short or too long, or it states a number that is not
//    in the facts. Rejected tips alone fall back to their standard wording. Until the model
//    has answered, or while it is out of service, the standard wording is returned.

const JOB_INSIGHT_PRIORITY = 2; // the student is looking at this job now: ahead of dashboards
const STRONG_CGPA_AT = 7.5;
const MAX_ITEMS = 3;
const JD_CHARS = 700;
const DAY_MS = 24 * 60 * 60 * 1000;

const plural = (count, word, words = `${word}s`) => `${count} ${count === 1 ? word : words}`;
const listText = (items) =>
  items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
// 7 -> "7.0", 7.5 -> "7.5", 8.72 -> "8.72" (same as the Your Match card)
const cgpaText = (value) => (Number.isInteger(Number(value) * 10) ? Number(value).toFixed(1) : Number(value).toFixed(2));
const normalize = (value) => value.toLowerCase().replace(/[^a-z0-9]/g, '');

// ---------------------------------------------------------------------------
// Facts from the database

const loadFacts = async (roleId, studentId, user) => {
  const student = await loadStudent(studentId, user); // checks access, like the Jobs APIs

  const role = await prisma.driveRole.findFirst({
    where: { id: roleId, ...eligibleRoleWhere(student) },
    select: detailRoleSelect,
  });
  const job = role && toJob(role, student, { detail: true });
  if (!job) return null;

  const profile = await prisma.student.findUnique({
    where: { id: student.id },
    select: {
      department: { select: { name: true } },
      degree: { select: { degreeName: true } },
      resume: { select: { id: true } },
      projects: {
        orderBy: { createdAt: 'desc' },
        select: { title: true, projectType: true, technologies: { select: { skill: { select: { id: true, skill: true } } } } },
      },
      internships: {
        orderBy: { startDate: 'desc' },
        select: { title: true, companyName: true, startDate: true, endDate: true },
      },
    },
  });

  const roleSkillIds = new Set(job.skills.map(({ id }) => id));
  const projects = profile.projects.map((project) => {
    const technologies = project.technologies.map(({ skill }) => skill);
    return {
      title: project.title,
      type: project.projectType,
      technologies: technologies.map(({ skill }) => skill),
      roleSkills: technologies.filter(({ id }) => roleSkillIds.has(id)).map(({ skill }) => skill),
    };
  });
  const internships = profile.internships.map((internship) => ({
    title: internship.title,
    company: internship.companyName,
    months: Math.max(
      1,
      Math.round(((internship.endDate ?? new Date()).getTime() - internship.startDate.getTime()) / (30 * DAY_MS)),
    ),
  }));

  const degrees = job.eligibility.degrees;
  const degree = profile.degree?.degreeName ?? null;
  // Same tips (and links) as the Tips Before Applying card on GET /api/jobs/:roleId/match.
  const tips = buildTips(job, role, {
    resume: profile.resume,
    _count: { projects: profile.projects.length, internships: profile.internships.length },
  });

  return {
    student: {
      cgpa: student.cgpa,
      backlogs: student.backlogs,
      batch: student.batch,
      department: profile.department?.name ?? null,
      degree,
      hasResume: profile.resume !== null,
    },
    job: {
      id: job.id,
      jobRole: job.jobRole,
      company: job.company.name,
      jobType: job.jobType,
      minimumCgpa: job.eligibility.minimumCgpa,
      maximumBacklogs: job.eligibility.maximumBacklogs,
      degrees,
      degreeMatches: degrees.length === 0 || (degree !== null && degrees.some((name) => normalize(name) === normalize(degree))),
      rounds: [...new Set(job.selectionProcesses)].filter((round) => ROUND_NAMES[round]),
      description: (job.jobDescription ?? '').replace(/\s+/g, ' ').trim().slice(0, JD_CHARS),
      daysLeft: job.daysLeft,
      applied: job.application !== null && job.application.status !== 'WITHDRAWN',
    },
    match: job.match,
    matchedSkills: job.skills.filter(({ matched }) => matched).map(({ skill }) => skill),
    missingSkills: job.skills.filter(({ matched }) => !matched).map(({ skill }) => skill),
    projects,
    internships,
    tips,
  };
};

// ---------------------------------------------------------------------------
// Standard wording, from the facts alone

const buildStandard = (facts) => {
  const { student, job, match, matchedSkills, missingSkills, projects, internships } = facts;
  const relevantProjects = projects.filter(({ roleSkills }) => roleSkills.length > 0);

  const strengths = [
    matchedSkills.length > 0 &&
      `You already have ${listText(matchedSkills)}, ${match.matchedSkills} of the ${plural(match.totalSkills, 'skill')} this role asks for.`,
    student.cgpa !== null && job.minimumCgpa !== null && student.cgpa >= job.minimumCgpa &&
      `Your CGPA of ${cgpaText(student.cgpa)} clears the ${cgpaText(job.minimumCgpa)} cut-off for this role.`,
    student.cgpa !== null && job.minimumCgpa === null && student.cgpa >= STRONG_CGPA_AT &&
      `Your CGPA of ${cgpaText(student.cgpa)} is a strong academic record.`,
    relevantProjects.length > 0 &&
      `Your project ${relevantProjects[0].title} uses ${listText(relevantProjects[0].roleSkills)}, which this role needs.`,
    relevantProjects.length === 0 && projects.length > 0 &&
      `You have ${plural(projects.length, 'project')} to talk about in interviews.`,
    internships.length > 0 && `Your internship as ${internships[0].title} at ${internships[0].company} gives you real work experience.`,
    student.backlogs === 0 && 'You have no backlogs, so no backlog limit can hold you back.',
    student.hasResume && 'Your resume is uploaded and ready to share with the recruiter.',
  ].filter(Boolean).slice(0, MAX_ITEMS);

  const weaknesses = [
    missingSkills.length > 0 && `${listText(missingSkills)} ${missingSkills.length === 1 ? 'is' : 'are'} not on your profile yet, and this role asks for ${missingSkills.length === 1 ? 'it' : 'them'}.`,
    !job.degreeMatches && student.degree !== null && `This role is for ${listText(job.degrees)}; your degree is ${student.degree}.`,
    !job.degreeMatches && student.degree === null && `Your degree is not on your profile; this role is for ${listText(job.degrees)}.`,
    projects.length === 0 && 'You have no projects on your profile to show your skills.',
    projects.length > 0 && relevantProjects.length === 0 && match.totalSkills > 0 && 'None of your projects list the skills this role asks for.',
    internships.length === 0 && 'You have no internship experience on your profile yet.',
    !student.hasResume && 'Your resume is not uploaded, so the recruiter will not see it when you apply.',
    (student.backlogs ?? 0) > 0 && `You have ${plural(student.backlogs, 'active backlog')}.`,
  ].filter(Boolean).slice(0, MAX_ITEMS);

  const [firstMissing] = missingSkills;
  const firstRound = job.rounds[0];
  const improvements = [
    firstMissing && `Learn the basics of ${firstMissing}, build a small project with it, and add both to your profile.`,
    !student.hasResume && 'Upload a one-page resume that lists your projects and skills before you apply.',
    projects.length > 0 && relevantProjects.length === 0 && match.matchedSkills > 0 &&
      `Add ${listText(matchedSkills.slice(0, 2))} to the technologies of a project you built with ${matchedSkills.length === 1 ? 'it' : 'them'}.`,
    projects.length === 0 && 'Build one project that uses a skill from this role and add it to your profile.',
    firstRound && ROUND_PREP[firstRound],
    !job.applied && job.daysLeft !== null && job.daysLeft <= 7 &&
      (job.daysLeft === 0 ? 'Registration closes today, so apply now.' : `Apply within ${plural(job.daysLeft, 'day')}, before registration closes.`),
  ].filter(Boolean).slice(0, MAX_ITEMS);

  const summary = missingSkills.length === 0
    ? `You meet every skill ${job.company} asks for in this role; focus on preparing for the selection rounds.`
    : `You match ${match.matchedSkills} of ${plural(match.totalSkills, 'skill')} for ${job.jobRole} at ${job.company}; closing the skill gap is the fastest way to raise your match.`;

  return { summary, strengths, weaknesses, improvements };
};

// ---------------------------------------------------------------------------
// Advice from the model

// Two requests, written one after the other: the insights, then the tips. One request for
// both is too long for a small model on a laptop CPU (it can pass the Ollama timeout).

const SYSTEM_PROMPT = `You are Lumina, a friendly and honest placement mentor for a college student.
You get facts about the student and one job they are looking at. Assess how well they fit this job and speak to the student as "you".

Reply with JSON only, in this shape:
{"summary": string, "strengths": string[], "weaknesses": string[], "improvements": string[]}

summary: one sentence (12 to 30 words) on where they stand for this job and the biggest thing to work on.
strengths: 1 to 3 items. What already helps them for this job, based on the facts (skills they have, CGPA against the cut-off, projects, internships, resume).
weaknesses: 1 to 3 items. What holds them back for this job, most important first: missing skills, then no projects, no internship or no resume when the facts say so, then degree or backlogs. Be honest but kind.
improvements: 2 to 3 items. Concrete actions they can start this week, most important first. Tie them to this job's skills and selection rounds.
Each item is one sentence of 6 to 30 words.

Only mention skills, projects, companies and rounds named in the facts. If the facts say the student has no projects or internships, never refer to "your project" or "your internship". Do not invent numbers: only use numbers that appear in the facts. Do not mention cover letters.

Example reply:
{"summary": "You have a solid academic base for this role, but adding the missing core skill is the fastest way to raise your match.", "strengths": ["Your CGPA comfortably clears this role's cut-off.", "Your project already uses SQL, which this role asks for."], "weaknesses": ["Communication is not on your profile, and this role lists it as a core skill."], "improvements": ["Join a speaking club or record mock answers to build communication, then add it to your skills.", "Rehearse explaining your strongest project for the technical interview."]}`;

const TIPS_SYSTEM_PROMPT = `You are Lumina, a friendly placement mentor for a college student about to apply for a job.
You get a few facts and a list of tips, each with a key. Rewrite every tip so it speaks to this student and this job, as "you".

Reply with JSON only, in this shape:
{"tips": [{"key": string, "text": string}]}

Keep each tip's key exactly, keep its meaning and any numbers or dates it has, and do not add or drop tips. Each text is one sentence of 6 to 28 words. Do not write link text such as "Add skills"; the app adds the link. Only mention skills, companies and rounds named in the facts, and no numbers that are not in them.

Example reply:
{"tips": [{"key": "missingSkills", "text": "Pick up Communication and add it to your profile so you reach a full match before you apply."}, {"key": "round:HR_INTERVIEW", "text": "Prepare a short story about your strengths and goals for the HR interview."}]}`;

const promptFor = (facts) => {
  const { student, job, match, matchedSkills, missingSkills, projects, internships } = facts;
  const lines = [
    `Job: ${job.jobRole} at ${job.company} (${job.jobType.toLowerCase().replace(/_/g, ' ')}).`,
    `Match: ${match.percentage}% (${match.matchedSkills} of ${match.totalSkills} skills).`,
    `Skills the student has that the job asks for: ${matchedSkills.length ? matchedSkills.join(', ') : 'none'}.`,
    `Skills the job asks for that the student lacks: ${missingSkills.length ? missingSkills.join(', ') : 'none'}.`,
    `CGPA: ${student.cgpa === null ? 'not added' : cgpaText(student.cgpa)}; job cut-off: ${job.minimumCgpa === null ? 'none' : cgpaText(job.minimumCgpa)}.`,
    `Backlogs: ${student.backlogs === null ? 'not added' : student.backlogs}; job limit: ${job.maximumBacklogs === null ? 'none' : job.maximumBacklogs}.`,
    `Department: ${student.department ?? 'not added'}. Degree: ${student.degree ?? 'not added'}${job.degrees.length ? `; job is for ${job.degrees.join(', ')}` : ''}.`,
    projects.length
      ? `Projects: ${projects.slice(0, 4).map((project) => `${project.title} (${project.type}; ${project.technologies.join(', ') || 'no technologies listed'})`).join('; ')}.`
      : 'Projects: none.',
    internships.length
      ? `Internships: ${internships.slice(0, 3).map((internship) => `${internship.title} at ${internship.company}, ${plural(internship.months, 'month')}`).join('; ')}.`
      : 'Internships: none.',
    `Resume uploaded: ${student.hasResume ? 'yes' : 'no'}.`,
    `Selection rounds: ${job.rounds.length ? job.rounds.map((round) => ROUND_NAMES[round]).join(', ') : 'not listed'}.`,
    job.applied ? 'The student has already applied.' : job.daysLeft === null ? 'Not applied yet.' : `Not applied yet; registration closes in ${plural(job.daysLeft, 'day')}.`,
  ];
  if (job.description) lines.push(`Job description: ${job.description}`);
  return lines.join('\n');
};

// Short facts for the tips: enough to make them personal, so the reply stays quick.
const tipsPromptFor = (facts) => {
  const { student, job, matchedSkills, missingSkills, projects, internships } = facts;
  return [
    `Job: ${job.jobRole} at ${job.company}.`,
    `Skills the student has that the job asks for: ${matchedSkills.length ? matchedSkills.join(', ') : 'none'}. Skills they lack: ${missingSkills.length ? missingSkills.join(', ') : 'none'}.`,
    `Projects: ${projects.length ? projects.slice(0, 3).map(({ title }) => title).join(', ') : 'none'}. Internships: ${internships.length ? plural(internships.length, 'internship') : 'none'}. Resume uploaded: ${student.hasResume ? 'yes' : 'no'}.`,
    `Selection rounds: ${job.rounds.length ? job.rounds.map((round) => ROUND_NAMES[round]).join(', ') : 'not listed'}.`,
    'Tips (rewrite each, keep the key):',
    ...facts.tips.map((tip) => `- ${tip.key}: ${tip.text}`),
  ].join('\n');
};

const wordsIn = (text) => text.split(/\s+/).filter(Boolean).length;
const numbersIn = (text) => new Set((text.match(/\d+(?:\.\d+)?/g) ?? []).map((number) => String(Number(number))));

// Every number the reply states must appear in the facts sent to the model. Names with
// digits (skills like "ES6", companies) are removed first so they do not count.
const numbersFromFacts = (text, factNumbers, allowedNames) => {
  let rest = text;
  for (const name of allowedNames) {
    if (name && /\d/.test(name)) rest = rest.split(name).join(' ');
  }
  return (rest.match(/\d+(?:\.\d+)?/g) ?? []).every((number) => factNumbers.has(String(Number(number))));
};

const checkList = (value, min, max, factNumbers, allowedNames) => {
  if (!Array.isArray(value) || value.length > max) return null;
  // The model sometimes packs two points into one item: show each sentence as its own point.
  const items = value
    .flatMap((item) => (typeof item === 'string' ? item.split(/(?<=[.!?])\s+(?=[A-Z])/) : []))
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, max);
  if (items.length < min) return null;
  const valid = items.every(
    (item) => item.length <= 220 && wordsIn(item) >= 5 && wordsIn(item) <= 34 && numbersFromFacts(item, factNumbers, allowedNames),
  );
  return valid ? items : null;
};

const checkInsights = (reply, prompt, allowedNames, hasWeaknesses) => {
  const factNumbers = numbersIn(prompt);
  const summary = typeof reply?.summary === 'string' ? reply.summary.trim() : '';
  if (!summary || summary.length > 260 || wordsIn(summary) < 8 || wordsIn(summary) > 40) return null;
  if (!numbersFromFacts(summary, factNumbers, allowedNames)) return null;

  const strengths = checkList(reply.strengths, 1, MAX_ITEMS, factNumbers, allowedNames);
  // A student with nothing holding them back may get no weaknesses.
  const weaknesses = checkList(reply.weaknesses, hasWeaknesses ? 1 : 0, MAX_ITEMS, factNumbers, allowedNames);
  const improvements = checkList(reply.improvements, 1, MAX_ITEMS, factNumbers, allowedNames);
  if (!strengths || !weaknesses || !improvements) return null;
  return { summary, strengths, weaknesses, improvements };
};

// The reworded tips, by key, or null to keep the standard wording: every given tip must come
// back once, under its own key, with a sensible sentence.
const checkTips = (reply, prompt, standardTips, allowedNames) => {
  const value = reply?.tips;
  if (!Array.isArray(value) || value.length !== standardTips.length) return null;
  const factNumbers = numbersIn(prompt);
  const byKey = new Map();
  for (const tip of value) {
    const key = typeof tip?.key === 'string' ? tip.key.trim() : '';
    const text = typeof tip?.text === 'string' ? tip.text.trim() : '';
    if (!key || byKey.has(key) || !text) return null;
    if (text.length > 220 || wordsIn(text) < 5 || wordsIn(text) > 32 || !numbersFromFacts(text, factNumbers, allowedNames)) return null;
    byKey.set(key, text);
  }
  return standardTips.every(({ key }) => byKey.has(key)) ? Object.fromEntries(byKey) : null;
};

// ---------------------------------------------------------------------------
// Response

export const getJobAiInsights = async (req, res) => {
  try {
    const { studentId, refresh } = req.validatedQuery;
    const facts = await loadFacts(req.params.roleId, studentId, req.user);
    if (!facts) {
      return res.status(404).json({ message: 'Job not found or student is not eligible' });
    }

    const standard = buildStandard(facts);
    const allowedNames = [
      facts.job.company,
      facts.job.jobRole,
      ...facts.matchedSkills,
      ...facts.missingSkills,
      ...facts.projects.flatMap(({ title, technologies }) => [title, ...technologies]),
      ...facts.internships.flatMap(({ title, company }) => [title, company]),
    ];
    const hashOf = (kind, prompt) =>
      createHash('sha1').update(JSON.stringify([kind, studentId, facts.job.id, prompt])).digest('hex');
    const label = `job ${facts.job.id} for student ${studentId}`;

    // 1. Strengths, weaknesses and improvements; 2. the tips (only when there are any).
    const prompt = promptFor(facts);
    const insightsJob = {
      hash: hashOf('job-insight', prompt),
      label: `insights, ${label}`,
      priority: JOB_INSIGHT_PRIORITY,
      write: async () =>
        checkInsights(
          await chatJson({ system: SYSTEM_PROMPT, user: prompt, temperature: 0.3 }),
          prompt,
          allowedNames,
          standard.weaknesses.length > 0,
        ),
    };
    const tipsPrompt = facts.tips.length > 0 ? tipsPromptFor(facts) : null;
    const tipsJob = tipsPrompt && {
      hash: hashOf('job-tips', tipsPrompt),
      label: `tips, ${label}`,
      priority: JOB_INSIGHT_PRIORITY,
      write: async () =>
        checkTips(await chatJson({ system: TIPS_SYSTEM_PROMPT, user: tipsPrompt, temperature: 0.3 }), tipsPrompt, facts.tips, allowedNames),
    };
    const jobs = [insightsJob, tipsJob].filter(Boolean);

    queueWriting(jobs, { refresh: refresh === 'true' });
    const { wordings: [wording, tipTexts = null], ...ai } = writingStatus(jobs.map(({ hash }) => hash));
    const insights = wording ?? standard;

    return res.status(200).json({
      roleId: facts.job.id,
      generatedAt: new Date().toISOString(),
      // ready: everything is written by the model; generating: some of it is being written,
      // fetch again in a few seconds; offline: the model is out of service until retryAt;
      // failed: a reply was rejected. A part the model has not written (see source and
      // tipsSource) has its standard wording.
      ai: { status: ai.status, model: OLLAMA_MODEL, error: ai.error, retryAt: ai.retryAt },
      source: wording ? 'ai' : 'rules',
      summary: insights.summary,
      strengths: insights.strengths,
      weaknesses: insights.weaknesses,
      improvements: insights.improvements,
      // Tips Before Applying: the same tips and links as GET /api/jobs/:roleId/match, with the
      // model's wording when it passed the checks.
      tipsSource: tipTexts ? 'ai' : 'rules',
      tips: facts.tips.map((tip) => ({ ...tip, text: tipTexts?.[tip.key] ?? tip.text })),
      signals: {
        matchPercentage: facts.match.percentage,
        matchLabel: facts.match.label,
        matchedSkills: facts.match.matchedSkills,
        totalSkills: facts.match.totalSkills,
        missingSkills: facts.missingSkills,
        projects: facts.projects.length,
        relevantProjects: facts.projects.filter(({ roleSkills }) => roleSkills.length > 0).length,
        internships: facts.internships.length,
      },
    });
  } catch (error) {
    return handleError(res, error, 'build job AI insights');
  }
};
