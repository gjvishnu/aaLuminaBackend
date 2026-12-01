import { createHash } from 'node:crypto';
import prisma from '../db.js';
import { OPEN_DRIVE_STATUSES, handleError, loadStudent, todayUtc } from './jobController.js';
import { hasInventedDigits, queueWriting, writingStatus } from '../utils/aiWriter.js';
import { chatJson, OLLAMA_MODEL } from '../utils/ollama.js';
import { buildPlacementReadiness, getProfileFlags } from '../utils/profileScore.js';

// "Lumina's AI Insights" on the student dashboard.
//
// 1. Every fact, count and name is worked out here from the database, with the same
//    eligibility rules as the Jobs screen: an active job is a role in an upcoming or
//    ongoing drive of an active company whose apply-by date has not passed, and the
//    student is eligible when they meet its CGPA, backlog, department and graduation-year
//    criteria and have at least one of its skills.
// 2. The local AI model writes two pieces of advice: how to start the next best action,
//    and the offer tip. Only the facts below are sent (no name or contact details), and a
//    reply that states a number is rejected. Until the model has answered, or when it is
//    out of service, standard advice is shown.

const DAY_MS = 24 * 60 * 60 * 1000;
const CLOSING_SOON_DAYS = 7; // an apply-by date within this many days is urgent
const DRIVE_SOON_DAYS = 7; // a drive the student applied to within this many days adds prep time
const STRONG_CGPA_AT = 7.5; // a CGPA at or above this counts as a strength
const MISSING_SKILLS_SHOWN = 2;
const STUDENT_PRIORITY = 1; // ahead of the admin insights in the AI queue

const ACTIVE_STATUSES = ['APPLIED', 'SHORTLISTED', 'INTERVIEW'];

const plural = (count, word, words = `${word}s`) => `${count} ${count === 1 ? word : words}`;
const listText = (items) =>
  items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
const cgpaText = (value) => String(Number(value));
const capitalise = (text) => text.charAt(0).toUpperCase() + text.slice(1);

// ---------------------------------------------------------------------------
// Facts from the database

