import { Router } from 'express';
import {
  addRole,
  createDrive,
  deleteDrive,
  deleteRole,
  getDrive,
  getDriveSummary,
  listDrives,
  updateDrive,
  updateRole,
} from '../controllers/driveController.js';
import { bulkCreateDrives } from '../controllers/bulkDriveController.js';
import { deleteRoleJd, downloadRoleJd, MAX_JD_BYTES, uploadRoleJd } from '../controllers/driveJdController.js';
import { readPdfBody } from '../utils/pdfFile.js';
import { getDriveOverview, getDriveStudents } from '../controllers/driveInsightsController.js';
import { bulkCreateDrivesSchema } from '../validators/bulkDriveValidator.js';
import { getDriveApplicants, getDriveTracker, updateDriveStatuses } from '../controllers/driveTrackerController.js';
import { requireDriveManager } from '../middleware/driveAuthorization.js';
import { authorizeRoles, requireAuth } from '../middleware/auth.js';
import { validateBody, validateParams, validateQuery } from '../middleware/validate.js';
import {
  createDriveSchema,
  driveApplicantsQuerySchema,
  driveOverviewQuerySchema,
  driveQuerySchema,
  driveStudentsQuerySchema,
  driveTrackerQuerySchema,
  driveRoleSchema,
  idParamsSchema,
  roleParamsSchema,
  updateDriveSchema,
  updateDriveStatusesSchema,
  updateRoleSchema,
} from '../validators/driveValidator.js';

const router = Router();

// Reads an uploaded JD PDF (the raw request body), after the access checks.
const readJdFile = readPdfBody(MAX_JD_BYTES, 'JD');

// Not recruiters: these show every company's drives. Recruiters use /api/recruiter.
const notRecruiters = authorizeRoles('ADMIN', 'PLACEMENT_OFFICER', 'STUDENT');

router.get('/', requireAuth, notRecruiters, validateQuery(driveQuerySchema), listDrives);
// Track & Update Status screen. Registered before /:id so "tracker" and "status" are not read as ids.
// Campus Drives screen: the four summary cards.
router.get('/summary', requireDriveManager, getDriveSummary);
router.get('/tracker', requireDriveManager, validateQuery(driveTrackerQuerySchema), getDriveTracker);
router.patch('/status', requireDriveManager, validateBody(updateDriveStatusesSchema), updateDriveStatuses);
// Bulk Update screen: many drives with their job roles from one Excel upload.
router.post('/bulk', requireDriveManager, validateBody(bulkCreateDrivesSchema), bulkCreateDrives);
router.get('/:id', requireAuth, notRecruiters, validateParams(idParamsSchema), getDrive);
// Drive details screen: one role's numbers and student lists (admins and placement officers).
router.get(
  '/:id/overview',
  requireDriveManager,
  validateParams(idParamsSchema),
  validateQuery(driveOverviewQuerySchema),
  getDriveOverview,
);
router.get(
  '/:id/tracker',
  requireDriveManager,
  validateParams(idParamsSchema),
  validateQuery(driveApplicantsQuerySchema),
  getDriveApplicants,
);
router.get(
  '/:id/students',
  requireDriveManager,
  validateParams(idParamsSchema),
  validateQuery(driveStudentsQuerySchema),
  getDriveStudents,
);

router.post(
  '/',
  requireDriveManager,
  validateBody(createDriveSchema),
  createDrive,
);
router.patch(
  '/:id',
  requireDriveManager,
  validateParams(idParamsSchema),
  validateBody(updateDriveSchema),
  updateDrive,
);
router.delete(
  '/:id',
  requireDriveManager,
  validateParams(idParamsSchema),
  deleteDrive,
);

router.post(
  '/:id/roles',
  requireDriveManager,
  validateParams(idParamsSchema),
  validateBody(driveRoleSchema),
  addRole,
);
router.patch(
  '/:id/roles/:roleId',
  requireDriveManager,
  validateParams(roleParamsSchema),
  validateBody(updateRoleSchema),
  updateRole,
);
router.delete(
  '/:id/roles/:roleId',
  requireDriveManager,
  validateParams(roleParamsSchema),
  deleteRole,
);

// A role's JD as an uploaded PDF (up to 5 MB): view it, add or replace it, remove it.
// Students can view the JD of a job open to them or one they applied for.
router.get('/:id/roles/:roleId/jd', requireAuth, validateParams(roleParamsSchema), downloadRoleJd);
router.put(
  '/:id/roles/:roleId/jd',
  requireDriveManager,
  validateParams(roleParamsSchema),
  readJdFile,
  uploadRoleJd,
);
router.delete('/:id/roles/:roleId/jd', requireDriveManager, validateParams(roleParamsSchema), deleteRoleJd);

export default router;
