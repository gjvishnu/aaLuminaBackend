import prisma from '../db.js';
import { roundLabel } from '../utils/selectionRounds.js';

// Student reviews of companies. Written from the student Applications screen; shown in
// "Reviews from Students" on the student Job Details screen and summarised in "What past
// drives tell us" (companyReviewInsightsController.js). A student can review a company once
// they have applied for one of its jobs; the review names that job, the round they found
// toughest, how hard it was, and their advice.

export const reviewSelect = {
  id: true,
  rating: true,
  comment: true,
  toughestRound: true,
  difficulty: true,
  advice: true,
  anonymous: true,
  createdAt: true,
  updatedAt: true,
  driveRoleId: true,
  driveRole: { select: { jobRole: true } },
  student: { select: { id: true, name: true, department: { select: { name: true } } } },
};

// What happened to the student's application for the reviewed job, for readers.
export const OUTCOME_LABELS = {
  SELECTED: 'Got the offer',
  REJECTED: 'Not selected',
  INTERVIEW: 'In interviews',
  SHORTLISTED: 'Shortlisted',
  APPLIED: 'Applied',
  WITHDRAWN: 'Withdrew',
};

// The status of each review's application, by review id (null without a job, or when the
// application was deleted).
export const loadOutcomes = async (reviews) => {
  const pairs = reviews.filter(({ driveRoleId }) => driveRoleId);
  if (pairs.length === 0) return new Map();
  const applications = await prisma.jobApplication.findMany({
    where: { OR: pairs.map(({ student, driveRoleId }) => ({ studentId: student.id, driveRoleId })) },
    select: { studentId: true, driveRoleId: true, status: true },
  });
  const statusOf = new Map(applications.map((application) => [`${application.studentId}:${application.driveRoleId}`, application.status]));
  return new Map(reviews.map((review) => [review.id, statusOf.get(`${review.student.id}:${review.driveRoleId}`) ?? null]));
};

const formatReview = (review, viewerStudentId, outcome = null) => ({
  id: review.id,
  rating: review.rating,
  comment: review.comment,
  // An anonymous review shows neither the name nor the department.
  author: review.anonymous ? 'Anonymous student' : review.student.name?.trim() || 'A student',
  department: review.anonymous ? null : review.student.department?.name ?? null,
  anonymous: review.anonymous,
  driveRoleId: review.driveRoleId,
  jobRole: review.driveRole?.jobRole ?? null,
  toughestRound: review.toughestRound ? { key: review.toughestRound, label: roundLabel(review.toughestRound) } : null,
  difficulty: review.difficulty,
  advice: review.advice,
  outcome: outcome ? { status: outcome, label: OUTCOME_LABELS[outcome] } : null,
  mine: viewerStudentId !== null && review.student.id === viewerStudentId,
  createdAt: review.createdAt,
  updatedAt: review.updatedAt,
});

const findStudentId = async (user) => {
  if (user.role !== 'STUDENT') return null;
  const student = await prisma.student.findUnique({ where: { userUuid: user.userUuid }, select: { id: true } });
  return student?.id ?? null;
};

const hasAppliedToCompany = (studentId, companyId) =>
  prisma.jobApplication.count({ where: { studentId, driveRole: { drive: { companyId } } } }).then((count) => count > 0);

