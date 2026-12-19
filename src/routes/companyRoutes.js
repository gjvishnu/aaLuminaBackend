import { Router } from 'express';
import {
  createCompany,
  deleteCompany,
  getCompanies,
  updateCompany,
} from '../controllers/companyController.js';
import { getCompanyReviews, saveCompanyReview } from '../controllers/companyReviewController.js';
import { getCompanyReviewInsights } from '../controllers/companyReviewInsightsController.js';
import { authorizeRoles, requireAuth } from '../middleware/auth.js';
import { validateBody, validateParams, validateQuery } from '../middleware/validate.js';
import {
  companyReviewBodySchema,
  companyReviewInsightsQuerySchema,
  companyReviewListQuerySchema,
  companyReviewParamsSchema,
} from '../validators/companyReviewValidator.js';

const router = Router();

router.use(requireAuth);

// Not recruiters: a recruiter sees only their own company (through /api/recruiter).
const notRecruiters = authorizeRoles('ADMIN', 'PLACEMENT_OFFICER', 'STUDENT');

router.get('/', notRecruiters, getCompanies);
router.post('/', authorizeRoles('ADMIN', 'PLACEMENT_OFFICER'), createCompany);
router.put('/:id', authorizeRoles('ADMIN', 'PLACEMENT_OFFICER'), updateCompany);
router.delete('/:id', authorizeRoles('ADMIN', 'PLACEMENT_OFFICER'), deleteCompany);

// Student reviews of a company (written from the Applications screen, shown on Job Details).
// Students, placement officers and admins can read them; only students who applied for one of the company's jobs
// can write one.
router.get(
  '/:companyId/reviews',
  notRecruiters,
  validateParams(companyReviewParamsSchema),
  validateQuery(companyReviewListQuerySchema),
  getCompanyReviews,
);
// "What past drives tell us": counts from the reviews, summarised by the local AI model.
router.get(
  '/:companyId/reviews/insights',
  notRecruiters,
  validateParams(companyReviewParamsSchema),
  validateQuery(companyReviewInsightsQuerySchema),
  getCompanyReviewInsights,
);
router.post(
  '/:companyId/reviews',
  authorizeRoles('STUDENT'),
  validateParams(companyReviewParamsSchema),
  validateBody(companyReviewBodySchema),
  saveCompanyReview,
);

export default router;
