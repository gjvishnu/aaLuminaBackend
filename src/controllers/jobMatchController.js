import prisma from '../db.js';
import { formatDate } from '../utils/formatDate.js';
import {
  detailRoleSelect,
  eligibleRoleWhere,
  handleError,
  loadStudent,
  toJob,
} from './jobController.js';

// GET /api/jobs/:roleId/match: the "Your Match" and "Tips Before Applying" cards on the
// student Job Details screen. Everything is worked out from the student's profile and the
// job's criteria; nothing is stored. Same access and eligibility rules as GET /api/jobs/:roleId.

const PROFILE_EDIT = '/profile/edit';
const MAX_TIPS = 6;

// 7 -> "7.0", 7.5 -> "7.5", 8.72 -> "8.72"
const formatCgpa = (value) => (Number.isInteger(value * 10) ? value.toFixed(1) : value.toFixed(2));

// "B.Tech" and "b tech" are the same degree.
const normalizeDegree = (value) => value.toLowerCase().replace(/[^a-z0-9]/g, '');

const listOf = (items, limit = 3) =>
  items.length <= limit
    ? items.join(', ')
    : `${items.slice(0, limit).join(', ')} and ${items.length - limit} more`;

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

const HEADLINES = {
  Excellent: 'Excellent match!',
  Great: 'Great match!',
  Good: 'Good match',
  Fair: 'Fair match',
};

// One row of the match breakdown. status: met, missing (worth fixing), or info.
const check = (key, status, text) => ({ key, status, text });

const buildChecks = (job, role, student, profile) => {
  const checks = [];
  const { minimumCgpa, maximumBacklogs, graduationYears, degrees } = job.eligibility;

  checks.push(
    minimumCgpa === null
      ? check('cgpa', 'met', 'No minimum CGPA for this job')
      : check('cgpa', 'met', `Your CGPA (${formatCgpa(student.cgpa)}) meets the minimum of ${formatCgpa(minimumCgpa)}`),
  );

  checks.push(
    maximumBacklogs === null
      ? check('backlogs', 'met', 'No backlog limit for this job')
      : check(
          'backlogs',
          'met',
          `You have ${plural(student.backlogs, 'backlog')} (up to ${maximumBacklogs} allowed)`,
        ),
  );

  checks.push(
    role.departments.length === 0
      ? check('department', 'met', 'Open to all departments')
      : check('department', 'met', `Your department (${profile.department?.name ?? 'not set'}) is eligible`),
  );

  checks.push(
    graduationYears.length === 0
      ? check('batch', 'met', 'Open to all batches')
      : check('batch', 'met', `Your batch (${student.batch}) is eligible`),
  );

  // Degree is not used to hide jobs (same as the Jobs screen), so a mismatch is a warning.
  if (degrees.length > 0) {
    const degree = profile.degree?.degreeName ?? null;
    if (!degree) {
      checks.push(check('degree', 'info', `Add your degree to your profile (this job is for ${degrees.join(', ')})`));
    } else if (degrees.some((name) => normalizeDegree(name) === normalizeDegree(degree))) {
      checks.push(check('degree', 'met', `Your degree (${degree}) is eligible`));
    } else {
      checks.push(check('degree', 'missing', `This job is for ${degrees.join(', ')}; your degree is ${degree}`));
    }
  }

  const { matchedSkills, totalSkills } = job.match;
  const missing = job.skills.filter((skill) => !skill.matched).map((skill) => skill.skill);
  if (totalSkills === 0) {
    checks.push(check('skills', 'met', 'No specific skills required'));
  } else {
    checks.push(check('skills', 'met', `You have ${matchedSkills} of ${plural(totalSkills, 'required skill')}`));
    if (missing.length > 0) {
      checks.push(check('missingSkills', 'missing', `Missing ${plural(missing.length, 'skill')}: ${listOf(missing)}`));
    }
  }

  return checks;
};

