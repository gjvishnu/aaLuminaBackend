import { getProfileFlags, buildPlacementReadiness } from './profileScore.js';
import { ROUND_NAMES, ROUND_PREP, roundLabel } from './selectionRounds.js';

// The rules behind "Lumina's AI Insights" on the student dashboard. Pure functions: facts
// in, insights out, no database and no AI. controllers/studentAiInsightsController.js loads
// the facts and lets the AI model reword the points; every count, skill, job and company is
// decided here, so the card is complete and correct while the model is out of service.

const DAY_MS = 24 * 60 * 60 * 1000;
export const CLOSING_SOON_DAYS = 7; // an apply-by date within this many days is urgent
const DRIVE_SOON_DAYS = 7; // a drive the student applied to within this many days
const STRONG_CGPA_AT = 7.5; // a strength on its own, when no job sets a cut-off
const NEAR_CUTOFF = 0.2; // a CGPA this close above a cut-off is a risk
const POINTS_PER_SECTION = 3;
// Averages about other students are shown only for groups this large, so that nobody's own
// CGPA or review can be read from them.
const MIN_GROUP = 3;

const IN_PROGRESS = ['INTERVIEW', 'SHORTLISTED', 'APPLIED']; // furthest along first

const plural = (count, word, words = `${word}s`) => `${count} ${count === 1 ? word : words}`;
export const listText = (items) =>
  items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
