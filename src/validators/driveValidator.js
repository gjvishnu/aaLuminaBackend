import { z } from 'zod';

const nonEmptyString = z.string().trim().min(1);
const uuid = z.string().uuid();
const dateValue = z.coerce.date();
const uniqueArray = (schema) =>
  z.array(schema).refine((values) => new Set(values).size === values.length, {
    message: 'Duplicate values are not allowed',
  });
const requiredArray = (schema, fieldName) =>
  uniqueArray(schema).min(1, `${fieldName} must contain at least one value`);

const isValidDateOnly = (value) => {
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));

  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
};

const queryDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(isValidDateOnly, { message: 'Invalid calendar date' });

export const campusDriveStatuses = [
  'DRAFT',
  'UPCOMING',
  'ONGOING',
  'COMPLETED',
  'CANCELLED',
];

export const jobTypes = [
  'FULL_TIME',
  'PART_TIME',
  'INTERNSHIP',
  'CONTRACT',
  'APPRENTICESHIP',
];

export const selectionProcesses = [
  'ONLINE_ASSESSMENT',
  'APTITUDE_TEST',
  'TECHNICAL_TEST',
  'GROUP_DISCUSSION',
  'TECHNICAL_INTERVIEW',
  'HR_INTERVIEW',
  'MANAGERIAL_INTERVIEW',
  'CASE_STUDY',
  'CODING_ROUND',
  'OTHER',
];

const driveTime = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, {
  message: 'driveTime must use HH:mm format',
});

const departmentReference = uuid;

// Free text such as "6.5 LPA" or "25,000 / month", but it must state an amount.
const ctcPackage = nonEmptyString.max(100).refine((value) => /\d/.test(value), {
  message: 'ctcPackage must include an amount, for example "6.5 LPA"',
});
const numberOfOpenings = z.number().int().positive().max(100000);
const minimumCgpa = z
  .number()
  .min(0)
  .max(10)
  .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-9, {
    message: 'minimumCgpa can have at most 2 decimal places',
  });
const maximumBacklogs = z.number().int().min(0).max(100);

// The typed job description, at most JD_WORD_LIMIT words (the drive form counts the same way).
export const JD_WORD_LIMIT = 200;
export const countWords = (text) => (text.trim() ? text.trim().split(/\s+/).length : 0);
const jobDescription = nonEmptyString.refine((value) => countWords(value) <= JD_WORD_LIMIT, {
  message: `jobDescription can have at most ${JD_WORD_LIMIT} words`,
});

// A role has either a typed job description or a JD PDF, not both.
export const oneJobDescription = [
  (role) => !(role.jobDescription && role.jdPdfUrl),
  { path: ['jobDescription'], message: 'Give either jobDescription or jdPdfUrl, not both' },
];

// Without the jobDescription/jdPdfUrl rule, so bulk upload can still omit and extend fields.
export const driveRoleFields = z.object({
  jobRole: nonEmptyString,
  jobLocation: nonEmptyString,
  jobType: z.enum(jobTypes),
  ctcPackage,
  numberOfOpenings,
  departments: requiredArray(departmentReference, 'departments'),
  graduationYears: requiredArray(
    z.number().int().min(1900).max(2200),
    'graduationYears',
  ),
  minimumCgpa,
  maximumBacklogs,
  degrees: requiredArray(nonEmptyString, 'degrees'),
  otherCriteria: z.array(nonEmptyString).default([]),
  jobDescription: jobDescription.optional().nullable(),
  jdPdfUrl: z.string().url().optional().nullable(),
  selectionProcesses: requiredArray(
    z.enum(selectionProcesses),
    'selectionProcesses',
  ),
  skillIds: requiredArray(uuid, 'skillIds'),
});

export const driveRoleSchema = driveRoleFields.refine(...oneJobDescription);

