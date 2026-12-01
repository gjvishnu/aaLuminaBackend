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