const cgpaText = (value) => (Number.isInteger(value * 10) ? value.toFixed(1) : value.toFixed(2));
const jobName = (job) => `${job.jobRole} at ${job.company}`;
const inDays = (days) => (days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`);

// "2 of the 7 jobs for your department and batch"
const ofJobs = (count, total) => {
  const jobs = 'for your department and batch';
  if (total === 1) return `the only active job ${jobs}`;
  return count === total ? `all ${total} active jobs ${jobs}` : `${count} of the ${total} active jobs ${jobs}`;
};

// What keeps the student out of a role; empty when they are eligible. Same rules as the
// Jobs screen (eligibleRoleWhere): having one of the role's skills is enough.
export const blockersOf = (role, student) => {
  const blockers = [];
  if (role.minimumCgpa !== null && (student.cgpa === null || student.cgpa < role.minimumCgpa)) blockers.push('cgpa');
  if (role.maximumBacklogs !== null && (student.backlogs === null || student.backlogs > role.maximumBacklogs)) {
    blockers.push('backlogs');
  }
  if (role.departmentIds.length > 0 && !role.departmentIds.includes(student.departmentId)) blockers.push('department');
  if (role.graduationYears.length > 0 && !role.graduationYears.includes(student.batch)) blockers.push('batch');
  if (role.skills.length > 0 && !role.skills.some(({ id }) => student.skillIds.has(id))) blockers.push('skills');
  return blockers;
};

const isOpen = (job) => job.open;
const isEligible = (job) => job.blockers.length === 0;
const inProgress = (job) => IN_PROGRESS.includes(job.applicationStatus);
const byDeadline = (a, b) => (a.daysLeft ?? Infinity) - (b.daysLeft ?? Infinity) || a.driveDays - b.driveDays;

// The job the advice is about: the application that is furthest along, else the eligible job
// that closes first, else the job the student is closest to being eligible for.
export const pickFocusJob = (jobs) => {
  const applied = jobs
    .filter((job) => inProgress(job) && job.driveDays >= 0)
    .sort((a, b) => IN_PROGRESS.indexOf(a.applicationStatus) - IN_PROGRESS.indexOf(b.applicationStatus) || a.driveDays - b.driveDays);
  const open = jobs.filter(isOpen);
  const eligible = open.filter((job) => isEligible(job) && !job.applied).sort(byDeadline);
  const oneSkillAway = open.filter(({ blockers }) => blockers.length === 1 && blockers[0] === 'skills').sort(byDeadline);
  return applied[0] ?? eligible[0] ?? oneSkillAway[0] ?? null;
};

// Skills the given jobs ask for that are not on the student's profile, most asked for first,
// then those the student already used in a project (they only have to add them).
const missingSkillsOf = (jobs, facts) => {
  const bySkill = new Map();
  for (const job of jobs) {
    for (const skill of job.skills) {
      if (facts.student.skillIds.has(skill.id)) continue;
      const entry = bySkill.get(skill.id) ?? {
        id: skill.id,
        name: skill.name,
        jobs: 0,
        project: facts.projects.find(({ skills }) => skills.some(({ id }) => id === skill.id))?.title ?? null,
        roles: [],
      };
      entry.jobs += 1;
      entry.roles.push({ jobRole: job.jobRole, company: job.company });
      bySkill.set(skill.id, entry);
    }
  }
  return [...bySkill.values()].sort(
    (a, b) => b.jobs - a.jobs || (b.project !== null) - (a.project !== null) || a.name.localeCompare(b.name),
  );
};

// facts: { student: { cgpa, backlogs, departmentId, batch, skillIds }, skills, hasResume,
//   projects: [{ title, skills }], internships: [{ title, company }], jobs, applications:
//   { active, offers, rejected }, focus: { applicants, selected, averageCgpa, toughest } }
// jobs: the open jobs, plus jobs the student applied to whose registration has closed
//   (open: false): those only count for what is coming up, never for the job counts.
export const buildInsights = (facts) => {
  const { student, projects, internships, applications } = facts;
  const jobs = facts.jobs.filter(isOpen);
  const eligibleJobs = jobs.filter(isEligible);
  const notApplied = eligibleJobs.filter(({ applied }) => !applied).sort(byDeadline);
  // Jobs for the student's department and graduation year: the ones worth preparing for.
  const relevantJobs = jobs.filter(({ blockers }) => !blockers.includes('department') && !blockers.includes('batch'));
  const onlyBlockedBy = (reason) => jobs.filter(({ blockers }) => blockers.length === 1 && blockers[0] === reason);
  const total = relevantJobs.length;

  const missing = missingSkillsOf(relevantJobs, facts);
  const demandOf = new Map(missing.map(({ id, jobs: count }) => [id, count]));
  // Equal candidates: one already used in a project, then the one more jobs ask for.
  const rank = (skills) =>
    [...skills].sort(
      (a, b) =>
        b.jobs - a.jobs ||
        (b.project !== null) - (a.project !== null) ||
        (demandOf.get(b.id) ?? 0) - (demandOf.get(a.id) ?? 0) ||
        a.name.localeCompare(b.name),
    );
  const unlockSkills = rank(missingSkillsOf(onlyBlockedBy('skills'), facts));
  const matchSkills = rank(missingSkillsOf(eligibleJobs, facts));

  // ----- Eligibility
  const eligibility = {
    eligible: eligibleJobs.length,
    total: jobs.length,
    notApplied: notApplied.length,
    ...(jobs.length === 0
      ? { message: 'There are no active jobs right now. ', highlight: 'New drives will show here.' }
      : { message: 'You are currently eligible for ', highlight: `${eligibleJobs.length} of ${plural(jobs.length, 'active job')}.` }),
  };

  // ----- Skill improvement: the one skill that opens the most jobs, else the one that raises
  // the match on the most jobs the student is already eligible for.
  const jobsText = (skill) => (skill.jobs === 1 ? jobName(skill.roles[0]) : plural(skill.jobs, 'more job'));
  let skillImprovement;
  if (unlockSkills.length > 0) {
    const [top] = unlockSkills;
    skillImprovement = {
      kind: 'unlock',
      message: top.project
        ? `You used ${top.name} in your project “${top.project}”. Add it to your profile skills to become eligible for `
        : `Learn ${top.name} and add it to your profile to become eligible for `,
      highlight: `${jobsText(top)}.`,
    };
  } else if (matchSkills.length > 0) {
    const [top] = matchSkills;
    skillImprovement = {
      kind: 'match',
      message: `${top.project ? `You used ${top.name} in your project “${top.project}”. Add it` : `Learn ${top.name} and add it`} to your profile skills to raise your match for `,
      highlight: top.jobs === 1 ? `${jobName(top.roles[0])}.` : `${plural(top.jobs, 'job')} you're eligible for.`,
    };
  } else {
    skillImprovement = {
      kind: 'none',
      message: total === 0 ? 'There are no active jobs for your department and batch to compare your skills with. ' : 'Your skills already cover the active jobs you can get. ',
      highlight: total === 0 ? '' : 'Keep them sharp.',
    };
  }
  const improveSkill = unlockSkills[0] ?? matchSkills[0] ?? null;
  skillImprovement.skill = improveSkill && { id: improveSkill.id, name: improveSkill.name };
  skillImprovement.jobs = improveSkill?.jobs ?? 0;
  skillImprovement.inProject = Boolean(improveSkill?.project);

  // ----- Missing skills: every one, with the jobs that ask for it
  const missingSkills = {
    skills: missing.map(({ project, ...skill }) => ({ ...skill, inProject: project !== null })),
    jobs: relevantJobs.filter(({ skills }) => skills.some(({ id }) => demandOf.has(id))).length,
    relevantJobs: total,
    ...(total === 0
      ? { message: 'There are no active jobs for your department and batch right now.', highlight: '' }
      : missing.length === 0
        ? { message: 'You have every skill the active jobs for your department and batch ask for.', highlight: '' }
        : {
            message: `${total === 1 ? 'The active job' : `The ${total} active jobs`} for your department and batch ${total === 1 ? 'asks' : 'ask'} for `,
            highlight: `${plural(missing.length, 'skill')} you haven't added.`,
          }),
  };

  // ----- Facts used by several points
  const readiness = buildPlacementReadiness(
    getProfileFlags({
      cgpa: student.cgpa,
      hasResume: facts.hasResume,
      skillCount: student.skillIds.size,
      projectCount: projects.length,
      internshipCount: internships.length,
    }),
  );
  const closingSoon = notApplied.filter(({ daysLeft }) => daysLeft !== null && daysLeft <= CLOSING_SOON_DAYS);
  const projectOnlySkills = missing.filter(({ project }) => project !== null);
  const learnSkills = missing.filter(({ project }) => project === null);
  const cutoffJobs = relevantJobs.filter(({ minimumCgpa }) => minimumCgpa !== null);
  const clearedCutoffs = student.cgpa === null ? [] : cutoffJobs.filter(({ minimumCgpa }) => student.cgpa >= minimumCgpa);
  const missedCutoffs = student.cgpa === null ? [] : cutoffJobs.filter(({ minimumCgpa }) => student.cgpa < minimumCgpa).sort((a, b) => a.minimumCgpa - b.minimumCgpa);
  const ownedSkills = facts.skills
    .map((skill) => ({ ...skill, jobs: relevantJobs.filter(({ skills }) => skills.some(({ id }) => id === skill.id)).length }))
    .filter((skill) => skill.jobs > 0)
    .sort((a, b) => b.jobs - a.jobs || a.name.localeCompare(b.name));
  const skillBlocked = relevantJobs.filter(({ blockers }) => blockers.includes('skills'));
  const backlogBlocked = relevantJobs.filter(({ blockers }) => blockers.includes('backlogs'));
  const backlogs = student.backlogs ?? 0;
  const missingFields = [
    student.cgpa === null && ['cgpa', 'CGPA'],
    student.backlogs === null && ['backlogs', 'backlogs'],
    student.departmentId === null && ['department', 'department'],
    student.batch === null && ['batch', 'batch'],
    student.skillIds.size === 0 && ['skills', 'skills'],
  ].filter(Boolean);
  const missingKeys = new Set(missingFields.map(([key]) => key));
  // Roles the student misses only because of empty profile fields (a role checking skills can
  // still need a particular skill, so this is "potentially").
  const hiddenByMissing = jobs.filter(({ blockers }) => blockers.length > 0 && blockers.every((blocker) => missingKeys.has(blocker))).length;
  const live = facts.jobs.filter((job) => inProgress(job) && job.driveDays >= 0).sort((a, b) => a.driveDays - b.driveDays);
  const furthest = live.find(({ applicationStatus }) => applicationStatus === 'INTERVIEW') ?? live.find(({ applicationStatus }) => applicationStatus === 'SHORTLISTED');

  const focusJob = pickFocusJob(facts.jobs);
  const focusRounds = focusJob ? [...new Set(focusJob.rounds)].filter((round) => ROUND_NAMES[round]) : [];

  // ----- Next best action: the first that applies
  const completeProfile = () => ({
    type: 'COMPLETE_PROFILE',
    action: `Add your ${listText(missingFields.map(([, label]) => label))}`,
    outcome: hiddenByMissing > 0 ? `this could open ${plural(hiddenByMissing, 'more job')}.` : 'so jobs can match you correctly.',
    target: { type: 'profile' },
    fallback: 'Jobs that check these details cannot match you until they are on your profile.',
  });
  let nextBestAction;
  if (closingSoon.length > 0) {
    const [job] = closingSoon;
    const others = closingSoon.length - 1;
    nextBestAction = {
      type: 'APPLY_CLOSING_SOON',
      action: `Apply to ${job.company} · ${job.jobRole}`,
      outcome: `applications close ${inDays(job.daysLeft)}.`,
      target: { type: 'job', jobId: job.id },
      fallback: `You meet all its criteria, so review the role and apply before the deadline.${
        others > 0 ? ` ${plural(others, 'more job')} you're eligible for also ${others === 1 ? 'closes' : 'close'} this week.` : ''
      }`,
    };
  } else if (missingFields.length > 0 && hiddenByMissing > 0) {
    nextBestAction = completeProfile();
  } else if (!facts.hasResume) {
    nextBestAction = {
      type: 'UPLOAD_RESUME',
      action: 'Upload your resume',
      outcome: 'recruiters see it when you apply.',
      target: { type: 'profile' },
      fallback: 'Keep it to one page with your projects and skills, then upload it from your profile.',
    };
  } else if (missingFields.length > 0) {
    nextBestAction = completeProfile();
  } else if (unlockSkills[0]?.project) {
    nextBestAction = {
      type: 'ADD_PROJECT_SKILL',
      action: `Add ${unlockSkills[0].name} to your profile skills`,
      outcome: `become eligible for ${jobsText(unlockSkills[0])}.`,
      target: { type: 'profile' },
      fallback: `You already used ${unlockSkills[0].name} in a project, so there is nothing new to learn first.`,
    };
  } else if (notApplied.length > 0) {
    nextBestAction = {
      type: 'APPLY_ELIGIBLE',
      action: `Apply to the ${plural(notApplied.length, 'job')} you're eligible for`,
      outcome: `start with ${notApplied[0].company} · ${notApplied[0].jobRole}.`,
      target: { type: 'jobs' },
      fallback: 'Open Jobs, sort by match and apply to the roles that fit you best.',
    };
  } else if (unlockSkills.length > 0) {
    nextBestAction = {
      type: 'LEARN_SKILL',
      action: `Learn ${unlockSkills[0].name}`,
      outcome: `become eligible for ${jobsText(unlockSkills[0])}.`,
      target: { type: 'profile' },
      fallback: `Build a small project with ${unlockSkills[0].name}, then add the skill and the project to your profile.`,
    };
  } else if (projects.length === 0 || internships.length === 0) {
    const isProject = projects.length === 0;
    nextBestAction = {
      type: isProject ? 'ADD_PROJECT' : 'ADD_INTERNSHIP',
      action: isProject ? 'Add a project' : 'Add your internship details',
      outcome: `raise your placement readiness from ${readiness.percentage}%.`,
      target: { type: 'profile' },
      fallback: isProject
        ? 'Pick a project that uses a skill jobs ask for, and describe what you built and the result.'
        : 'Add any internship or training you have done, with what you worked on.',
    };
  } else {
    nextBestAction = {
      type: 'PREPARE',
      action: 'Practise for interviews',
      outcome: 'be ready when the next drive opens.',
      target: { type: 'jobs' },
      fallback: 'Do some aptitude practice every day and one mock interview a week.',
    };
  }

  // ----- Points. Each: { key, text, names }. `names` are the skills, jobs and projects a
  // reworded text must still mention. The first POINTS_PER_SECTION that apply are shown.
  // `fixed` points are never reworded by the AI: the order of the rounds, and backlogs, which
  // a small model mistakes for a to-do list.
  const point = (key, text, names = []) => ({ key, text, names });
  const jobNames = (job) => [job.jobRole, job.company];
  const take = (points) => points.filter(Boolean).slice(0, POINTS_PER_SECTION);

  const topProject = projects
    .map((project) => ({ ...project, wanted: project.skills.filter(({ id }) => relevantJobs.some(({ skills }) => skills.some((skill) => skill.id === id))) }))
    .sort((a, b) => b.wanted.length - a.wanted.length)[0];
  const wantedNames = (topProject?.wanted ?? []).slice(0, 3).map(({ name }) => name);

  const strengths = take([
    applications.offers > 0 && point('offer', `You have been selected for ${plural(applications.offers, 'job')}.`),
    furthest && point('progress', `You are ${furthest.applicationStatus === 'INTERVIEW' ? 'in the interview stage' : 'shortlisted'} for ${jobName(furthest)}.`, jobNames(furthest)),
    clearedCutoffs.length > 0 &&
      point('cgpa', `Your CGPA of ${cgpaText(student.cgpa)} clears the cut-off of ${cutoffJobs.length === total ? ofJobs(clearedCutoffs.length, total) : `${clearedCutoffs.length} of the ${plural(cutoffJobs.length, 'job')} that set one`}.`),
    clearedCutoffs.length === 0 && cutoffJobs.length === 0 && student.cgpa !== null && student.cgpa >= STRONG_CGPA_AT &&
      point('cgpa', `Your CGPA of ${cgpaText(student.cgpa)} is a strong academic record.`),
    ownedSkills.length > 0 && point('skill', `You have ${ownedSkills[0].name}, which ${ofJobs(ownedSkills[0].jobs, total)} ${total === 1 || ownedSkills[0].jobs === 1 ? 'asks' : 'ask'} for.`, [ownedSkills[0].name]),
    wantedNames.length > 0 && point('project', `Your project “${topProject.title}” uses ${listText(wantedNames)}, which active jobs ask for.`, [topProject.title, ...wantedNames]),
    student.backlogs === 0 && point('backlogs', 'You have no backlogs, so no job is closed to you for that reason.'),
    internships.length > 0 && point('internship', `Your internship as ${internships[0].title} at ${internships[0].company} gives you real work experience to talk about.`, [internships[0].title, internships[0].company]),
    wantedNames.length === 0 && projects.length > 0 && point('project', `You have ${plural(projects.length, 'project')} to talk about in interviews.`),
    facts.hasResume && point('resume', 'Your resume is uploaded and ready for recruiters.'),
  ]);

  const projectOnlyNames = projectOnlySkills.slice(0, 3).map(({ name }) => name);
  const negatives = take([
    missingFields.length > 0 && point('profile', `Your ${listText(missingFields.map(([, label]) => label))} ${missingFields.length === 1 && missingFields[0][0] !== 'skills' && missingFields[0][0] !== 'backlogs' ? 'is' : 'are'} not on your profile, so jobs that check ${missingFields.length === 1 ? 'this' : 'these'} cannot match you.`),
    skillBlocked.length > 0 && student.skillIds.size > 0 && point('skillBlocked', `You have none of the skills that ${ofJobs(skillBlocked.length, total)} ${total === 1 || skillBlocked.length === 1 ? 'asks' : 'ask'} for, so you cannot apply there.`),
    backlogs > 0 && backlogBlocked.length > 0 && point('backlogs', `Your ${plural(backlogs, 'backlog')} ${backlogs === 1 ? 'keeps' : 'keep'} you out of ${ofJobs(backlogBlocked.length, total)}.`),
    projectOnlySkills.length > 0 && point('projectSkills', `${listText(projectOnlyNames)} ${projectOnlyNames.length === 1 ? 'is' : 'are'} in your projects but not in your profile skills, so jobs cannot match you on ${projectOnlyNames.length === 1 ? 'it' : 'them'}.`, projectOnlyNames),
    missedCutoffs.length > 0 && point('cgpa', `Your CGPA of ${cgpaText(student.cgpa)} is below the ${cgpaText(missedCutoffs[0].minimumCgpa)} that ${jobName(missedCutoffs[0])} needs.`, jobNames(missedCutoffs[0])),
    !facts.hasResume && point('resume', 'You have no resume uploaded, so recruiters cannot see your work.'),
    projects.length === 0 && point('projects', 'You have no projects on your profile to show your skills.'),
    internships.length === 0 && point('internships', 'You have no internship experience on your profile yet.'),
    missing.length > 0 && projectOnlySkills.length === 0 && skillBlocked.length === 0 && point('missing', `${listText(missing.slice(0, 3).map(({ name }) => name))} ${missing.length === 1 ? 'is' : 'are'} asked for by active jobs but not on your profile.`, missing.slice(0, 3).map(({ name }) => name)),
  ]);

  // Risks: what could go wrong soon. The eligible job with the thinnest skill match.
  const thinMatch = [...notApplied, ...live]
    .map((job) => ({ job, has: job.skills.filter(({ id }) => student.skillIds.has(id)).length }))
    .filter(({ job, has }) => job.skills.length >= 2 && has / job.skills.length < 0.5)
    .sort((a, b) => a.has / a.job.skills.length - b.has / b.job.skills.length)[0];
  const nearCutoff = eligibleJobs
    .filter(({ minimumCgpa }) => minimumCgpa !== null && Math.round((student.cgpa - minimumCgpa) * 100) / 100 <= NEAR_CUTOFF)
    .sort((a, b) => b.minimumCgpa - a.minimumCgpa)[0];
  const driveSoon = live.find(({ driveDays }) => driveDays <= DRIVE_SOON_DAYS);
  const { applicants = 0, openings = 0, selected = 0, averageCgpa = null, toughest = null } = facts.focus ?? {};
  const risks = take([
    driveSoon && point('driveSoon', `Your drive for ${jobName(driveSoon)} is ${inDays(driveSoon.driveDays)}, so there is little time left to prepare.`, jobNames(driveSoon)),
    closingSoon.length > 0 &&
      point('closing', closingSoon.length === 1
        ? `${jobName(closingSoon[0])} closes ${inDays(closingSoon[0].daysLeft)} and you have not applied yet.`
        : `${closingSoon.length} jobs you are eligible for close within ${CLOSING_SOON_DAYS} days and you have not applied to them.`,
      closingSoon.length === 1 ? jobNames(closingSoon[0]) : []),
    focusJob && applicants >= MIN_GROUP && openings > 0 && applicants > openings && point('competition', `${applicants} students have applied for ${plural(openings, 'opening')} in ${jobName(focusJob)}.`, jobNames(focusJob)),
    thinMatch && point('thinMatch', `You have only ${thinMatch.has} of the ${thinMatch.job.skills.length} skills ${jobName(thinMatch.job)} asks for, so stronger matches may be picked first.`, jobNames(thinMatch.job)),
    toughest && point('toughest', `${toughest.share}% of past candidates at ${focusJob.company} found the ${ROUND_NAMES[toughest.round]} the toughest round.`, [focusJob.company]),
    applications.active === 0 && notApplied.length > 0 && applications.offers === 0 && point('noApplications', `You have no active applications, although you are eligible for ${plural(notApplied.length, 'job')}.`),
    nearCutoff && point('nearCutoff', `Your CGPA of ${cgpaText(student.cgpa)} is ${student.cgpa === nearCutoff.minimumCgpa ? 'exactly at' : 'just above'} the ${cgpaText(nearCutoff.minimumCgpa)} cut-off for ${jobName(nearCutoff)}.`, jobNames(nearCutoff)),
    applications.rejected >= 2 && applications.offers === 0 && point('rejections', `You have been rejected for ${applications.rejected} jobs so far.`),
    eligibleJobs.length > 0 && eligibleJobs.length <= 2 && jobs.length > 4 && point('fewJobs', `You depend on only ${plural(eligibleJobs.length, 'job')} out of ${jobs.length} active ones.`),
  ]);

  // Things to improve: worth a few weeks of work.
  const backlogLimited = jobs.filter(({ maximumBacklogs }) => maximumBacklogs !== null && maximumBacklogs < backlogs).length;
  const cgpaLimited = jobs.filter(({ minimumCgpa }) => minimumCgpa !== null).length;
  const learnTop = learnSkills.filter(({ id }) => id !== (improveSkill?.project ? null : improveSkill?.id));
  const bestMatchGap = notApplied
    .map((job) => ({ job, lacks: job.skills.filter(({ id }) => !student.skillIds.has(id)) }))
    .filter(({ job, lacks }) => lacks.length > 0 && lacks.length < job.skills.length)
    .sort((a, b) => a.lacks.length - b.lacks.length)[0];
  const gapNames = (bestMatchGap?.lacks ?? []).slice(0, 2).map(({ name }) => name);
  const improvements = take([
    learnTop.length > 0 && point('learn', `Learn ${learnTop[0].name}, which ${ofJobs(learnTop[0].jobs, total)} ${total === 1 || learnTop[0].jobs === 1 ? 'asks' : 'ask'} for.`, [learnTop[0].name]),
    backlogs > 0 && { key: 'backlogs', fixed: true, names: [], text: `Clear your ${plural(backlogs, 'backlog')}${backlogLimited > 0 ? `, as ${backlogLimited} of the ${plural(jobs.length, 'active job')} ${backlogLimited === 1 ? 'allows' : 'allow'} fewer` : ' to keep more jobs open to you'}.` },
    bestMatchGap && point('match', `Build up ${listText(gapNames)} to raise your match for ${jobName(bestMatchGap.job)}.`, [...gapNames, ...jobNames(bestMatchGap.job)]),
    projects.length === 0 && point('project', `Build a small project${missing[0] ? ` with ${missing[0].name}` : ''} and add it to your profile.`, missing[0] ? [missing[0].name] : []),
    learnTop.length > 1 && projects.length > 0 && point('projectSkill', `Build a small project that uses ${learnTop[1].name}, so you can show it and not just list it.`, [learnTop[1].name]),
    applications.rejected > 0 && applications.offers === 0 && point('rejections', 'Note which round each rejection came in and practise that round first.'),
    internships.length === 0 && point('internship', 'Look for a short internship or training to add real work experience.'),
    student.cgpa !== null && cgpaLimited > 0 && point('cgpaSteady', `Keep your CGPA steady, as ${cgpaLimited} of the ${plural(jobs.length, 'active job')} ${cgpaLimited === 1 ? 'sets' : 'set'} a cut-off.`),
  ]);

  // Things to do: this week, not repeating the next best action.
  const actedOn = nextBestAction.target.type === 'job' ? nextBestAction.target.jobId : null;
  const nextToApply = notApplied.filter(({ id }) => id !== actedOn)[0];
  const todo = take([
    nextToApply && nextBestAction.type !== 'APPLY_ELIGIBLE' &&
      point('apply', `Apply to ${jobName(nextToApply)}${nextToApply.daysLeft === null ? '' : `, which closes ${inDays(nextToApply.daysLeft)}`}.`, jobNames(nextToApply)),
    projectOnlySkills.length > 0 && nextBestAction.type !== 'ADD_PROJECT_SKILL' && point('addSkills', `Add ${listText(projectOnlyNames)} to your profile skills, since your projects already use ${projectOnlyNames.length === 1 ? 'it' : 'them'}.`, projectOnlyNames),
    !facts.hasResume && nextBestAction.type !== 'UPLOAD_RESUME' && point('resume', 'Upload a one-page resume with your projects and skills.'),
    missingFields.length > 0 && nextBestAction.type !== 'COMPLETE_PROFILE' && point('profile', `Add your ${listText(missingFields.map(([, label]) => label))} to your profile.`),
    focusRounds[0] && point('round', ROUND_PREP[focusRounds[0]], [ROUND_NAMES[focusRounds[0]]]),
    projects.length > 0 && point('projectStory', `Prepare a two-minute walkthrough of your project “${(topProject ?? projects[0]).title}”.`, [(topProject ?? projects[0]).title]),
    projects.length > 0 && focusRounds[1] && point('round2', ROUND_PREP[focusRounds[1]], [ROUND_NAMES[focusRounds[1]]]),
    point('mock', 'Do one mock interview and note the questions you struggled with.'),
  ]);

  // What they expect: from the focus job, then from what the jobs have in common.
  const asks = (focusJob?.skills ?? []).slice(0, 4).map(({ name }) => name);
  const criteria = focusJob && [
    focusJob.minimumCgpa !== null && `a CGPA of ${cgpaText(focusJob.minimumCgpa)} or more`,
    focusJob.maximumBacklogs !== null && (focusJob.maximumBacklogs === 0 ? 'no backlogs' : `at most ${plural(focusJob.maximumBacklogs, 'backlog')}`),
  ].filter(Boolean);
  const mostAsked = [...ownedSkills, ...missing].sort((a, b) => b.jobs - a.jobs || a.name.localeCompare(b.name)).slice(0, 3);
  const expectations = take([
    focusRounds.length > 0 && { key: 'rounds', fixed: true, names: [], text: `The selection process for ${jobName(focusJob)} is ${focusRounds.map(roundLabel).join(' → ')}.` },
    focusJob && averageCgpa !== null && selected >= MIN_GROUP && point('selected', `The ${selected} students ${focusJob.company} selected before had an average CGPA of ${cgpaText(averageCgpa)}.`, [focusJob.company]),
    focusJob && (asks.length > 0 || criteria.length > 0) && point('criteria', `${jobName(focusJob)} looks for ${listText([...asks, ...criteria])}.`, [...jobNames(focusJob), ...asks]),
    total > 1 && mostAsked.length > 0 && point('mostAsked', `Active jobs for your department and batch ask most often for ${listText(mostAsked.map(({ name, jobs: count }) => `${name} (${plural(count, 'job')})`))}.`, mostAsked.map(({ name }) => name)),
  ]);

  return {
    eligibility,
    skillImprovement,
    missingSkills,
    nextBestAction,
    sections: { strengths, negatives, risks, improvements, todo, expectations },
  };
};

// Groups of other students are summarised only from MIN_GROUP people up.
export const summariseReviews = (rounds) => {
  const named = rounds.filter((round) => ROUND_NAMES[round]);
  if (named.length < MIN_GROUP) return null;
  const counts = new Map();
  for (const round of named) counts.set(round, (counts.get(round) ?? 0) + 1);
  const [[round, count]] = [...counts].sort((a, b) => b[1] - a[1]);
  return { round, share: Math.round((count / named.length) * 100) };
};

export const daysBetween = (from, to) => Math.round((to.getTime() - from.getTime()) / DAY_MS);