const ROUND_TIPS = {
  ONLINE_ASSESSMENT: () => 'Practise timed online tests for the online assessment.',
  APTITUDE_TEST: () => 'Practise quantitative, logical and verbal aptitude questions.',
  TECHNICAL_TEST: () => 'Revise your core subjects for the technical test.',
  CODING_ROUND: () => 'Practise data structures and algorithm problems for the coding round.',
  GROUP_DISCUSSION: () => 'Practise group discussions on current topics.',
  TECHNICAL_INTERVIEW: (skills) =>
    skills.length > 0
      ? `Revise ${listOf(skills)} for the technical interview.`
      : 'Revise your core subjects for the technical interview.',
  HR_INTERVIEW: () => 'Be ready to talk about your projects, strengths and goals in the HR interview.',
  MANAGERIAL_INTERVIEW: () => 'Prepare examples of teamwork and problem solving for the managerial interview.',
  CASE_STUDY: () => 'Practise breaking down business problems for the case study.',
};

const tip = (key, text, action = null) => ({ key, text, action });

// Also used by GET /api/jobs/:roleId/insights, where the AI model rewrites the wording.
export const buildTips = (job, role, profile) => {
  const tips = [];

  if (job.application) {
    tips.push(tip('applied', `You applied on ${formatDate(new Date(job.application.appliedAt))}. Prepare for the selection rounds.`));
  } else if (job.daysLeft !== null && job.daysLeft <= 7) {
    tips.push(
      tip(
        'deadline',
        job.daysLeft === 0
          ? 'Registration closes today. Apply now.'
          : `Registration closes in ${plural(job.daysLeft, 'day')}. Apply soon.`,
      ),
    );
  }

  const missing = job.skills.filter((skill) => !skill.matched).map((skill) => skill.skill);
  if (missing.length > 0) {
    tips.push(
      tip(
        'missingSkills',
        `Learn and add ${listOf(missing)} to raise your match from ${job.match.percentage}% to 100%.`,
        { label: 'Add skills', to: `${PROFILE_EDIT}?add=skills` },
      ),
    );
  }

  if (!profile.resume) {
    tips.push(tip('resume', 'Upload your resume. It is shared with the recruiter when you apply.', { label: 'Upload resume', to: PROFILE_EDIT }));
  }
  if (profile._count.projects === 0) {
    tips.push(tip('projects', 'Add a project that shows your skills.', { label: 'Add project', to: `${PROFILE_EDIT}?add=projects` }));
  }
  if (profile._count.internships === 0) {
    tips.push(tip('internships', 'Add any internship experience you have.', { label: 'Add internship', to: `${PROFILE_EDIT}?add=internships` }));
  }

  // Preparation for the job's own rounds, in order, up to two.
  const skills = job.skills.map((skill) => skill.skill);
  const rounds = [...new Set(role.selectionProcesses)].filter((round) => ROUND_TIPS[round]).slice(0, 2);
  for (const round of rounds) tips.push(tip(`round:${round}`, ROUND_TIPS[round](skills)));

  return tips.slice(0, MAX_TIPS);
};

export const getJobMatch = async (req, res) => {
  try {
    const { studentId } = req.validatedQuery;
    const student = await loadStudent(studentId, req.user);

    const role = await prisma.driveRole.findFirst({
      where: { id: req.params.roleId, ...eligibleRoleWhere(student) },
      select: detailRoleSelect,
    });
    const job = role && toJob(role, student, { detail: true });
    if (!job) {
      return res.status(404).json({ message: 'Job not found or student is not eligible' });
    }

    const profile = await prisma.student.findUnique({
      where: { id: student.id },
      select: {
        department: { select: { name: true } },
        degree: { select: { degreeName: true } },
        resume: { select: { id: true } },
        _count: { select: { projects: true, internships: true } },
      },
    });

    const missingSkills = job.skills.filter((skill) => !skill.matched).map(({ id, skill }) => ({ id, skill }));

    return res.status(200).json({
      roleId: job.id,
      match: {
        percentage: job.match.percentage,
        label: job.match.label,
        headline: HEADLINES[job.match.label],
        message:
          missingSkills.length === 0
            ? 'You meet every requirement for this job.'
            : `Add ${plural(missingSkills.length, 'more skill')} to reach 100%.`,
        matchedSkills: job.match.matchedSkills,
        totalSkills: job.match.totalSkills,
        missingSkills,
        checks: buildChecks(job, role, student, profile),
        improveAction: missingSkills.length > 0 ? { label: 'Improve your match', to: `${PROFILE_EDIT}?add=skills` } : null,
      },
      tips: buildTips(job, role, profile),
    });
  } catch (error) {
    return handleError(res, error, 'fetch job match');
  }
};
