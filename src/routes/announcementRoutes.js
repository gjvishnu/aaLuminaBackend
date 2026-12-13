import { Router } from 'express';
import {
  countRecipients,
  createAnnouncement,
  deleteAnnouncement,
  downloadAttachment,
  getAnnouncement,
  getAnnouncementOptions,
  getAnnouncements,
  updateAnnouncement,
} from '../controllers/announcementController.js';
import { authorizeRoles, requireAuth } from '../middleware/auth.js';
import { validateBody, validateParams, validateQuery } from '../middleware/validate.js';
import {
  announcementBodySchema,
  announcementListQuerySchema,
  announcementParamsSchema,
  attachmentParamsSchema,
  recipientsQuerySchema,
} from '../validators/announcementValidator.js';

const router = Router();

// The Create Announcement screen: admins and placement officers.
router.use(requireAuth, authorizeRoles('ADMIN', 'PLACEMENT_OFFICER'));

// Registered before /:id so these are not read as ids.
router.get('/options', getAnnouncementOptions);
router.get('/recipients', validateQuery(recipientsQuerySchema), countRecipients);

router.get('/', validateQuery(announcementListQuerySchema), getAnnouncements);
router.post('/', validateBody(announcementBodySchema), createAnnouncement);
router.get('/:id', validateParams(announcementParamsSchema), getAnnouncement);
router.put('/:id', validateParams(announcementParamsSchema), validateBody(announcementBodySchema), updateAnnouncement);
router.delete('/:id', validateParams(announcementParamsSchema), deleteAnnouncement);
router.get('/:id/attachments/:attachmentId', validateParams(attachmentParamsSchema), downloadAttachment);

export default router;
