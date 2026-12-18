import prisma from '../db.js';
import { createPasswordResetToken, readPasswordResetToken, RESET_MINUTES } from '../middleware/auth.js';
import { emailHtml, escapeHtml } from '../utils/emailTemplate.js';
import { emailSettings, sendBulkEmail } from '../utils/mailer.js';
import { hashPassword } from '../utils/password.js';

// Forgot password: emails a link to the app's Reset Password screen, which sets a new one.
// The link works once and for RESET_MINUTES (see createPasswordResetToken).

// Where the app runs; the emailed link opens there.
const appUrl = () => (process.env.APP_URL || 'https://comfy-starship-4af953.netlify.app').replace(/\/+$/, '');

// Limits per account, so nobody can flood a user's inbox or use up the daily email quota.
// Kept in memory: a restart resets them.
const MINUTE = 60 * 1000;
const MAX_PER_HOUR = 5;
const requestTimes = new Map();

const allowRequest = (userUuid) => {
  const now = Date.now();
  const recent = (requestTimes.get(userUuid) ?? []).filter((time) => now - time < 60 * MINUTE);
  const allowed = recent.length < MAX_PER_HOUR && (recent.length === 0 || now - recent.at(-1) >= MINUTE);
  requestTimes.set(userUuid, allowed ? [...recent, now] : recent);
  return allowed;
};

const resetEmail = (link) => (name) => {
  const greeting = `Hi ${name || 'there'},`;
  const heading = 'Reset your password';
  const intro = 'We received a request to reset the password of your Lumina account. Use the button below to choose a new one.';
  const note = `The link works once and expires in ${RESET_MINUTES} minutes. If you did not ask for this, ignore this email: your password stays the same.`;
  const paragraph = (text) => `<p style="margin:0 0 14px;font-size:14px;line-height:22px">${escapeHtml(text)}</p>`;
  return {
    text: [greeting, '', 'We received a request to reset the password of your Lumina account. Open this link to choose a new one:', '', link, '', note].join('\n'),
    html: emailHtml({
      greeting,
      heading,
      content: `${paragraph(intro)}
<p style="margin:20px 0"><a href="${escapeHtml(link)}" style="display:inline-block;background:#06b6d4;color:#ffffff;text-decoration:none;font-size:14px;font-weight:bold;padding:12px 22px;border-radius:8px">Reset password</a></p>
${paragraph(note)}
<p style="margin:0;font-size:12px;line-height:18px;color:#64748b">Button not working? Copy this link into your browser:<br><span style="word-break:break-all">${escapeHtml(link)}</span></p>`,
      footer: 'You are receiving this because someone asked to reset the password of this Lumina account.',
    }),
  };
};

const sendResetLink = async (email) => {
  const user = await prisma.user.findUnique({
    where: { email },
    select: { userUuid: true, email: true, password: true, status: true, student: { select: { name: true } } },
  });
  if (!user || user.status !== 'ACTIVE' || !allowRequest(user.userUuid)) return;

  const link = `${appUrl()}/reset-password?token=${encodeURIComponent(createPasswordResetToken(user))}`;
  const { error } = await sendBulkEmail({
    recipients: [{ email: user.email, name: user.student?.name?.trim() || null }],
    subject: 'Reset your Lumina password',
    body: resetEmail(link),
  });
  if (error) throw error;
};

// POST /api/users/forgot-password
// Always the same answer, sent before the account is looked up, so neither the text nor the
// timing reveals which emails have an account. Failures are logged on the server.
export const forgotPassword = (req, res) => {
  if (!emailSettings().configured) {
    return res.status(503).json({ message: 'Password reset by email is not available right now. Please contact the administrator.' });
  }
  sendResetLink(req.body.email).catch((error) => console.error('Failed to send a password reset email:', error.message));
  return res.status(200).json({
    message: 'If this email has an active Lumina account, a reset link is on its way.',
  });
};

// POST /api/users/reset-password
export const resetPassword = async (req, res) => {
  const invalidLink = () =>
    res.status(400).json({ code: 'INVALID_RESET_LINK', message: 'This reset link has expired or was already used. Please request a new one.' });

  try {
    const { token, password } = req.body;
    const user = await readPasswordResetToken(token);
    if (!user) return invalidLink();

    // Matching the old password makes the link single-use even for two requests at once.
    // The new tokenVersion logs the account out everywhere.
    const { count } = await prisma.user.updateMany({
      where: { userUuid: user.userUuid, password: user.password, status: 'ACTIVE' },
      data: { password: await hashPassword(password), tokenVersion: { increment: 1 } },
    });
    if (count === 0) return invalidLink();

    return res.status(200).json({ message: 'Your password was changed. Please log in with the new one.' });
  } catch (error) {
    console.error('Failed to reset password:', error.message);
    return res.status(500).json({ message: 'Failed to reset your password. Please try again.' });
  }
};
