import { Router } from 'express';
import {
  getRecommendationFilters,
  getRecommendations,
  getRoleRecommendationStudent,
  getRoleRecommendationStudents,
} from '../controllers/recommendationController.js';
import { authorizeRoles, requireAuth } from '../middleware/auth.js';
import { validateParams, validateQuery } from '../middleware/validate.js';
import {
  recommendationQuerySchema,
  roleParamsSchema,
  roleStudentParamsSchema,
  roleStudentsQuerySchema,
} from '../validators/recommendationValidator.js';

const router = Router();

router.use(requireAuth, authorizeRoles('ADMIN', 'PLACEMENT_OFFICER'));

router.get('/', validateQuery(recommendationQuerySchema), getRecommendations);
router.get('/filters', getRecommendationFilters);
router.get(
  '/roles/:roleId/students',
  validateParams(roleParamsSchema),
  validateQuery(roleStudentsQuerySchema),
  getRoleRecommendationStudents,
);
router.get(
  '/roles/:roleId/students/:studentId',
  validateParams(roleStudentParamsSchema),
  getRoleRecommendationStudent,
);

export default router;
