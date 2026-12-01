import { z } from 'zod';

// An empty query value means "All".
const optional = (schema) =>
  z.preprocess((value) => (value === '' ? undefined : value), schema.optional());

// GET /api/users
export const userListQuerySchema = z.object({
  role: optional(z.enum(['STUDENT', 'PLACEMENT_OFFICER', 'ADMIN', 'RECRUITER'])),
  status: optional(z.enum(['ACTIVE', 'INACTIVE'])),
  search: optional(z.string().trim().min(1).max(150)),
  // Student filters: only users with a student record in this department / batch.
  departmentId: optional(z.string().uuid()),
  batch: optional(z.coerce.number().int().min(1900).max(2200)),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(10),
});
