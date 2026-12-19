import { Router } from 'express';
import {
  downloadRecruiterStudentResume,
  getRecruiterDashboard,
  getRecruiterProfile,
  getRecruiterStudent,
  getRoleApplicants,
  updateRecruiterApplication,
} from '../controllers/recruiterController.js';
import { authorizeRoles, requireAuth } from '../middleware/auth.js';
import { validateBody, validateParams } from '../middleware/validate.js';
import { requireRecruiterProfile } from '../utils/recruiterAccess.js';
import {
  recruiterApplicationParamsSchema,
  recruiterApplicationUpdateSchema,
  recruiterRoleParamsSchema,
  recruiterStudentParamsSchema,
} from '../validators/recruiterValidator.js';

// Recruiters only. Everything is limited to the recruiter's own company.
const router = Router();

router.use(requireAuth, authorizeRoles('RECRUITER'), requireRecruiterProfile);

router.get('/me', getRecruiterProfile);
router.get('/dashboard', getRecruiterDashboard);
router.get('/roles/:roleId/applicants', validateParams(recruiterRoleParamsSchema), getRoleApplicants);
router.get('/students/:studentId', validateParams(recruiterStudentParamsSchema), getRecruiterStudent);
router.get(
  '/students/:studentId/resume/file',
  validateParams(recruiterStudentParamsSchema),
  downloadRecruiterStudentResume,
);
router.patch(
  '/applications/:id',
  validateParams(recruiterApplicationParamsSchema),
  validateBody(recruiterApplicationUpdateSchema),
  updateRecruiterApplication,
);

export default router;
