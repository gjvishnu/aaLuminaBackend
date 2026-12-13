import prisma from '../db.js';
import { emailSettings, sendBulkEmail } from '../utils/sendgrid.js';
import {
  ATTACHMENT_TYPES,
  MAX_ATTACHMENTS,
  MAX_FILE_BYTES,
  MAX_TOTAL_BYTES,
  MESSAGE_MAX,
  TITLE_MAX,
} from '../validators/announcementValidator.js';

// Announcements from the placement cell (Create Announcement screen): saved as drafts, or
// sent to the students in the chosen audience. Email is the only channel delivered for now
// (utils/sendgrid.js); SMS, WhatsApp and in-app are accepted on drafts for later but never
// sent. A sent announcement keeps its delivery counts and can no longer be edited.

const AUDIENCES = [
  { value: 'ALL_STUDENTS', label: 'All Students', description: 'Every active student' },
  { value: 'ELIGIBLE_STUDENTS', label: 'Eligible Students', description: 'Students marked placement eligible' },
  { value: 'SELECTED_STUDENTS', label: 'Selected Students', description: 'Students who have an offer' },
];
const AVAILABLE_CHANNELS = new Set(['EMAIL']);
const CHANNELS = [
  { value: 'EMAIL', label: 'Email' },
  { value: 'SMS', label: 'SMS / Text Message' },
  { value: 'WHATSAPP', label: 'WhatsApp' },
  { value: 'IN_APP', label: 'In-App Notification' },
];
const EDITABLE = new Set(['DRAFT', 'FAILED']);

const attachmentFields = { id: true, fileName: true, mimeType: true, fileSize: true, createdAt: true };
const announcementFields = {
  id: true,
  title: true,
  message: true,
  audience: true,
  departmentIds: true,
  batches: true,
  semesters: true,
  channels: true,
  status: true,
  recipientCount: true,
  emailsSent: true,
  emailsFailed: true,
  lastError: true,
  sentAt: true,
  createdAt: true,
  updatedAt: true,
  createdBy: { select: { email: true } },
  attachments: { select: attachmentFields, orderBy: { createdAt: 'asc' } },
};

const format = ({ createdBy, ...announcement }) => ({ ...announcement, createdBy: createdBy?.email ?? null });

// ---------------------------------------------------------------------------
// Recipients

const recipientWhere = ({ audience, departmentIds = [], batches = [], semesters = [] }) => ({
  status: 'ACTIVE',
  user: { status: 'ACTIVE' },
  ...(audience === 'ELIGIBLE_STUDENTS' ? { placementEligible: true } : {}),
  ...(audience === 'SELECTED_STUDENTS' ? { applications: { some: { status: 'SELECTED' } } } : {}),
  ...(departmentIds.length > 0 ? { departmentId: { in: departmentIds } } : {}),
  ...(batches.length > 0 ? { batch: { in: batches } } : {}),
  ...(semesters.length > 0 ? { semester: { in: semesters } } : {}),
});

const findRecipients = async (filters) =>
  (
    await prisma.student.findMany({
      where: recipientWhere(filters),
      select: { name: true, user: { select: { email: true } } },
    })
  ).map(({ name, user }) => ({ email: user.email, name: name?.trim() || null }));

// ---------------------------------------------------------------------------
// The email

const escapeHtml = (text) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

// "-name-" is replaced with each student's name by SendGrid.
const emailBody = ({ title, message, attachments }) => {
  const fromName = emailSettings().fromName;
  const paragraphs = message.split(/\n{2,}/).map((paragraph) => paragraph.trim()).filter(Boolean);
  const attachmentNote = attachments.length > 0 ? `${attachments.length === 1 ? 'A file is' : `${attachments.length} files are`} attached to this email.` : '';

  const text = [`Hi -name-,`, '', title, '', message, ...(attachmentNote ? ['', attachmentNote] : []), '', `— ${fromName}`].join('\n');
  const html = `<!doctype html>
<html><body style="margin:0;padding:0;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif;color:#1e293b">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e2e8f0">
<tr><td style="background:#06b6d4;padding:18px 24px;color:#ffffff;font-size:18px;font-weight:bold">Lumina <span style="font-weight:normal;font-size:13px;opacity:.9">· ${escapeHtml(fromName)}</span></td></tr>
<tr><td style="padding:24px">
<p style="margin:0 0 12px;font-size:14px;color:#475569">Hi -name-,</p>
<h1 style="margin:0 0 16px;font-size:20px;line-height:28px;color:#0f172a">${escapeHtml(title)}</h1>
${paragraphs.map((paragraph) => `<p style="margin:0 0 14px;font-size:14px;line-height:22px">${escapeHtml(paragraph).replace(/\n/g, '<br>')}</p>`).join('\n')}
${attachmentNote ? `<p style="margin:16px 0 0;padding:10px 12px;background:#ecfeff;border-radius:8px;font-size:13px;color:#0e7490">📎 ${escapeHtml(attachmentNote)}</p>` : ''}
</td></tr>
<tr><td style="padding:14px 24px;border-top:1px solid #e2e8f0;font-size:11px;color:#94a3b8">You are receiving this because you are a student on Lumina, your college placement portal.</td></tr>
</table></td></tr></table></body></html>`;
  return { text, html };
};

