import { z } from 'zod';

const year = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z.coerce.number().int().min(1900).max(2200).optional(),
);

export const adminDashboardQuerySchema = z
  .object({ fromYear: year, toYear: year })
  .refine(
    ({ fromYear, toYear }) => fromYear === undefined || toYear === undefined || fromYear <= toYear,
    { path: ['toYear'], message: 'toYear cannot be before fromYear' },
  )
  .refine(
    ({ fromYear, toYear }) =>
      fromYear === undefined || toYear === undefined || toYear - fromYear <= 19,
    { path: ['fromYear'], message: 'The trend can cover at most 20 years' },
  );
