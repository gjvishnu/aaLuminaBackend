import { z } from 'zod';

const uuid = z.string().uuid();
const text = (max) => z.string().trim().min(1).max(max);
const description = z.string().trim().min(1);
const DAY_MS = 24 * 60 * 60 * 1000;

export const studentProfileQuerySchema = z.object({ userId: uuid });

export const studentParamsSchema = z.object({ studentId: uuid });
export const studentItemParamsSchema = z.object({ studentId: uuid, id: uuid });
export const studentSkillParamsSchema = z.object({ studentId: uuid, skillId: uuid });

export const addStudentSkillSchema = z.object({ skillId: uuid });
export const replaceStudentSkillsSchema = z.object({ skillIds: z.array(uuid) });

export const internshipSchema = z
  .object({
    title: text(150),
    companyName: text(150),
    startDate: z.coerce.date(),
    endDate: z.coerce.date().nullable().optional(),
    description,
    isVerified: z.boolean().optional(),
  })
  // One day of slack so a student ahead of the server's timezone can still pick today.
  .refine((value) => value.startDate.getTime() <= Date.now() + DAY_MS, {
    path: ['startDate'],
    message: 'startDate cannot be in the future',
  })
  .refine((value) => !value.endDate || value.endDate >= value.startDate, {
    path: ['endDate'],
    message: 'endDate cannot be before startDate',
  });

const httpUrl = z
  .string()
  .trim()
  .max(500)
  .url()
  .refine((value) => /^https?:\/\//i.test(value), { message: 'url must start with http:// or https://' });

export const resumeSchema = z.object({
  url: httpUrl,
  fileName: text(255).nullable().optional(),
  // File size in bytes.
  fileSize: z.number().int().positive().max(2147483647).nullable().optional(),
});

export const projectSchema = z.object({
  title: text(150),
  projectType: text(100),
  description,
  technologies: z.array(uuid).default([]),
});