const loadFacts = async (studentId, user) => {
  const student = await loadStudent(studentId, user); // checks access, like the Jobs APIs
  const today = todayUtc();

  const [profile, roles] = await Promise.all([
    prisma.student.findUnique({
      where: { id: studentId },
      select: {
        resume: { select: { id: true } },
        skills: { select: { skill: { select: { id: true, skill: true } } } },
        _count: { select: { projects: true, internships: true } },
      },
    }),
    prisma.driveRole.findMany({
      where: {
        drive: {
          status: { in: OPEN_DRIVE_STATUSES },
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
        skills: { select: { skill: { select: { id: true, skill: true } } } },
        drive: {
          select: { driveDate: true, registrationEndDate: true, company: { select: { name: true } } },
        },
      },
    }),
  ]);

  // What keeps the student out of a role; empty when they are eligible.
  const blockersOf = (role) => {
    const blockers = [];
    const minimumCgpa = role.minimumCgpa === null ? null : Number(role.minimumCgpa);
    if (minimumCgpa !== null && (student.cgpa === null || student.cgpa < minimumCgpa)) blockers.push('cgpa');
    if (role.maximumBacklogs !== null && (student.backlogs === null || student.backlogs > role.maximumBacklogs)) {
      blockers.push('backlogs');
    }
    const departmentIds = role.departments.map(({ departmentId }) => departmentId);
    if (departmentIds.length > 0 && !departmentIds.includes(student.departmentId)) blockers.push('department');
    if (role.graduationYears.length > 0 && !role.graduationYears.includes(student.batch)) blockers.push('batch');
    if (role.skills.length > 0 && !role.skills.some(({ skill }) => student.skillIds.has(skill.id))) {
      blockers.push('skills');
    }
    return blockers;
  };

  const jobs = roles.map((role) => {
    const application = student.applicationsByRoleId.get(role.id) ?? null;
    const applyBy = role.drive.registrationEndDate;
    return {
      id: role.id,
      jobRole: role.jobRole,
      company: role.drive.company.name,
      minimumCgpa: role.minimumCgpa === null ? null : Number(role.minimumCgpa),
      maximumBacklogs: role.maximumBacklogs,
      skills: role.skills.map(({ skill }) => ({ id: skill.id, name: skill.skill })),
      driveDate: role.drive.driveDate,
      daysLeft: applyBy ? Math.round((applyBy.getTime() - today.getTime()) / DAY_MS) : null,
      blockers: blockersOf(role),
      applied: application !== null && application.status !== 'WITHDRAWN',
      applicationStatus: application?.status ?? null,
    };
  });

  const applications = [...student.applicationsByRoleId.values()].filter(({ status }) => status !== 'WITHDRAWN');
  const countStatus = (status) => applications.filter((application) => application.status === status).length;

  return {
    student,
    today,
    skills: profile.skills.map(({ skill }) => ({ id: skill.id, name: skill.skill })),
    hasResume: profile.resume !== null,
    projects: profile._count.projects,
    internships: profile._count.internships,
    jobs,
    activity: {
      applied: applications.length,
      shortlisted: countStatus('SHORTLISTED'),
      interviews: countStatus('INTERVIEW'),
      offers: countStatus('SELECTED'),
      rejected: countStatus('REJECTED'),
    },
  };
};

// ---------------------------------------------------------------------------
// Rules

// Skills the student does not have, ranked by how many of the given jobs ask for them.
const rankMissingSkills = (jobs, hasSkill) => {
  const bySkill = new Map();
  for (const job of jobs) {
    for (const skill of job.skills) {
      if (hasSkill(skill.id)) continue;
      const entry = bySkill.get(skill.id) ?? { id: skill.id, name: skill.name, jobs: 0 };
      entry.jobs += 1;
      bySkill.set(skill.id, entry);
    }
  }
  return [...bySkill.values()].sort((a, b) => b.jobs - a.jobs || a.name.localeCompare(b.name));
};

const buildInsights = (facts) => {
  const { student, jobs, activity } = facts;
  const hasSkill = (skillId) => student.skillIds.has(skillId);
  const flags = getProfileFlags({
    cgpa: student.cgpa,
    hasResume: facts.hasResume,
    skillCount: student.skillIds.size,
    projectCount: facts.projects,
    internshipCount: facts.internships,
  });
  const readiness = buildPlacementReadiness(flags);

  const eligibleJobs = jobs.filter(({ blockers }) => blockers.length === 0);
  const notApplied = eligibleJobs.filter(({ applied }) => !applied);
  // Jobs open to the student's department and graduation year: the ones worth preparing for.
  const relevantJobs = jobs.filter(({ blockers }) => !blockers.includes('department') && !blockers.includes('batch'));
  const onlyBlockedBy = (reason) => jobs.filter(({ blockers }) => blockers.length === 1 && blockers[0] === reason);

  // ----- Eligibility
  const eligibility = {
    eligible: eligibleJobs.length,
    total: jobs.length,
    notApplied: notApplied.length,
    ...(jobs.length === 0
      ? { message: 'There are no active jobs right now. ', highlight: 'New drives will show here.' }
      : {
          message: 'You are currently eligible for ',
          highlight: `${eligibleJobs.length} of ${plural(jobs.length, 'active job')}.`,
        }),
  };

  // ----- Skill improvement: the skill that would make the student eligible for the most jobs
  // (jobs they miss only because they have none of the listed skills).
  const unlockSkills = rankMissingSkills(onlyBlockedBy('skills'), hasSkill);
  const matchSkills = rankMissingSkills(eligibleJobs, hasSkill);
  let skillImprovement;
  if (unlockSkills.length > 0) {
    const [top] = unlockSkills;
    skillImprovement = {
      kind: 'unlock',
      skill: { id: top.id, name: top.name },
      jobs: top.jobs,
      message: `Learn ${top.name} and add it to your profile to become eligible for `,
      highlight: `${plural(top.jobs, 'more job')}.`,
    };
  } else if (matchSkills.length > 0) {
    const [top] = matchSkills;
    skillImprovement = {
      kind: 'match',
      skill: { id: top.id, name: top.name },
      jobs: top.jobs,
      message: `Add ${top.name} to your skills to raise your match for `,
      highlight: `${plural(top.jobs, 'job')} you're eligible for.`,
    };
  } else {
    skillImprovement = {
      kind: 'none',
      skill: null,
      jobs: 0,
      message: jobs.length === 0 ? 'No active jobs to compare your skills with yet. ' : 'Your skills cover what active jobs ask for. ',
      highlight: jobs.length === 0 ? '' : 'Keep them sharp.',
    };
  }

  // ----- Missing skills: asked for by the jobs open to the student's department and year
  const missingRanked = rankMissingSkills(relevantJobs, hasSkill);
  const others = missingRanked.filter(({ id }) => id !== skillImprovement.skill?.id);
  const shownSkills = (others.length > 0 ? others : missingRanked).slice(0, MISSING_SKILLS_SHOWN);
  const shownIds = new Set(shownSkills.map(({ id }) => id));
  const missingJobs = relevantJobs.filter(({ skills }) => skills.some(({ id }) => shownIds.has(id))).length;
  const missingSkills = {
    skills: shownSkills,
    jobs: missingJobs,
    ...(shownSkills.length === 0
      ? { message: 'You have every skill the jobs open to you ask for. ', highlight: '' }
      : {
          message: `You're missing ${listText(shownSkills.map(({ name }) => name))} ${shownSkills.length === 1 ? 'skill' : 'skills'}, asked for by `,
          highlight: `${plural(missingJobs, 'active job')}.`,
        }),
  };

  // ----- Stats
  const inDemand = new Set(relevantJobs.flatMap(({ skills }) => skills.map(({ id }) => id)));
  const coreSkillsReady = [...student.skillIds].filter((id) => inDemand.has(id)).length;
  const soonLimit = facts.today.getTime() + DRIVE_SOON_DAYS * DAY_MS;
  const driveSoon = jobs
    .filter(({ applicationStatus, driveDate }) => ACTIVE_STATUSES.includes(applicationStatus) && driveDate && driveDate.getTime() >= facts.today.getTime() && driveDate.getTime() <= soonLimit)
    .sort((a, b) => a.driveDate - b.driveDate)[0];
  const baseMinutes = readiness.percentage < 50 ? 60 : readiness.percentage < 80 ? 45 : 30;
  const dailyPrepMinutes = driveSoon ? Math.min(90, baseMinutes + 15) : baseMinutes;
  const driveDays = driveSoon ? Math.round((driveSoon.driveDate.getTime() - facts.today.getTime()) / DAY_MS) : null;
  const stats = {
    placementReadiness: readiness.percentage,
    coreSkillsReady,
    inDemandSkills: inDemand.size,
    dailyPrepMinutes,
    dailyPrepReason: `Based on your ${readiness.percentage}% placement readiness${
      driveSoon ? `, plus your ${driveSoon.company} drive ${driveDays === 0 ? 'today' : driveDays === 1 ? 'tomorrow' : `in ${driveDays} days`}` : ''
    }.`,
  };

  // ----- Next best action: the first that applies
  const closingSoon = notApplied
    .filter(({ daysLeft }) => daysLeft !== null && daysLeft <= CLOSING_SOON_DAYS)
    .sort((a, b) => a.daysLeft - b.daysLeft);
  const missingFields = [
    student.cgpa === null && ['cgpa', 'CGPA'],
    student.backlogs === null && ['backlogs', 'backlogs'],
    student.departmentId === null && ['department', 'department'],
    student.batch === null && ['batch', 'batch'],
    student.skillIds.size === 0 && ['skills', 'skills'],
  ].filter(Boolean);
  const missingKeys = new Set(missingFields.map(([key]) => key));
  // Roles the student misses only because of empty profile fields (a role checking skills
  // can still need a particular skill, so this is "potentially").
  const hiddenByMissing = jobs.filter(({ blockers }) => blockers.length > 0 && blockers.every((blocker) => missingKeys.has(blocker))).length;
  const learnSkill = unlockSkills[1] ?? unlockSkills[0];
  const readinessGap = readiness.checklist.find(({ done, key }) => !done && (key === 'projects' || key === 'internships'));

  const completeProfile = () => ({
    type: 'COMPLETE_PROFILE',
    action: `Add your ${listText(missingFields.map(([, label]) => label))}`,
    outcome: hiddenByMissing > 0 ? `potentially unlock ${plural(hiddenByMissing, 'more job')}.` : 'let jobs match you correctly.',
    target: { type: 'profile' },
    fallback: 'Jobs that check these details cannot match you until they are on your profile.',
  });

  let nextBestAction;
  if (closingSoon.length > 0) {
    const [job] = closingSoon;
    const when = job.daysLeft === 0 ? 'applications close today' : job.daysLeft === 1 ? 'applications close tomorrow' : `applications close in ${job.daysLeft} days`;
    nextBestAction = {
      type: 'APPLY_CLOSING_SOON',
      action: `Apply to ${job.company} · ${job.jobRole}`,
      outcome: `${when}.`,
      target: { type: 'job', jobId: job.id },
      fallback: `You meet all its criteria, so review the role and apply before the deadline.${
        closingSoon.length > 1 ? ` ${plural(closingSoon.length - 1, 'more job')} you're eligible for also ${closingSoon.length - 1 === 1 ? 'closes' : 'close'} this week.` : ''
      }`,
    };
  } else if (missingFields.length > 0 && hiddenByMissing > 0) {
    nextBestAction = completeProfile();
  } else if (!facts.hasResume) {
    nextBestAction = {
      type: 'UPLOAD_RESUME',
      action: 'Upload your resume',
      outcome: 'raise your placement readiness by 25 points.',
      target: { type: 'profile' },
      fallback: 'Keep it to one page with your projects and skills, then upload it from your profile.',
    };
  } else if (missingFields.length > 0) {
    nextBestAction = completeProfile();
  } else if (notApplied.length > 0) {
    const best = [...notApplied].sort((a, b) => (a.daysLeft ?? Infinity) - (b.daysLeft ?? Infinity))[0];
    nextBestAction = {
      type: 'APPLY_ELIGIBLE',
      action: `Apply to the ${plural(notApplied.length, 'job')} you're eligible for`,
      outcome: `start with ${best.company} · ${best.jobRole}.`,
      target: { type: 'jobs' },
      fallback: 'Open Jobs, sort by match and apply to the roles that fit you best.',
    };
  } else if (learnSkill) {
    nextBestAction = {
      type: 'LEARN_SKILL',
      action: `Learn ${learnSkill.name}`,
      outcome: `potentially unlock ${plural(learnSkill.jobs, 'more job')}.`,
      target: { type: 'profile' },
      fallback: `Build a small project with ${learnSkill.name}, then add the skill and the project to your profile to strengthen your match score.`,
    };
  } else if (readinessGap) {
    const isProject = readinessGap.key === 'projects';
    nextBestAction = {
      type: isProject ? 'ADD_PROJECT' : 'ADD_INTERNSHIP',
      action: isProject ? 'Add a project' : 'Add your internship details',
      outcome: `raise your placement readiness by ${readinessGap.weight} points.`,
      target: { type: 'profile' },
      fallback: isProject
        ? 'Pick a project that uses an in-demand skill and describe what you built and the result.'
        : 'Add any internship or training you have done, with what you worked on.',
    };
  } else {
    nextBestAction = {
      type: 'PREPARE',
      action: 'Practise for interviews',
      outcome: 'be ready when the next drive opens.',
      target: { type: 'jobs' },
      fallback: 'Use your daily prep time for aptitude practice and one mock interview a week.',
    };
  }

  // ----- CGPA line
  const cutoffJobs = relevantJobs.filter(({ minimumCgpa }) => minimumCgpa !== null);
  const backlogOnly = onlyBlockedBy('backlogs').length;
  let cgpa;
  if (student.cgpa === null) {
    cgpa = {
      tone: 'warning',
      message: cutoffJobs.length > 0
        ? `Add your CGPA: ${plural(cutoffJobs.length, 'active job')} ${cutoffJobs.length === 1 ? 'sets' : 'set'} a CGPA cut-off.`
        : 'Add your CGPA so jobs with a cut-off can match you.',
    };
  } else if ((student.backlogs ?? 0) > 0 && backlogOnly > 0) {
    cgpa = {
      tone: 'warning',
      message: `Clearing your ${plural(student.backlogs, 'backlog')} would make you eligible for ${plural(backlogOnly, 'more job')}.`,
    };
  } else if (cutoffJobs.length === 0) {
    cgpa = { tone: 'positive', message: 'No CGPA cut-off is holding you back right now. Keep your CGPA steady for future drives.' };
  } else {
    const above = cutoffJobs.filter(({ minimumCgpa }) => minimumCgpa > student.cgpa);
    if (above.length > 0) {
      const next = Math.min(...above.map(({ minimumCgpa }) => minimumCgpa));
      const gain = above.filter(({ minimumCgpa }) => minimumCgpa === next).length;
      cgpa = {
        tone: 'warning',
        message: `Raise your CGPA to ${cgpaText(next)} to clear the cut-off of ${plural(gain, 'more job')}.`,
      };
    } else {
      const highest = Math.max(...cutoffJobs.map(({ minimumCgpa }) => minimumCgpa));
      cgpa = {
        tone: 'positive',
        message: `Keep your CGPA at ${cgpaText(highest)}+ to stay above the cut-off of ${cutoffJobs.length === 1 ? 'the 1 job that sets one' : `all ${cutoffJobs.length} jobs that set one`}.`,
      };
    }
  }

  // ----- What's helping / holding you back
  const strengths = [
    student.cgpa !== null && student.cgpa >= STRONG_CGPA_AT && `a CGPA of ${cgpaText(student.cgpa)}`,
    facts.projects > 0 && plural(facts.projects, 'project'),
    facts.internships > 0 && plural(facts.internships, 'internship'),
    coreSkillsReady > 0 && plural(coreSkillsReady, 'in-demand skill'),
    facts.hasResume && 'an uploaded resume',
  ].filter(Boolean).slice(0, 3);
  const helping = strengths.length > 0
    ? `${capitalise(listText(strengths))} ${strengths.length === 1 ? 'gives' : 'give'} you a strong base.`
    : 'Nothing yet. Add your CGPA, skills and a project to build a strong base.';

  const topMissing = missingRanked.slice(0, 3).map(({ name }) => name);
  const gaps = [
    topMissing.length > 0 && `${listText(topMissing)} ${topMissing.length === 1 ? 'is' : 'are'} missing`,
    !facts.hasResume && 'no resume uploaded',
    (student.backlogs ?? 0) > 0 && `${plural(student.backlogs, 'active backlog')}`,
    facts.projects === 0 && 'no projects yet',
    facts.internships === 0 && 'no internship yet',
  ].filter(Boolean).slice(0, 3);
  const holdingBack = gaps.length > 0 ? `${capitalise(gaps.join('; '))}.` : 'Nothing major. Keep your profile up to date.';

  // ----- Offer tip (standard wording by situation; the model writes its own)
  let situation;
  let offerTip;
  if (activity.offers > 0) {
    situation = 'has an offer';
    offerTip = 'Before accepting another offer, compare the role, location and growth with the one you have.';
  } else if (activity.interviews > 0 || activity.shortlisted > 0) {
    situation = 'shortlisted or in interviews';
    offerTip = 'Prepare a two-minute story for each project and practise it aloud before your interview.';
  } else if (activity.rejected > 0) {
    situation = 'has had rejections and no offer yet';
    offerTip = 'Note where each rejection happened and practise that round before your next drive.';
  } else if (activity.applied === 0 && notApplied.length > 0) {
    situation = 'eligible for jobs but has not applied yet';
    offerTip = 'Apply early to the jobs with your highest match; early applications get noticed first.';
  } else {
    situation = 'applied and waiting for results';
    offerTip = 'Apply early to drives with a high match and tailor one project story to each role.';
  }

  return {
    eligibility,
    skillImprovement,
    missingSkills,
    stats,
    nextBestAction,
    cgpa,
    helping,
    holdingBack,
    offerTip,
    situation,
    // Facts for the model
    context: {
      readiness: readiness.percentage,
      readinessTodo: readiness.checklist.filter(({ done }) => !done).map(({ label }) => label),
      skills: facts.skills.map(({ name }) => name),
      missing: topMissing,
      activity,
    },
  };
};

