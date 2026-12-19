import prisma from '../db.js';
import { applicationStatuses } from '../validators/applicationValidator.js';
import { queueApplicationNotifications } from '../utils/notifications.js';
import {
  eligibleRoleWhere,
  handleError,
  listRoleSelect,
  loadStudent,
  toJob,
} from './jobController.js';

const applicationSelect = {
  id: true,
  status: true,
  currentRound: true,
  rejectionReason: true,
  appliedAt: true,
  updatedAt: true,
  // selectionProcesses: the rounds a review of this job can name as the toughest.
  driveRole: { select: { ...listRoleSelect, selectionProcesses: true } },
};

// The student's review of each company, by company id (Applications screen: Add / Edit review).
const loadCompanyReviews = async (studentId, applications) => {
  const companyIds = [...new Set(applications.map(({ driveRole }) => driveRole.drive.company.id))];
  if (companyIds.length === 0) return new Map();
  const reviews = await prisma.companyReview.findMany({
    where: { studentId, companyId: { in: companyIds } },
    select: {
      id: true,
      companyId: true,
      driveRoleId: true,
      rating: true,
      comment: true,
      toughestRound: true,
      difficulty: true,
      advice: true,
      anonymous: true,
      updatedAt: true,
    },
  });
  return new Map(reviews.map(({ companyId, ...review }) => [companyId, review]));
};

// Applications stay visible even if the student no longer matches the job's skills,
// so the job is built without the skill-match requirement.
// `reviews` (optional): the student's company reviews, from loadCompanyReviews.
const formatApplication = (application, student, reviews = null) => {
  const { application: _ignored, ...job } = toJob(application.driveRole, student, {
    requireSkillMatch: false,
  });

  return {
    id: application.id,
    status: application.status,
    currentRound: application.currentRound,
    rejectionReason: application.rejectionReason,
    appliedAt: application.appliedAt,
    updatedAt: application.updatedAt,
    job: { ...job, selectionProcesses: application.driveRole.selectionProcesses ?? [] },
    ...(reviews && { companyReview: reviews.get(application.driveRole.drive.company.id) ?? null }),
  };
};

// The rejection reason rules, shared by both update APIs. Returns the fields to save,
// or { error } when the request mixes a reason with a status other than REJECTED.
// currentStatuses: the applications' statuses before the update.
export const rejectionReasonUpdate = ({ status, rejectionReason }, currentStatuses) => {
  if (status !== undefined && status !== 'REJECTED') {
    if (rejectionReason) return { error: 'A rejection reason can only be given with status REJECTED' };
    // Moving away from REJECTED drops the old reason.
    return { data: { rejectionReason: null } };
  }
  if (rejectionReason === undefined) return { data: {} };
  if (status === undefined && currentStatuses.some((current) => current !== 'REJECTED')) {
    return { error: 'A rejection reason can only be set on rejected applications' };
  }
  return { data: { rejectionReason } };
};

// Admins and placement officers update an application's status and/or selection round.
// currentRound must be one of the role's rounds (1 to the number of selectionProcesses).
export const updateApplication = async (req, res) => {
  try {
    const { id } = req.params;
    const { status, currentRound, rejectionReason } = req.body;

    const existing = await prisma.jobApplication.findUnique({
      where: { id },
      select: { status: true, driveRole: { select: { selectionProcesses: true } } },
    });

    if (!existing) {
      return res.status(404).json({ message: 'Application not found' });
    }

    const rounds = existing.driveRole.selectionProcesses.length;
    if (currentRound !== undefined && currentRound !== null && currentRound > rounds) {
      return res.status(400).json({
        message:
          rounds === 0
            ? 'This job role has no selection rounds, so currentRound must be null'
            : `currentRound must be between 1 and ${rounds} for this job role`,
      });
    }

    const reasonUpdate = rejectionReasonUpdate({ status, rejectionReason }, [existing.status]);
    if (reasonUpdate.error) return res.status(400).json({ message: reasonUpdate.error });

    const data = { ...reasonUpdate.data };
    if (status !== undefined) data.status = status;
    if (currentRound !== undefined) data.currentRound = currentRound;

    const application = await prisma.jobApplication.update({
      where: { id },
      data,
      select: {
        id: true,
        status: true,
        currentRound: true,
        rejectionReason: true,
        appliedAt: true,
        updatedAt: true,
        studentId: true,
        driveRoleId: true,
      },
    });

    if (application.status !== existing.status) queueApplicationNotifications([application.id]);
    return res.status(200).json(application);
  } catch (error) {
    return handleError(res, error, 'update application');
  }
};

