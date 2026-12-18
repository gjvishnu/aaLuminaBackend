import { emailSettings } from './mailer.js';

export const escapeHtml = (text) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

// The branded frame every Lumina email uses. content is ready HTML; the rest is plain text.
export const emailHtml = ({ greeting, heading, content, footer }) => `<!doctype html>
<html><body style="margin:0;padding:0;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif;color:#1e293b">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e2e8f0">
<tr><td style="background:#06b6d4;padding:18px 24px;color:#ffffff;font-size:18px;font-weight:bold">Lumina <span style="font-weight:normal;font-size:13px;opacity:.9">· ${escapeHtml(emailSettings().fromName)}</span></td></tr>
<tr><td style="padding:24px">
<p style="margin:0 0 12px;font-size:14px;color:#475569">${escapeHtml(greeting)}</p>
<h1 style="margin:0 0 16px;font-size:20px;line-height:28px;color:#0f172a">${escapeHtml(heading)}</h1>
${content}
</td></tr>
<tr><td style="padding:14px 24px;border-top:1px solid #e2e8f0;font-size:11px;color:#94a3b8">${escapeHtml(footer)}</td></tr>
</table></td></tr></table></body></html>`;
