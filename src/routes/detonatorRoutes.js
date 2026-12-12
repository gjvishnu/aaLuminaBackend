import { Router } from 'express';
import {
  detonateApplications,
  detonateCompanies,
  detonateDegrees,
  detonateDepartments,
  detonateDrives,
  detonateEverything,
  detonateJobs,
  detonateSkills,
  detonateStudents,
  detonateUsers,
} from '../controllers/detonatorController.js';
import { authorizeRoles, requireAuth } from '../middleware/auth.js';

const router = Router();

// Off in production unless DETONATOR_ENABLED=true is set on purpose.
const requireDetonatorEnabled = (req, res, next) => {
  if (process.env.NODE_ENV === 'production' && process.env.DETONATOR_ENABLED !== 'true') {
    return res.status(403).json({ message: 'The detonator is disabled on this server.' });
  }
  return next();
};

router.use(requireDetonatorEnabled, requireAuth, authorizeRoles('ADMIN'));

// The full reset: every record in every table.
router.delete('/all', detonateEverything);
router.delete('/drives', detonateDrives);
router.delete('/degrees', detonateDegrees);
router.delete('/departments', detonateDepartments);
router.delete('/skills', detonateSkills);
router.delete('/jobs', detonateJobs);
router.delete('/applications', detonateApplications);
router.delete('/companies', detonateCompanies);
router.delete('/students', detonateStudents);
router.delete('/users', detonateUsers);

export default router;