// A student may withdraw their own application while it is still in progress.
export const WITHDRAWABLE_STATUSES = ['APPLIED', 'SHORTLISTED', 'INTERVIEW'];

// A student withdraws one of their own applications. Final; they cannot apply to that job again.
export const withdrawApplication = async (req, res) => {
  try {
    const { id } = req.params;
    const existing = await prisma.jobApplication.findUnique({
      where: { id },
      select: { status: true, student: { select: { userUuid: true, status: true } } },
    });

    // Someone else's application is reported as missing, so ids cannot be probed.
    if (!existing || existing.student.userUuid !== req.user.userUuid) {
      return res.status(404).json({ message: 'Application not found' });
    }
    if (existing.student.status !== 'ACTIVE') {
      return res.status(403).json({ message: 'Student is inactive' });
    }
    if (existing.status === 'WITHDRAWN') {
      return res.status(409).json({ message: 'This application is already withdrawn' });
    }
    if (!WITHDRAWABLE_STATUSES.includes(existing.status)) {
      return res.status(409).json({
        message: `This application is already ${existing.status === 'SELECTED' ? 'selected' : 'rejected'}, so it cannot be withdrawn`,
      });
    }

    // The status is checked again in the update, in case an officer changed it meanwhile.
    const { count } = await prisma.jobApplication.updateMany({
      where: { id, status: { in: WITHDRAWABLE_STATUSES } },
      data: { status: 'WITHDRAWN', currentRound: null, rejectionReason: null },
    });
    if (count === 0) {
      return res.status(409).json({ message: 'This application changed and can no longer be withdrawn' });
    }

    const application = await prisma.jobApplication.findUnique({
      where: { id },
      select: { id: true, status: true, appliedAt: true, updatedAt: true, driveRoleId: true },
    });
    queueApplicationNotifications([id]);
    return res.status(200).json(application);
  } catch (error) {
    return handleError(res, error, 'withdraw application');
  }
};

