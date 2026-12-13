import { z } from 'zod';

export const placementStatusFilters = ['PLACED', 'NOT_PLACED', 'NOT_ELIGIBLE'];

// Query strings arrive as text; an empty value ("?batch=") means "no filter".
const optional = (schema) =>
  z.preprocess((value) => (value === '' ? undefined : value), schema.optional());

const cgpa = z.coerce.number().min(0).max(10);
const backlogs = z.coerce.number().int().min(0);

export const studentListQuerySchema = z
  .object({
    departmentId: optional(z.string().uuid()),
    batch: optional(z.coerce.number().int().min(1900).max(2200)),
    cgpaMin: optional(cgpa),
    cgpaMax: optional(cgpa),
    placementStatus: optional(z.enum(placementStatusFilters)),
    backlogsMin: optional(backlogs),
    backlogsMax: optional(backlogs),
    search: optional(z.string().trim().min(1).max(150)),
    // Send page or pageSize to get one page as { students, pagination }; leave both out for the full array.
    page: optional(z.coerce.number().int().min(1)),
    pageSize: optional(z.coerce.number().int().min(1).max(100)),
  })
  .refine(
    ({ cgpaMin, cgpaMax }) => cgpaMin === undefined || cgpaMax === undefined || cgpaMin <= cgpaMax,
    { path: ['cgpaMax'], message: 'cgpaMax cannot be less than cgpaMin' },
  )
  .refine(
    ({ backlogsMin, backlogsMax }) =>
      backlogsMin === undefined || backlogsMax === undefined || backlogsMin <= backlogsMax,
    { path: ['backlogsMax'], message: 'backlogsMax cannot be less than backlogsMin' },
  );

// GET /api/students/insights: filters for the Need Attention card.
export const studentInsightsQuerySchema = z.object({
  departmentId: optional(z.string().uuid()),
  batch: optional(z.coerce.number().int().min(1900).max(2200)),
});

// GET /api/students/insights/attention: the students behind one Need Attention item.
export const attentionStudentsQuerySchema = z.object({
  key: z.enum([
    'PROFILE_NOT_CREATED',
    'LOW_CGPA',
    'ACTIVE_BACKLOGS',
    'NO_RESUME',
    'INCOMPLETE_PROFILE',
    'NO_DRIVE_APPLICATIONS',
  ]),
  departmentId: optional(z.string().uuid()),
  batch: optional(z.coerce.number().int().min(1900).max(2200)),
  search: optional(z.string().trim().min(1).max(150)),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(10),
});
