import { z } from 'zod';

// An empty query value means "All".
const optional = (schema) =>
  z.preprocess((value) => (value === '' ? undefined : value), schema.optional());

export const reportQuerySchema = z.object({
  departmentId: optional(z.string().uuid()),
  batch: optional(z.coerce.number().int().min(1900).max(2200)),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(10),
});