export const createDriveSchema = z.object({
  companyId: uuid,
  driveDate: dateValue,
  driveTime,
  venue: nonEmptyString,
  registrationEndDate: dateValue,
  status: z.enum(campusDriveStatuses),
  roles: z.array(driveRoleSchema).min(1, 'At least one role is required'),
}).refine((value) => value.registrationEndDate <= value.driveDate, {
  path: ['registrationEndDate'],
  message: 'registrationEndDate cannot be after driveDate',
});

export const updateDriveSchema = z.object({
  companyId: uuid.optional(),
  driveDate: dateValue.optional(),
  driveTime: driveTime.optional(),
  venue: nonEmptyString.optional(),
  registrationEndDate: dateValue.optional().nullable(),
  status: z.enum(campusDriveStatuses).optional(),
});

export const updateRoleSchema = z.object({
  jobRole: nonEmptyString.optional(),
  jobLocation: nonEmptyString.optional().nullable(),
  jobType: z.enum(jobTypes).optional(),
  ctcPackage: ctcPackage.optional(),
  numberOfOpenings: numberOfOpenings.optional(),
  departments: uniqueArray(departmentReference).optional(),
  graduationYears: uniqueArray(z.number().int().min(1900).max(2200)).optional(),
  minimumCgpa: minimumCgpa.optional().nullable(),
  maximumBacklogs: maximumBacklogs.optional().nullable(),
  degrees: requiredArray(nonEmptyString, 'degrees').optional(),
  otherCriteria: z.array(nonEmptyString).optional(),
  jobDescription: jobDescription.optional(),
  jdPdfUrl: z.string().url().optional().nullable(),
  selectionProcesses: uniqueArray(z.enum(selectionProcesses)).optional(),
  skillIds: uniqueArray(uuid).optional(),
}).refine(...oneJobDescription);

export const driveQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(150).optional(),
  companyId: uuid.optional(),
  status: z.enum(campusDriveStatuses).optional(),
  driveDate: queryDate.optional(),
  driveDateFrom: queryDate.optional(),
  driveDateTo: queryDate.optional(),
  jobRole: nonEmptyString.optional(),
  jobType: z.enum(jobTypes).optional(),
});

export const idParamsSchema = z.object({ id: uuid });
export const roleParamsSchema = z.object({
  id: uuid,
  roleId: uuid,
});

const optionalUuid = z.preprocess((value) => (value === '' ? undefined : value), uuid.optional());

// GET /api/drives/:id/overview
export const driveOverviewQuerySchema = z.object({ roleId: optionalUuid });

// GET /api/drives/:id/students
export const driveStudentsQuerySchema = z.object({
  roleId: optionalUuid,
  group: z
    .enum(['APPLIED', 'SHORTLISTED', 'INTERVIEW', 'SELECTED', 'REJECTED', 'NOT_APPLIED'])
    .default('APPLIED'),
  search: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.string().trim().min(1).max(150).optional(),
  ),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

// GET /api/drives/tracker
export const driveTrackerQuerySchema = z.object({
  search: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.string().trim().min(1).max(150).optional(),
  ),
  status: z.preprocess((value) => (value === '' ? undefined : value), z.enum(campusDriveStatuses).optional()),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(10),
});

// PATCH /api/drives/status
export const updateDriveStatusesSchema = z.object({
  driveIds: z.array(uuid).min(1).max(100),
  status: z.enum(campusDriveStatuses),
});

// GET /api/drives/:id/tracker
export const driveApplicantsQuerySchema = z.object({
  search: z.preprocess((value) => (value === '' ? undefined : value), z.string().trim().min(1).max(150).optional()),
  status: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.enum(['APPLIED', 'SHORTLISTED', 'INTERVIEW', 'SELECTED', 'REJECTED', 'WITHDRAWN']).optional(),
  ),
  // A department id, or NONE for students without a department.
  departmentId: z.preprocess((value) => (value === '' ? undefined : value), z.union([uuid, z.literal('NONE')]).optional()),
  roleId: z.preprocess((value) => (value === '' ? undefined : value), uuid.optional()),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
