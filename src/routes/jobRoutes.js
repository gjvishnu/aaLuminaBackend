import { Router } from 'express';
import { getJob, getJobs } from '../controllers/jobController.js';
import { getJobAiInsights } from '../controllers/jobAiInsightsController.js';
import { getJobMatch } from '../controllers/jobMatchController.js';
import { authorizeRoles, requireAuth } from '../middleware/auth.js';
import { validateParams, validateQuery } from '../middleware/validate.js';
import {
  jobDetailQuerySchema,
  jobInsightsQuerySchema,
  jobListQuerySchema,
  jobParamsSchema,
} from '../validators/jobValidator.js';

const router = Router();

router.use(requireAuth, authorizeRoles('ADMIN', 'PLACEMENT_OFFICER', 'STUDENT'));

router.get('/', validateQuery(jobListQuerySchema), getJobs);
// "Your Match" and "Tips Before Applying" on the Job Details screen.
router.get(
  '/:roleId/match',
  validateParams(jobParamsSchema),
  validateQuery(jobDetailQuerySchema),
  getJobMatch,
);
// "Lumina's AI Placement Insights" on the Job Details screen: strengths, weaknesses and
// things to improve, written by the local AI model from the student's and the job's data.
router.get(
  '/:roleId/insights',
  validateParams(jobParamsSchema),
  validateQuery(jobInsightsQuerySchema),
  getJobAiInsights,
);
router.get(
  '/:roleId',
  validateParams(jobParamsSchema),
  validateQuery(jobDetailQuerySchema),
  getJob,
);

export default router;
