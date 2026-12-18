import { Router } from 'express';
import {
  createApplication,
  getApplications,
  updateApplication,
  updateApplicationStatuses,
  withdrawApplication,
} from '../controllers/applicationController.js';
import { authorizeRoles, requireAuth } from '../middleware/auth.js';
import { validateBody, validateParams, validateQuery } from '../middleware/validate.js';
import {
  applicationListQuerySchema,
  applicationParamsSchema,
  createApplicationSchema,
  updateApplicationSchema,
  updateApplicationStatusesSchema,
} from '../validators/applicationValidator.js';

const router = Router();

router.use(requireAuth, authorizeRoles('ADMIN', 'PLACEMENT_OFFICER', 'STUDENT'));

router.get('/', validateQuery(applicationListQuerySchema), getApplications);
router.post('/', validateBody(createApplicationSchema), createApplication);
// Registered before /:id so "status" is not read as an id.
router.patch(
  '/status',
  authorizeRoles('ADMIN', 'PLACEMENT_OFFICER'),
  validateBody(updateApplicationStatusesSchema),
  updateApplicationStatuses,
);
// A student withdraws their own application.
router.patch(
  '/:id/withdraw',
  authorizeRoles('STUDENT'),
  validateParams(applicationParamsSchema),
  withdrawApplication,
);
router.patch(
  '/:id',
  authorizeRoles('ADMIN', 'PLACEMENT_OFFICER'),
  validateParams(applicationParamsSchema),
  validateBody(updateApplicationSchema),
  updateApplication,
);

export default router;
