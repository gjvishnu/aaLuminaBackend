import { z } from 'zod';

export const companyReviewParamsSchema = z.object({ companyId: z.string().uuid() });

export const companyReviewListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(5),
});

export const companyReviewBodySchema = z.object({
  rating: z.number().int().min(1, 'rating must be 1 to 5').max(5, 'rating must be 1 to 5'),
  // An empty comment is saved as no comment.
  comment: z
    .string()
    .trim()
    .max(500, 'comment must be 500 characters or fewer')
    .optional()
    .nullable()
    .transform((value) => (value ? value : null)),
  anonymous: z.boolean().default(true),
});
