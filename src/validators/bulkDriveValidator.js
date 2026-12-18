import { z } from 'zod';
import { campusDriveStatuses, driveRoleFields, oneJobDescription } from './driveValidator.js';

export const MAX_BULK_DRIVES = 50;
export const MAX_BULK_ROLES = 300;

const name = z.string().trim().min(1).max(150);
const names = (field) =>
  z
    .array(name)
    .min(1, `${field} must contain at least one value`)
    .refine((values) => new Set(values.map((value) => value.toLowerCase())).size === values.length, {
      message: `${field} has the same value twice`,
    });
const dateOnly = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2027-01-15')
  .refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)), 'Invalid calendar date');

// A job role as in the single create form, except departments and skills are given by
// name (they are matched to existing records, or created).
const bulkRoleSchema = driveRoleFields
  .omit({ departments: true, skillIds: true })
  .extend({ departments: names('departments'), skills: names('skills') })
  .refine(...oneJobDescription);

// One drive of POST /api/drives/bulk. The company is given by name; `location` is needed
// only when no active company has that name yet and it has to be created.
export const bulkDriveSchema = z
  .object({
    ref: z.string().trim().max(50).optional(),
    company: z.object({
      name,
      location: z.string().trim().max(150).optional().nullable(),
    }),
    driveDate: dateOnly,
    driveTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, 'driveTime must use HH:mm format'),
    venue: z.string().trim().min(1).max(255),
    registrationEndDate: dateOnly,
    status: z.enum(campusDriveStatuses),
    roles: z.array(bulkRoleSchema).min(1, 'At least one role is required'),
  })
  .refine((value) => value.registrationEndDate <= value.driveDate, {
    path: ['registrationEndDate'],
    message: 'registrationEndDate cannot be after driveDate',
  });

// The whole upload. Each drive is checked on its own in the controller, so one bad drive
// is reported for that drive instead of rejecting the upload.
export const bulkCreateDrivesSchema = z.object({
  drives: z
    .array(z.record(z.string(), z.unknown()))
    .min(1, 'Add at least one drive')
    .max(MAX_BULK_DRIVES, `At most ${MAX_BULK_DRIVES} drives can be created in one upload`)
    .refine(
      (drives) => drives.reduce((sum, drive) => sum + (Array.isArray(drive.roles) ? drive.roles.length : 0), 0) <= MAX_BULK_ROLES,
      `At most ${MAX_BULK_ROLES} job roles can be created in one upload`,
    ),
});