// GET /api/companies/:companyId/reviews
export const getCompanyReviews = async (req, res) => {
  try {
    const { companyId } = req.params;
    const { page, pageSize } = req.validatedQuery;

    const company = await prisma.company.findUnique({ where: { id: companyId }, select: { id: true, name: true } });
    if (!company) return res.status(404).json({ message: 'Company not found' });

    const viewerStudentId = await findStudentId(req.user);
    const where = { companyId };

    const [stats, byRating, reviews, myReview, applied] = await Promise.all([
      prisma.companyReview.aggregate({ where, _avg: { rating: true }, _count: { _all: true } }),
      prisma.companyReview.groupBy({ by: ['rating'], where, _count: { _all: true } }),
      prisma.companyReview.findMany({
        where,
        // Reviews with a comment first, newest first.
        orderBy: [{ comment: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: reviewSelect,
      }),
      viewerStudentId
        ? prisma.companyReview.findUnique({
            where: { companyId_studentId: { companyId, studentId: viewerStudentId } },
            select: reviewSelect,
          })
        : null,
      viewerStudentId ? hasAppliedToCompany(viewerStudentId, companyId) : false,
    ]);

    const outcomes = await loadOutcomes(myReview ? [...reviews, myReview] : reviews);
    const count = stats._count._all;
    const distribution = Object.fromEntries(
      [5, 4, 3, 2, 1].map((rating) => [rating, byRating.find((row) => row.rating === rating)?._count._all ?? 0]),
    );

    return res.status(200).json({
      company,
      summary: {
        count,
        // One decimal place, e.g. 4.2; null when there are no reviews.
        averageRating: count === 0 ? null : Math.round(stats._avg.rating * 10) / 10,
        distribution,
      },
      data: reviews.map((review) => formatReview(review, viewerStudentId, outcomes.get(review.id))),
      pagination: { page, pageSize, total: count, totalPages: Math.ceil(count / pageSize) },
      // Students only: whether they can post a review, and the one they already posted.
      viewer: viewerStudentId
        ? {
            canReview: applied,
            myReview: myReview ? formatReview(myReview, viewerStudentId, outcomes.get(myReview.id)) : null,
          }
        : null,
    });
  } catch (error) {
    console.error('Failed to fetch company reviews:', error.message);
    return res.status(500).json({ message: 'Failed to fetch company reviews' });
  }
};

// POST /api/companies/:companyId/reviews (students). Creates the student's review, or
// replaces it if they already reviewed this company.
export const saveCompanyReview = async (req, res) => {
  try {
    const { companyId } = req.params;
    const { rating, comment, driveRoleId, toughestRound, difficulty, advice, anonymous } = req.body;

    const studentId = await findStudentId(req.user);
    if (!studentId) {
      return res.status(404).json({ message: 'Complete your student profile before writing a review.' });
    }

    const company = await prisma.company.findUnique({ where: { id: companyId }, select: { id: true } });
    if (!company) return res.status(404).json({ message: 'Company not found' });

    if (!(await hasAppliedToCompany(studentId, companyId))) {
      return res.status(403).json({ message: 'You can review a company after applying for one of its jobs.' });
    }

    // The job must be one the student applied to at this company, and the toughest round
    // one of that job's rounds.
    if (driveRoleId) {
      const application = await prisma.jobApplication.findFirst({
        where: { studentId, driveRoleId, driveRole: { drive: { companyId } } },
        select: { driveRole: { select: { selectionProcesses: true } } },
      });
      if (!application) {
        return res.status(400).json({ message: 'driveRoleId must be a job you applied to at this company' });
      }
      const rounds = application.driveRole.selectionProcesses;
      if (toughestRound && rounds.length > 0 && !rounds.includes(toughestRound)) {
        return res.status(400).json({ message: 'toughestRound must be one of the job\'s selection rounds' });
      }
    }

    const existing = await prisma.companyReview.findUnique({
      where: { companyId_studentId: { companyId, studentId } },
      select: { id: true },
    });

    const data = { rating, comment, driveRoleId, toughestRound, difficulty, advice, anonymous };
    const review = await prisma.companyReview.upsert({
      where: { companyId_studentId: { companyId, studentId } },
      create: { companyId, studentId, ...data },
      update: data,
      select: reviewSelect,
    });

    const outcomes = await loadOutcomes([review]);
    return res.status(existing ? 200 : 201).json(formatReview(review, studentId, outcomes.get(review.id)));
  } catch (error) {
    console.error('Failed to save company review:', error.message);
    return res.status(500).json({ message: 'Failed to save your review' });
  }
};
