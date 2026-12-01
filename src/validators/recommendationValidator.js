import { z } from 'zod';

// An empty query value ("?batch=") means "All".
const optional = (schema) =>
  z.preprocess((value) => (value === '' ? undefined : value), schema.optional());

export const recommendationQuerySchema = z.object({
  driveId: optional(z.string().uuid()),
  departmentId: optional(z.string().uuid()),
  batch: optional(z.coerce.number().int().min(1900).max(2200)),
  jobRole: optional(z.string().trim().min(1).max(150)),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(10),
});

// GET /api/recommendations/roles/:roleId/students(/:studentId)
export const roleParamsSchema = z.object({ roleId: z.string().uuid() });
export const roleStudentParamsSchema = z.object({
  roleId: z.string().uuid(),
  studentId: z.string().uuid(),
});

export const roleStudentsQuerySchema = z.object({
  band: optional(z.enum(['HIGH', 'MEDIUM', 'LOW'])),
  search: optional(z.string().trim().min(1).max(150)),
  // A department id, or NONE for students without a department.
  departmentId: optional(z.union([z.string().uuid(), z.literal('NONE')])),
  batch: optional(z.coerce.number().int().min(1900).max(2200)),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(10),
});
