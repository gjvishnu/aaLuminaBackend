import { Router } from 'express';
import {
  createCompany,
  deleteCompany,
  getCompanies,
  updateCompany,
} from '../controllers/companyController.js';
import { getCompanyReviews, saveCompanyReview } from '../controllers/companyReviewController.js';
import { authorizeRoles, requireAuth } from '../middleware/auth.js';
import { validateBody, validateParams, validateQuery } from '../middleware/validate.js';
import {
  companyReviewBodySchema,
  companyReviewListQuerySchema,
  companyReviewParamsSchema,
} from '../validators/companyReviewValidator.js';

const router = Router();

router.use(requireAuth);
router.get('/', getCompanies);
router.post('/', authorizeRoles('ADMIN', 'PLACEMENT_OFFICER'), createCompany);
router.put('/:id', authorizeRoles('ADMIN', 'PLACEMENT_OFFICER'), updateCompany);
router.delete('/:id', authorizeRoles('ADMIN', 'PLACEMENT_OFFICER'), deleteCompany);

// Student reviews of a company (Job Details screen). Anyone logged in can read them;
// only students who applied for one of the company's jobs can write one.
router.get(
  '/:companyId/reviews',
  validateParams(companyReviewParamsSchema),
  validateQuery(companyReviewListQuerySchema),
  getCompanyReviews,
);
router.post(
  '/:companyId/reviews',
  authorizeRoles('STUDENT'),
  validateParams(companyReviewParamsSchema),
  validateBody(companyReviewBodySchema),
  saveCompanyReview,
);

export default router;
