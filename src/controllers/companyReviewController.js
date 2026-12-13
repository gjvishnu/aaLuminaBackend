import prisma from '../db.js';

// Student reviews of companies: the "Reviews from Students" card on the student Job
// Details screen. A student can review a company once they have applied for one of its jobs.

const reviewSelect = {
  id: true,
  rating: true,
  comment: true,
  anonymous: true,
  createdAt: true,
  updatedAt: true,
  student: { select: { id: true, name: true } },
};

const formatReview = (review, viewerStudentId) => ({
  id: review.id,
  rating: review.rating,
  comment: review.comment,
  author: review.anonymous ? 'Anonymous' : review.student.name?.trim() || 'A student',
  anonymous: review.anonymous,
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
      data: reviews.map((review) => formatReview(review, viewerStudentId)),
      pagination: { page, pageSize, total: count, totalPages: Math.ceil(count / pageSize) },
      // Students only: whether they can post a review, and the one they already posted.
      viewer: viewerStudentId
        ? { canReview: applied, myReview: myReview ? formatReview(myReview, viewerStudentId) : null }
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
    const { rating, comment, anonymous } = req.body;

    const studentId = await findStudentId(req.user);
    if (!studentId) {
      return res.status(404).json({ message: 'Complete your student profile before writing a review.' });
    }

    const company = await prisma.company.findUnique({ where: { id: companyId }, select: { id: true } });
    if (!company) return res.status(404).json({ message: 'Company not found' });

    if (!(await hasAppliedToCompany(studentId, companyId))) {
      return res.status(403).json({ message: 'You can review a company after applying for one of its jobs.' });
    }

    const existing = await prisma.companyReview.findUnique({
      where: { companyId_studentId: { companyId, studentId } },
      select: { id: true },
    });

    const review = await prisma.companyReview.upsert({
      where: { companyId_studentId: { companyId, studentId } },
      create: { companyId, studentId, rating, comment, anonymous },
      update: { rating, comment, anonymous },
      select: reviewSelect,
    });

    return res.status(existing ? 200 : 201).json(formatReview(review, studentId));
  } catch (error) {
    console.error('Failed to save company review:', error.message);
    return res.status(500).json({ message: 'Failed to save your review' });
  }
};
