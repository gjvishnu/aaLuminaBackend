import { z } from 'zod';

export const notificationTypes = ['NEW_JOB', 'APPLICATION_STATUS', 'ANNOUNCEMENT'];

export const notificationListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
  type: z.enum(notificationTypes).optional(),
  unreadOnly: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
});

// New jobs are not accepted: they clear when the student opens the Jobs screen or the job.
export const readAllQuerySchema = z.object({
  type: z.enum(['APPLICATION_STATUS', 'ANNOUNCEMENT']).default('APPLICATION_STATUS'),
});

export const notificationParamsSchema = z.object({ id: z.string().uuid() });
