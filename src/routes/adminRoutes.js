import { Router } from 'express';
import { getAdminDashboard } from '../controllers/adminDashboardController.js';
import { getAiInsights } from '../controllers/aiInsightsController.js';
import { authorizeRoles, requireAuth } from '../middleware/auth.js';
import { validateQuery } from '../middleware/validate.js';
import { adminDashboardQuerySchema } from '../validators/adminDashboardValidator.js';

const router = Router();

router.use(requireAuth, authorizeRoles('ADMIN', 'PLACEMENT_OFFICER'));

router.get('/dashboard', validateQuery(adminDashboardQuerySchema), getAdminDashboard);
// Lumina Insights (local Ollama model). ?refresh=true regenerates the wording.
router.get('/insights', getAiInsights);

export default router;
