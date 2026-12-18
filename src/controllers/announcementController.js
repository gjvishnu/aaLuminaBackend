import prisma from '../db.js';
import { emailHtml, escapeHtml } from '../utils/emailTemplate.js';
import { emailSettings, sendBulkEmail } from '../utils/mailer.js';
import { notifyAnnouncement } from '../utils/notifications.js';
import {
  ATTACHMENT_TYPES,
  MAX_ATTACHMENTS,
  MAX_FILE_BYTES,
  MAX_TOTAL_BYTES,
  MESSAGE_MAX,
  TITLE_MAX,
} from '../validators/announcementValidator.js';

// Announcements from the placement cell (Create Announcement screen): saved as drafts, or
// sent to the students in the chosen audience by email (utils/mailer.js), as an in-app
// notification pushed live over Socket.IO (utils/notifications.js), or both. SMS and
// WhatsApp are accepted on drafts for later but never sent. A sent announcement keeps its delivery counts and can no longer be edited.

const AUDIENCES = [
  { value: 'ALL_STUDENTS', label: 'All Students', description: 'Every active student' },
  { value: 'ELIGIBLE_STUDENTS', label: 'Eligible Students', description: 'Students marked placement eligible' },
  { value: 'SELECTED_STUDENTS', label: 'Selected Students', description: 'Students who have an offer' },
];
const AVAILABLE_CHANNELS = new Set(['EMAIL', 'IN_APP']);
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
  inAppSent: true,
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
      select: { id: true, name: true, user: { select: { email: true } } },
    })
  ).map(({ id, name, user }) => ({ id, email: user.email, name: name?.trim() || null }));

// ---------------------------------------------------------------------------
// The email

const emailBody = ({ title, message, attachments, name }) => {
  const greeting = `Hi ${name || 'there'},`;
  const fromName = emailSettings().fromName;
  const paragraphs = message.split(/\n{2,}/).map((paragraph) => paragraph.trim()).filter(Boolean);
  const attachmentNote = attachments.length > 0 ? `${attachments.length === 1 ? 'A file is' : `${attachments.length} files are`} attached to this email.` : '';

  const text = [greeting, '', title, '', message, ...(attachmentNote ? ['', attachmentNote] : []), '', `— ${fromName}`].join('\n');
  const html = emailHtml({
    greeting,
    heading: title,
    content: `${paragraphs.map((paragraph) => `<p style="margin:0 0 14px;font-size:14px;line-height:22px">${escapeHtml(paragraph).replace(/\n/g, '<br>')}</p>`).join('\n')}
${attachmentNote ? `<p style="margin:16px 0 0;padding:10px 12px;background:#ecfeff;border-radius:8px;font-size:13px;color:#0e7490">📎 ${escapeHtml(attachmentNote)}</p>` : ''}`,
    footer: 'You are receiving this because you are a student on Lumina, your college placement portal.',
  });
  return { text, html };
};

const deliverByEmail = async (announcement, recipients) => {
  const files = await prisma.announcementAttachment.findMany({
    where: { announcementId: announcement.id },
    select: { fileName: true, mimeType: true, fileData: true },
    orderBy: { createdAt: 'asc' },
  });
  const attachments = files.map(({ fileName, mimeType, fileData }) => ({ fileName, mimeType, data: Buffer.from(fileData) }));
  return sendBulkEmail({
    recipients,
    subject: announcement.title,
    body: (name) => emailBody({ title: announcement.title, message: announcement.message, attachments, name }),
    attachments,
    headers: { 'X-Announcement-Id': announcement.id },
  });
};

const deliverInApp = async (announcement, recipients) => {
  const sent = await notifyAnnouncement(announcement, recipients.map(({ id }) => id));
  return { sent, failed: recipients.length - sent, error: null };
};

// Sends a saved announcement through its channels and records the result. The channels are
// independent: a failed email never holds back the in-app notification, or the reverse.
const deliver = async (id) => {
  const announcement = await prisma.announcement.findUnique({ where: { id }, select: announcementFields });
  const recipients = await findRecipients(announcement);

  const run = async (channel, send) => {
    if (!announcement.channels.includes(channel)) return { sent: 0, failed: 0, error: null };
    try {
      return await send(announcement, recipients);
    } catch (error) {
      return { sent: 0, failed: recipients.length, error };
    }
  };
  const [email, inApp] = await Promise.all([run('EMAIL', deliverByEmail), run('IN_APP', deliverInApp)]);
  if (email.error) console.error(`Announcement ${id}: email failed:`, email.error.message);
  if (inApp.error) console.error(`Announcement ${id}: in-app failed:`, inApp.error.message);

  const sent = email.sent + inApp.sent;
  const failed = email.failed + inApp.failed;
  // A database error is logged above, not shown: its text means nothing to the sender.
  const lastError = [
    email.error && `Email: ${email.error.message}`,
    inApp.failed > 0 && 'In-app: the notifications could not be saved.',
  ].filter(Boolean).join(' ').slice(0, 500);

  const saved = await prisma.announcement.update({
    where: { id },
    data: {
      status: sent === 0 ? 'FAILED' : failed === 0 ? 'SENT' : 'PARTIAL',
      recipientCount: recipients.length,
      emailsSent: email.sent,
      emailsFailed: email.failed,
      inAppSent: inApp.sent,
      lastError: lastError || null,
      sentAt: sent > 0 ? new Date() : null,
    },
    select: announcementFields,
  });
  return format(saved);
};

// Why an announcement can't be sent yet, or null.
const sendProblem = async (body) => {
  if (!body.message) return 'Write a message before sending.';
  if (!body.audience) return 'Choose who to send the announcement to.';
  if (!body.channels.some((channel) => AVAILABLE_CHANNELS.has(channel))) return 'Choose Email or In-App Notification: the other channels are not available yet.';
  if (body.channels.includes('EMAIL') && !emailSettings().configured) return 'Email is not set up on the server (SMTP_USER and SMTP_PASSWORD).';
  const count = await prisma.student.count({ where: recipientWhere(body) });
  if (count === 0) return 'No students match this audience. Change the audience or the filters.';
  return null;
};

const sizeProblem = (files) => {
  if (files.length > MAX_ATTACHMENTS) return `At most ${MAX_ATTACHMENTS} files can be attached.`;
  if (files.reduce((sum, { fileSize }) => sum + fileSize, 0) > MAX_TOTAL_BYTES) return 'Attachments must be 18 MB or smaller in total.';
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

// The answer after a send: 201/200 when it reached someone, 502 when every channel failed.
const sentResponse = (res, announcement, okStatus) => {
  if (announcement.status === 'FAILED') {
    return res.status(502).json({ message: `The announcement could not be sent: ${announcement.lastError ?? 'unknown error'}`, announcement });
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
