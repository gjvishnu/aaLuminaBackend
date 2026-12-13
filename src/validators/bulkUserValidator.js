import { z } from 'zod';

export const MAX_BULK_USERS = 500;

// POST /api/users/bulk. Only the shape is checked here; each row is checked on its own in
// the controller, so one bad row is reported for that row instead of rejecting the upload.
export const bulkCreateUsersSchema = z.object({
  users: z
    .array(z.record(z.string(), z.unknown()))
    .min(1, 'Add at least one user')
    .max(MAX_BULK_USERS, `At most ${MAX_BULK_USERS} users can be created in one upload`),
});