// ---------------------------------------------------------------------------
// Advice from the model

const SYSTEM_PROMPT = `You are Lumina, a friendly placement mentor for a college student.
You get facts about the student and the next step already chosen for them. Write two pieces of advice, speaking to the student as "you".

nextActionDetail: HOW to do the next step: the concrete first move and what to include. Do not just repeat the step. One sentence, 12 to 25 words.
offerTip: one practical tip that fits their situation:
- has an offer: how to evaluate the offer or prepare for joining
- shortlisted or in interviews: how to prepare for the next round
- has had rejections: how to learn from them
- not applied yet: how to choose and apply well
- waiting for results: how to stay ready
One sentence, 10 to 22 words.

Only mention skills and companies named in the facts. Do not mention cover letters. Write no digits or numbers.
Reply with JSON only.

Example reply for a student whose next step is "Add a project":
{"nextActionDetail": "Pick a small app that uses a skill you already have, publish the code, and describe the problem, your role and the result.", "offerTip": "Before each interview, practise explaining one project from problem to result in under two minutes."}`;

const promptFor = (insights) => {
  const { context, nextBestAction, eligibility } = insights;
  const { activity } = context;
  return [
    `Next step: ${nextBestAction.action} (${nextBestAction.outcome.replace(/\.$/, '')}).`,
    `Placement readiness: ${context.readiness}%.${context.readinessTodo.length ? ` Still to do: ${context.readinessTodo.join(', ')}.` : ''}`,
    `Skills: ${context.skills.length ? context.skills.join(', ') : 'none added'}.`,
    context.missing.length ? `Skills jobs ask for that they lack: ${context.missing.join(', ')}.` : 'They have the skills open jobs ask for.',
    `Eligible for ${eligibility.eligible} of ${eligibility.total} active jobs; ${eligibility.notApplied} not applied yet.`,
    `Applications: ${activity.applied} active, ${activity.shortlisted} shortlisted, ${activity.interviews} in interviews, ${activity.offers} offers, ${activity.rejected} rejected.`,
    `Situation: ${insights.situation}.`,
  ].join('\n');
};

