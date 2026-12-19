import { z } from 'zod';
import { selectionProcesses } from './driveValidator.js';

export const reviewDifficulties = ['EASY', 'MODERATE', 'HARD'];

export const companyReviewParamsSchema = z.object({ companyId: z.string().uuid() });

export const companyReviewListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(5),
});

export const companyReviewInsightsQuerySchema = z.object({
  // true asks the AI model to write the summary again (and retries it at once if it was out of service)
  refresh: z.enum(['true', 'false']).optional(),
});

// An empty text is saved as no text.
const optionalText = (field, max) =>
  z
    .string()
    .trim()
    .max(max, `${field} must be ${max} characters or fewer`)
    .optional()
    .nullable()
    .transform((value) => (value ? value : null));

export const companyReviewBodySchema = z.object({
  rating: z.number().int().min(1, 'rating must be 1 to 5').max(5, 'rating must be 1 to 5'),
  comment: optionalText('comment', 500),
  // The job the review is about: one the student applied to at this company.
  driveRoleId: z.string().uuid().optional().nullable().transform((value) => value ?? null),
  // One of that job's selection rounds.
  toughestRound: z.enum(selectionProcesses).optional().nullable().transform((value) => value ?? null),
  difficulty: z.enum(reviewDifficulties).optional().nullable().transform((value) => value ?? null),
  advice: optionalText('advice', 300),
  anonymous: z.boolean().default(false),
});
