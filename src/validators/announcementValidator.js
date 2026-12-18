import { z } from 'zod';

export const TITLE_MAX = 150;
export const MESSAGE_MAX = 2000;
export const MAX_ATTACHMENTS = 10;
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
// Gmail accepts up to 25 MB per message, including the base64 encoding of attachments.
export const MAX_TOTAL_BYTES = 18 * 1024 * 1024;

// File type by extension. The client's MIME type is not trusted.
export const ATTACHMENT_TYPES = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
};

const extensionOf = (fileName) => fileName.split('.').pop()?.toLowerCase() ?? '';

export const announcementParamsSchema = z.object({ id: z.string().uuid() });
export const attachmentParamsSchema = z.object({ id: z.string().uuid(), attachmentId: z.string().uuid() });

// A comma-separated list in the query string ("a,b"), or repeated keys.
const listParam = (item) =>
  z
    .union([z.string(), z.array(z.string())])
    .optional()
    .transform((value) => (value === undefined ? [] : (Array.isArray(value) ? value : value.split(',')).map((part) => part.trim()).filter(Boolean)))
    .pipe(z.array(item));

const AUDIENCES = ['ALL_STUDENTS', 'ELIGIBLE_STUDENTS', 'SELECTED_STUDENTS'];

export const recipientsQuerySchema = z.object({
  audience: z.enum(AUDIENCES),
  departmentIds: listParam(z.string().uuid()),
  batches: listParam(z.coerce.number().int()),
  semesters: listParam(z.coerce.number().int()),
});

export const announcementListQuerySchema = z.object({
  status: z.enum(['DRAFT', 'SENT', 'PARTIAL', 'FAILED']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(10),
});

const newAttachmentSchema = z
  .object({
    fileName: z.string().trim().min(1).max(255),
    // The file, base64 encoded (no "data:" prefix).
    content: z.string().min(1),
  })
  .transform((file, ctx) => {
    const extension = extensionOf(file.fileName);
    const mimeType = ATTACHMENT_TYPES[extension];
    if (!mimeType) {
      ctx.addIssue({ code: 'custom', message: `${file.fileName}: only PDF, DOC, DOCX, PPT, PPTX, XLS, XLSX, JPG and PNG files can be attached` });
      return z.NEVER;
    }
    const data = Buffer.from(file.content, 'base64');
    if (data.length === 0) {
      ctx.addIssue({ code: 'custom', message: `${file.fileName}: the file is empty or not base64 encoded` });
      return z.NEVER;
    }
    if (data.length > MAX_FILE_BYTES) {
      ctx.addIssue({ code: 'custom', message: `${file.fileName}: each file must be 10 MB or smaller` });
      return z.NEVER;
    }
    return { fileName: file.fileName, mimeType, fileSize: data.length, data };
  });

// Create or update. A draft needs only a title; sending (send: true) also needs the
// message, the audience and the email or in-app channel, which the controller checks.
export const announcementBodySchema = z.object({
  title: z.string().trim().min(1, 'title is required').max(TITLE_MAX, `title must be ${TITLE_MAX} characters or fewer`),
  message: z.string().max(MESSAGE_MAX, `message must be ${MESSAGE_MAX} characters or fewer`).default('').transform((value) => value.trim()),
  audience: z.enum(AUDIENCES).nullable().default(null),
  departmentIds: z.array(z.string().uuid()).max(100).default([]),
  batches: z.array(z.number().int().min(1900).max(2200)).max(50).default([]),
  semesters: z.array(z.number().int().min(1).max(20)).max(20).default([]),
  channels: z.array(z.enum(['EMAIL', 'SMS', 'WHATSAPP', 'IN_APP'])).max(4).default(['EMAIL']),
  // New files to attach.
  attachments: z.array(newAttachmentSchema).max(MAX_ATTACHMENTS, `at most ${MAX_ATTACHMENTS} files can be attached`).default([]),
  // Update only: attachments already saved on the draft to keep. Others are removed.
  keepAttachmentIds: z.array(z.string().uuid()).max(MAX_ATTACHMENTS).default([]),
  send: z.boolean().default(false),
});