const wordsIn = (text) => text.split(/\s+/).filter(Boolean).length;

const checkAdvice = (reply, allowedNames) => {
  const detail = typeof reply?.nextActionDetail === 'string' ? reply.nextActionDetail.trim() : '';
  const tip = typeof reply?.offerTip === 'string' ? reply.offerTip.trim() : '';
  for (const [text, minWords, maxWords] of [[detail, 8, 32], [tip, 8, 28]]) {
    if (!text || text.length > 240 || wordsIn(text) < minWords || wordsIn(text) > maxWords || hasInventedDigits(text, allowedNames)) return null;
  }
  return { nextActionDetail: detail, offerTip: tip };
};

// ---------------------------------------------------------------------------
// Response

export const getStudentAiInsights = async (req, res) => {
  try {
    const { studentId, refresh } = req.validatedQuery;
    const facts = await loadFacts(studentId, req.user);
    const insights = buildInsights(facts);

    const prompt = promptFor(insights);
    const hash = createHash('sha1').update(JSON.stringify(['student-insight', studentId, prompt])).digest('hex');
    const allowedNames = [...insights.context.skills, ...facts.jobs.flatMap(({ company, skills }) => [company, ...skills.map(({ name }) => name)])];
    queueWriting(
      [
        {
          hash,
          label: `student ${studentId}`,
          priority: STUDENT_PRIORITY,
          write: async () => checkAdvice(await chatJson({ system: SYSTEM_PROMPT, user: prompt, temperature: 0.4 }), allowedNames),
        },
      ],
      { refresh: refresh === 'true' },
    );
    const { wordings: [wording], ...ai } = writingStatus([hash]);

    const { fallback, ...nextBestAction } = insights.nextBestAction;
    return res.status(200).json({
      generatedAt: new Date().toISOString(),
      // ready: the advice is from the model; generating: fetch again in a few seconds;
      // offline: the model is out of service until retryAt; failed: its reply was rejected.
      // In every case but ready, standard advice is shown.
      ai: { status: ai.status, model: OLLAMA_MODEL, error: ai.error, retryAt: ai.retryAt },
      eligibility: insights.eligibility,
      skillImprovement: insights.skillImprovement,
      missingSkills: insights.missingSkills,
      stats: insights.stats,
      nextBestAction: {
        ...nextBestAction,
        detail: wording?.nextActionDetail ?? fallback,
        source: wording ? 'ai' : 'rules',
      },
      cgpa: insights.cgpa,
      helping: insights.helping,
      holdingBack: insights.holdingBack,
      offerTip: { text: wording?.offerTip ?? insights.offerTip, source: wording ? 'ai' : 'rules' },
    });
  } catch (error) {
    return handleError(res, error, 'build student AI insights');
  }
};
