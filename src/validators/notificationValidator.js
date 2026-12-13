import { z } from 'zod';

export const notificationTypes = ['NEW_JOB', 'APPLICATION_STATUS'];

export const notificationListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
  type: z.enum(notificationTypes).optional(),
  unreadOnly: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
});

export const notificationParamsSchema = z.object({ id: z.string().uuid() });
