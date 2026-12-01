import { Router } from 'express';
import { getReport, getReportFilters } from '../controllers/reportsController.js';
import { authorizeRoles, requireAuth } from '../middleware/auth.js';
import { validateQuery } from '../middleware/validate.js';
import { reportQuerySchema } from '../validators/reportValidator.js';

const router = Router();

router.use(requireAuth, authorizeRoles('ADMIN', 'PLACEMENT_OFFICER'));

router.get('/', validateQuery(reportQuerySchema), getReport);
router.get('/filters', getReportFilters);

export default router;
