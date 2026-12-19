import { z } from 'zod';
import { RECRUITER_STATUS_OPTIONS } from '../utils/recruiterAccess.js';

const uuid = z.string().uuid();

export const recruiterRoleParamsSchema = z.object({ roleId: uuid });
export const recruiterStudentParamsSchema = z.object({ studentId: uuid });
export const recruiterApplicationParamsSchema = z.object({ id: uuid });

// PATCH /api/recruiter/applications/:id
export const recruiterApplicationUpdateSchema = z.object({
  status: z.enum(RECRUITER_STATUS_OPTIONS, {
    error: `Status must be one of: ${RECRUITER_STATUS_OPTIONS.join(', ')}`,
  }),
  // Why the student was rejected; only with status REJECTED. An empty value or null clears it.
  rejectionReason: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? null : value),
    z.string().trim().max(500).nullable().optional(),
  ),
});