// Sends a saved announcement by email and records the result.
const deliver = async (id) => {
  const announcement = await prisma.announcement.findUnique({
    where: { id },
    select: { ...announcementFields, attachments: { select: { fileName: true, mimeType: true, fileData: true } } },
  });
  const recipients = await findRecipients(announcement);
  const attachments = announcement.attachments.map(({ fileName, mimeType, fileData }) => ({ fileName, mimeType, data: Buffer.from(fileData) }));

  let result;
  try {
    result = await sendBulkEmail({
      recipients,
      subject: announcement.title,
      ...emailBody({ title: announcement.title, message: announcement.message, attachments }),
      attachments,
      categories: ['announcement'],
      customArgs: { announcementId: id },
    });
  } catch (error) {
    result = { sent: 0, failed: recipients.length, error };
  }

  const status = result.failed === 0 ? 'SENT' : result.sent === 0 ? 'FAILED' : 'PARTIAL';
  const saved = await prisma.announcement.update({
    where: { id },
    data: {
      status,
      recipientCount: recipients.length,
      emailsSent: result.sent,
      emailsFailed: result.failed,
      lastError: result.error ? result.error.message.slice(0, 500) : null,
      sentAt: result.sent > 0 ? new Date() : null,
    },
    select: announcementFields,
  });
  if (result.error) console.error(`Announcement ${id}: email failed:`, result.error.message);
  return format(saved);
};

// Why an announcement can't be sent yet, or null.
const sendProblem = async (body) => {
  if (!body.message) return 'Write a message before sending.';
  if (!body.audience) return 'Choose who to send the announcement to.';
  if (!body.channels.includes('EMAIL')) return 'Choose Email: it is the only channel available for now.';
  if (!emailSettings().configured) return 'Email is not set up on the server (SENDGRID_API_KEY and SENDGRID_FROM_EMAIL).';
  const count = await prisma.student.count({ where: recipientWhere(body) });
  if (count === 0) return 'No students match this audience. Change the audience or the filters.';
  return null;
};

const sizeProblem = (files) => {
  if (files.length > MAX_ATTACHMENTS) return `At most ${MAX_ATTACHMENTS} files can be attached.`;
  if (files.reduce((sum, { fileSize }) => sum + fileSize, 0) > MAX_TOTAL_BYTES) return 'Attachments must be 20 MB or smaller in total.';
  return null;
};

const announcementData = (body) => ({
  title: body.title,
  message: body.message,
  audience: body.audience,
  departmentIds: body.departmentIds,
  batches: body.batches,
  semesters: body.semesters,
  channels: [...new Set(body.channels)],
});

// The answer after a send: 201/200 when at least one email went out, 502 when none did.
const sentResponse = (res, announcement, okStatus) => {
  if (announcement.status === 'FAILED') {
    return res.status(502).json({ message: `The emails could not be sent: ${announcement.lastError ?? 'unknown error'}`, announcement });
  }
  return res.status(okStatus).json({ announcement });
};

// ---------------------------------------------------------------------------
// Handlers

