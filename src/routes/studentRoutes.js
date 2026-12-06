import { Router } from 'express';
import {
  createStudent,
  deleteStudent,
  getStudentFilterOptions,
  getStudentProfile,
  getStudents,
  updateStudent,
} from '../controllers/studentController.js';
import { getStudentDashboard } from '../controllers/dashboardController.js';
import { getStudentAiInsights } from '../controllers/studentAiInsightsController.js';
import {
  getAttentionStudents,
  getStudentInsights,
} from '../controllers/studentInsightsController.js';
import { authorizeRoles, requireAuth } from '../middleware/auth.js';
import { requireOwnStudentRecord, requireOwnStudentUser } from '../middleware/studentAccess.js';
import { validateQuery } from '../middleware/validate.js';
import {
  studentAiInsightsQuerySchema,
  studentDashboardQuerySchema,
} from '../validators/dashboardValidator.js';
import {
  attentionStudentsQuerySchema,
  studentInsightsQuerySchema,
  studentListQuerySchema,
} from '../validators/studentListValidator.js';
import { studentProfileQuerySchema } from '../validators/studentProfileValidator.js';
import studentProfileRoutes from './studentProfileRoutes.js';

const router = Router();

router.use(requireAuth);
router.get(
  '/',
  authorizeRoles('ADMIN', 'PLACEMENT_OFFICER'),
  validateQuery(studentListQuerySchema),
  getStudents,
);
router.get('/filters', authorizeRoles('ADMIN', 'PLACEMENT_OFFICER'), getStudentFilterOptions);
router.get(
  '/insights',
  authorizeRoles('ADMIN', 'PLACEMENT_OFFICER'),
  validateQuery(studentInsightsQuerySchema),
  getStudentInsights,
);
router.get(
  '/insights/attention',
  authorizeRoles('ADMIN', 'PLACEMENT_OFFICER'),
  validateQuery(attentionStudentsQuerySchema),
  getAttentionStudents,
);
router.get(
  '/profile',
  authorizeRoles('ADMIN', 'PLACEMENT_OFFICER', 'STUDENT'),
  validateQuery(studentProfileQuerySchema),
  getStudentProfile,
);
router.get(
  '/dashboard',
  authorizeRoles('ADMIN', 'PLACEMENT_OFFICER', 'STUDENT'),
  validateQuery(studentDashboardQuerySchema),
  getStudentDashboard,
);
router.get(
  '/dashboard/insights',
  authorizeRoles('ADMIN', 'PLACEMENT_OFFICER', 'STUDENT'),
  validateQuery(studentAiInsightsQuerySchema),
  getStudentAiInsights,
);
router.post(
  '/',
  authorizeRoles('ADMIN', 'PLACEMENT_OFFICER', 'STUDENT'),
  requireOwnStudentUser,
  createStudent,
);
router.put(
  '/:id',
  authorizeRoles('ADMIN', 'PLACEMENT_OFFICER', 'STUDENT'),
  requireOwnStudentRecord,
  updateStudent,
);
router.delete('/:id', authorizeRoles('ADMIN', 'PLACEMENT_OFFICER'), deleteStudent);
router.use('/:studentId', studentProfileRoutes);

export default router;