export const getApplications = async (req, res) => {
  try {
    const { studentId, status, search, page, pageSize } = req.validatedQuery;
    const student = await loadStudent(studentId, req.user);

    const where = { studentId };
    if (status) where.status = status;

    if (search) {
      const contains = { contains: search, mode: 'insensitive' };
      where.driveRole = {
        OR: [
          { jobRole: contains },
          { jobLocation: contains },
          { drive: { company: { name: contains } } },
        ],
      };
    }

    const [total, applications, groupedCounts, profile] = await prisma.$transaction([
      prisma.jobApplication.count({ where }),
      prisma.jobApplication.findMany({
        where,
        select: applicationSelect,
        orderBy: { appliedAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.jobApplication.groupBy({
        by: ['status'],
        where: { studentId },
        _count: { _all: true },
        orderBy: { status: 'asc' },
      }),
      // For the student header on the officer's "Application Details" screen.
      prisma.student.findUnique({
        where: { id: studentId },
        select: {
          id: true,
          name: true,
          registrationNumber: true,
          batch: true,
          semester: true,
          user: { select: { email: true } },
          department: { select: { id: true, name: true } },
          degree: { select: { id: true, degreeName: true } },
        },
      }),
    ]);

    const companyReviews = await loadCompanyReviews(studentId, applications);
    const statusCounts = Object.fromEntries(applicationStatuses.map((value) => [value, 0]));
    for (const group of groupedCounts) {
      statusCounts[group.status] = group._count._all;
    }

    return res.status(200).json({
      student: {
        id: profile.id,
        name: profile.name,
        email: profile.user.email,
        registrationNumber: profile.registrationNumber,
        department: profile.department,
        degree: profile.degree,
        batch: profile.batch,
        semester: profile.semester,
      },
      data: applications.map((application) => formatApplication(application, student, companyReviews)),
      pagination: {
        page,
        pageSize,
        total,
        totalPages: Math.ceil(total / pageSize),
      },
      statusCounts: {
        ALL: Object.values(statusCounts).reduce((sum, count) => sum + count, 0),
        ...statusCounts,
      },
    });
  } catch (error) {
    return handleError(res, error, 'fetch applications');
  }
};

export const createApplication = async (req, res) => {
  try {
    const { studentId, roleId } = req.body;
    const student = await loadStudent(studentId, req.user);

    const roleExists = await prisma.driveRole.findUnique({
      where: { id: roleId },
      select: { id: true },
    });

    if (!roleExists) {
      return res.status(404).json({ message: 'Job not found' });
    }

    if (student.applicationsByRoleId.has(roleId)) {
      return res.status(409).json({ message: 'You have already applied for this job' });
    }

    // Same rules as the Jobs screen: a student can only apply to a job they can see.
    const role = await prisma.driveRole.findFirst({
      where: { id: roleId, ...eligibleRoleWhere(student) },
      select: listRoleSelect,
    });

    if (!role || !toJob(role, student)) {
      return res.status(400).json({
        message: 'You are not eligible for this job, or applications for it are closed',
      });
    }

    const application = await prisma.jobApplication.create({
      data: { studentId, driveRoleId: roleId },
      select: applicationSelect,
    });

    queueApplicationNotifications([application.id]);
    return res.status(201).json(formatApplication(application, student));
  } catch (error) {
    if (error.code === 'P2002') {
      return res.status(409).json({ message: 'You have already applied for this job' });
    }

    return handleError(res, error, 'apply for job');
  }
};

// Admins and placement officers set the status (and optionally the round) of several
// applications at once: all or nothing.
export const updateApplicationStatuses = async (req, res) => {
  try {
    const { applicationIds, status, currentRound, rejectionReason } = req.body;
    const ids = [...new Set(applicationIds)];

    const existing = await prisma.jobApplication.findMany({
      where: { id: { in: ids } },
      select: { id: true, status: true, driveRole: { select: { jobRole: true, selectionProcesses: true } } },
    });

    const missing = ids.filter((id) => !existing.some((application) => application.id === id));
    if (missing.length > 0) {
      return res.status(404).json({ message: 'Some applications were not found', missingApplicationIds: missing });
    }

    if (currentRound !== undefined && currentRound !== null) {
      const tooHigh = existing.filter(({ driveRole }) => currentRound > driveRole.selectionProcesses.length);
      if (tooHigh.length > 0) {
        return res.status(400).json({
          message: `Round ${currentRound} does not exist for: ${[...new Set(tooHigh.map(({ driveRole }) => driveRole.jobRole))].join(', ')}`,
          invalidApplicationIds: tooHigh.map(({ id }) => id),
        });
      }
    }

    const reasonUpdate = rejectionReasonUpdate({ status, rejectionReason }, existing.map((application) => application.status));
    if (reasonUpdate.error) return res.status(400).json({ message: reasonUpdate.error });

    const data = { ...reasonUpdate.data };
    if (status !== undefined) data.status = status;
    if (currentRound !== undefined) data.currentRound = currentRound;

    const applications = await prisma.$transaction(async (tx) => {
      await tx.jobApplication.updateMany({ where: { id: { in: ids } }, data });
      return tx.jobApplication.findMany({
        where: { id: { in: ids } },
        select: { id: true, status: true, currentRound: true, rejectionReason: true, updatedAt: true },
      });
    });

    // Only applications whose status actually changed (a round-only update sends nothing).
    if (status !== undefined) {
      queueApplicationNotifications(existing.filter((application) => application.status !== status).map(({ id }) => id));
    }
    return res.status(200).json({
      message: `Updated ${applications.length} application${applications.length === 1 ? '' : 's'}`,
      updated: applications.length,
      applications,
    });
  } catch (error) {
    return handleError(res, error, 'update applications');
  }
};
