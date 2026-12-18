import { Router } from 'express';
import {
  createUser,
  deleteUser,
  getUsers,
  loginUser,
  logoutUser,
  refreshUserToken,
  updateUser,
} from '../controllers/userController.js';
import { bulkCreateUsers } from '../controllers/bulkUserController.js';
import { forgotPassword, resetPassword } from '../controllers/passwordResetController.js';
import { authorizeRoles, requireAuth } from '../middleware/auth.js';
import { validateBody, validateQuery } from '../middleware/validate.js';
import { bulkCreateUsersSchema } from '../validators/bulkUserValidator.js';
import { forgotPasswordSchema, resetPasswordSchema } from '../validators/passwordResetValidator.js';
import { userListQuerySchema } from '../validators/userListValidator.js';

const router = Router();

router.post('/login', loginUser);
router.post('/refresh', refreshUserToken);
router.post('/logout', requireAuth, logoutUser);
router.post('/forgot-password', validateBody(forgotPasswordSchema), forgotPassword);
router.post('/reset-password', validateBody(resetPasswordSchema), resetPassword);

router.use(requireAuth);
router.use(authorizeRoles('ADMIN'));

router.get('/', validateQuery(userListQuerySchema), getUsers);
router.post('/', createUser);
router.post('/bulk', validateBody(bulkCreateUsersSchema), bulkCreateUsers);
router.put('/:userUuid', updateUser);
router.delete('/:userUuid', deleteUser);

export default router;
