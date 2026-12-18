import { Router } from 'express';
import {
  getNotifications,
  markAllUpdatesRead,
  markJobsSeen,
  markNotificationRead,
} from '../controllers/notificationController.js';
import { authorizeRoles, requireAuth } from '../middleware/auth.js';
import { validateParams, validateQuery } from '../middleware/validate.js';
import {
  notificationListQuerySchema,
  notificationParamsSchema,
  readAllQuerySchema,
} from '../validators/notificationValidator.js';

const router = Router();

// Students only for now.
router.use(requireAuth, authorizeRoles('STUDENT'));

router.get('/', validateQuery(notificationListQuerySchema), getNotifications);
// Registered before /:id/read so "read-all" and "jobs-seen" are not read as ids.
router.patch('/read-all', validateQuery(readAllQuerySchema), markAllUpdatesRead);
router.patch('/jobs-seen', markJobsSeen);
router.patch('/:id/read', validateParams(notificationParamsSchema), markNotificationRead);

export default router;
