import prisma from '../db.js';

// What a recruiter can see. Every recruiter query is limited to their own company:
// - drives: the company's drives, except drafts (a draft is not posted yet);
// - applications: those to those drives' roles, except withdrawn ones (the student took
//   the application back, so it is no longer shared with the company).

export const RECRUITER_STATUS_OPTIONS = ['SHORTLISTED', 'SELECTED', 'REJECTED'];

export const recruiterDriveWhere = (companyId) => ({ companyId, status: { not: 'DRAFT' } });

export const recruiterRoleWhere = (companyId) => ({ drive: recruiterDriveWhere(companyId) });

export const recruiterApplicationWhere = (companyId) => ({
  status: { not: 'WITHDRAWN' },
  driveRole: recruiterRoleWhere(companyId),
});

export const recruiterProfileSelect = {
  id: true,
  name: true,
  company: { select: { id: true, name: true, location: true, website: true, status: true } },
};

export const loadRecruiterProfile = (userUuid) =>
  prisma.recruiter.findUnique({ where: { userUuid }, select: recruiterProfileSelect });

// Loads the signed-in recruiter's profile into req.recruiter. A recruiter account that is
// not linked to a company cannot see anything.
export const requireRecruiterProfile = async (req, res, next) => {
  try {
    const recruiter = await loadRecruiterProfile(req.user.userUuid);
    if (!recruiter) {
      return res.status(403).json({
        message: 'Your recruiter account is not linked to a company. Please contact the administrator.',
      });
    }
    req.recruiter = recruiter;
    return next();
  } catch (error) {
    console.error('Failed to load recruiter profile:', error.message);
    return res.status(500).json({ message: 'Failed to load your recruiter profile' });
  }
};

// True when the role belongs to one of the recruiter's company's posted drives.
export const recruiterCanReadRole = async (userUuid, driveId, roleId) => {
  const recruiter = await prisma.recruiter.findUnique({ where: { userUuid }, select: { companyId: true } });
  if (!recruiter) return false;
  const role = await prisma.driveRole.findFirst({
    where: { id: roleId, driveId, ...recruiterRoleWhere(recruiter.companyId) },
    select: { id: true },
  });
  return Boolean(role);
};