// GET /api/announcements/options
export const getAnnouncementOptions = async (req, res) => {
  try {
    const [departments, batches, semesters] = await Promise.all([
      prisma.department.findMany({ where: { status: 'ACTIVE' }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
      prisma.student.findMany({ where: { status: 'ACTIVE', batch: { not: null } }, distinct: ['batch'], select: { batch: true }, orderBy: { batch: 'asc' } }),
      prisma.student.findMany({ where: { status: 'ACTIVE', semester: { not: null } }, distinct: ['semester'], select: { semester: true }, orderBy: { semester: 'asc' } }),
    ]);
    const email = emailSettings();
    return res.status(200).json({
      audiences: AUDIENCES,
      departments,
      batches: batches.map(({ batch }) => batch),
      semesters: semesters.map(({ semester }) => semester),
      channels: CHANNELS.map((channel) => ({ ...channel, available: AVAILABLE_CHANNELS.has(channel.value) })),
      email: { configured: email.configured, fromEmail: email.fromEmail, fromName: email.fromName },
      limits: {
        titleMax: TITLE_MAX,
        messageMax: MESSAGE_MAX,
        maxAttachments: MAX_ATTACHMENTS,
        maxFileBytes: MAX_FILE_BYTES,
        maxTotalBytes: MAX_TOTAL_BYTES,
        extensions: Object.keys(ATTACHMENT_TYPES),
      },
    });
  } catch (error) {
    console.error('Failed to load announcement options:', error.message);
    return res.status(500).json({ message: 'Failed to load announcement options' });
  }
};

// GET /api/announcements/recipients
export const countRecipients = async (req, res) => {
  try {
    const count = await prisma.student.count({ where: recipientWhere(req.validatedQuery) });
    return res.status(200).json({ count });
  } catch (error) {
    console.error('Failed to count recipients:', error.message);
    return res.status(500).json({ message: 'Failed to count recipients' });
  }
};

// GET /api/announcements
export const getAnnouncements = async (req, res) => {
  try {
    const { status, page, pageSize } = req.validatedQuery;
    const where = status ? { status } : {};
    const [total, announcements] = await Promise.all([
      prisma.announcement.count({ where }),
      prisma.announcement.findMany({
        where,
        orderBy: { updatedAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: announcementFields,
      }),
    ]);
    return res.status(200).json({
      data: announcements.map(format),
      pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    });
  } catch (error) {
    console.error('Failed to fetch announcements:', error.message);
    return res.status(500).json({ message: 'Failed to fetch announcements' });
  }
};

// GET /api/announcements/:id
export const getAnnouncement = async (req, res) => {
  try {
    const announcement = await prisma.announcement.findUnique({ where: { id: req.params.id }, select: announcementFields });
    if (!announcement) return res.status(404).json({ message: 'Announcement not found' });
    return res.status(200).json({ announcement: format(announcement) });
  } catch (error) {
    console.error('Failed to fetch announcement:', error.message);
    return res.status(500).json({ message: 'Failed to fetch announcement' });
  }
};

// POST /api/announcements
export const createAnnouncement = async (req, res) => {
  try {
    const body = req.body;
    const problem = sizeProblem(body.attachments) ?? (body.send ? await sendProblem(body) : null);
    if (problem) return res.status(400).json({ message: problem });

    const created = await prisma.announcement.create({
      data: {
        ...announcementData(body),
        createdById: req.user.userUuid,
        attachments: { create: body.attachments.map(({ fileName, mimeType, fileSize, data }) => ({ fileName, mimeType, fileSize, fileData: data })) },
      },
      select: announcementFields,
    });
    if (!body.send) return res.status(201).json({ announcement: format(created) });
    return sentResponse(res, await deliver(created.id), 201);
  } catch (error) {
    console.error('Failed to create announcement:', error.message);
    return res.status(500).json({ message: 'Failed to save the announcement' });
  }
};

// PUT /api/announcements/:id: edit a draft (or a failed send), and optionally send it.
export const updateAnnouncement = async (req, res) => {
  try {
    const body = req.body;
    const existing = await prisma.announcement.findUnique({
      where: { id: req.params.id },
      select: { status: true, attachments: { select: { id: true, fileSize: true } } },
    });
    if (!existing) return res.status(404).json({ message: 'Announcement not found' });
    if (!EDITABLE.has(existing.status)) return res.status(409).json({ message: 'This announcement has already been sent and can no longer be changed.' });

    const kept = existing.attachments.filter(({ id }) => body.keepAttachmentIds.includes(id));
    const problem = sizeProblem([...kept, ...body.attachments]) ?? (body.send ? await sendProblem(body) : null);
    if (problem) return res.status(400).json({ message: problem });

    const updated = await prisma.$transaction(async (tx) => {
      await tx.announcementAttachment.deleteMany({
        where: { announcementId: req.params.id, id: { notIn: kept.map(({ id }) => id) } },
      });
      return tx.announcement.update({
        where: { id: req.params.id },
        data: {
          ...announcementData(body),
          // A failed send that is edited becomes a draft again.
          status: 'DRAFT',
          lastError: null,
          attachments: { create: body.attachments.map(({ fileName, mimeType, fileSize, data }) => ({ fileName, mimeType, fileSize, fileData: data })) },
        },
        select: announcementFields,
      });
    });
    if (!body.send) return res.status(200).json({ announcement: format(updated) });
    return sentResponse(res, await deliver(updated.id), 200);
  } catch (error) {
    console.error('Failed to update announcement:', error.message);
    return res.status(500).json({ message: 'Failed to save the announcement' });
  }
};

// DELETE /api/announcements/:id: drafts and failed sends only.
export const deleteAnnouncement = async (req, res) => {
  try {
    const existing = await prisma.announcement.findUnique({ where: { id: req.params.id }, select: { status: true } });
    if (!existing) return res.status(404).json({ message: 'Announcement not found' });
    if (!EDITABLE.has(existing.status)) return res.status(409).json({ message: 'A sent announcement cannot be deleted.' });
    await prisma.announcement.delete({ where: { id: req.params.id } });
    return res.status(200).json({ message: 'Announcement deleted' });
  } catch (error) {
    console.error('Failed to delete announcement:', error.message);
    return res.status(500).json({ message: 'Failed to delete the announcement' });
  }
};

// GET /api/announcements/:id/attachments/:attachmentId
export const downloadAttachment = async (req, res) => {
  try {
    const file = await prisma.announcementAttachment.findFirst({
      where: { id: req.params.attachmentId, announcementId: req.params.id },
      select: { fileName: true, mimeType: true, fileData: true },
    });
    if (!file) return res.status(404).json({ message: 'Attachment not found' });
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName.replace(/["\\\r\n]/g, '_')}"`);
    return res.status(200).send(Buffer.from(file.fileData));
  } catch (error) {
    console.error('Failed to download attachment:', error.message);
    return res.status(500).json({ message: 'Failed to download the attachment' });
  }
};
