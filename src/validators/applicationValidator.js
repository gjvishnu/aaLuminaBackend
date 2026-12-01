import { z } from 'zod';

const uuid = z.string().uuid();

export const applicationStatuses = [
  'APPLIED',
  'SHORTLISTED',
  'INTERVIEW',
  'REJECTED',
  'SELECTED',
  'WITHDRAWN',
];

export const applicationListQuerySchema = z.object({
  studentId: uuid,
  status: z.enum(applicationStatuses).optional(),
  search: z.string().trim().min(1).max(150).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const createApplicationSchema = z.object({
  studentId: uuid,
  roleId: uuid,
});

// PATCH /api/applications/:id: admins and placement officers move an application along.
export const applicationParamsSchema = z.object({ id: uuid });

export const updateApplicationSchema = z
  .object({
    status: z.enum(applicationStatuses).optional(),
    // 1-based round of the role's selectionProcesses; null clears it.
    currentRound: z.number().int().min(1).nullable().optional(),
    // Why the student was rejected; only with status REJECTED. An empty value or null clears it.
    rejectionReason: z.preprocess(
      (value) => (typeof value === 'string' && value.trim() === '' ? null : value),
      z.string().trim().max(500).nullable().optional(),
    ),
  })
  .refine(
    ({ status, currentRound, rejectionReason }) =>
      status !== undefined || currentRound !== undefined || rejectionReason !== undefined,
    { message: 'Send status, currentRound, rejectionReason, or a combination' },
  );

// PATCH /api/applications/status
export const updateApplicationStatusesSchema = z
  .object({
    applicationIds: z.array(uuid).min(1).max(500),
    status: z.enum(applicationStatuses).optional(),
    currentRound: z.number().int().min(1).nullable().optional(),
    // Why the student was rejected; only with status REJECTED. An empty value or null clears it.
    rejectionReason: z.preprocess(
      (value) => (typeof value === 'string' && value.trim() === '' ? null : value),
      z.string().trim().max(500).nullable().optional(),
    ),
  })
  .refine(
    ({ status, currentRound, rejectionReason }) =>
      status !== undefined || currentRound !== undefined || rejectionReason !== undefined,
    { message: 'Send status, currentRound, rejectionReason, or a combination' },
  );
