// Sends email through SendGrid's v3 Mail Send API (https://api.sendgrid.com/v3/mail/send).
//
// Settings, in .env:
//   SENDGRID_API_KEY     required. Needs the "Mail Send" permission.
//   SENDGRID_FROM_EMAIL  required. Must be a verified Sender Identity in SendGrid
//                        (Settings > Sender Authentication), or SendGrid refuses the mail.
//   SENDGRID_FROM_NAME   optional, default "Lumina Placement Cell".
//   SENDGRID_SANDBOX     optional. "true" makes SendGrid check every request without
//                        delivering anything (for testing).
//
// Every recipient gets their own copy (one personalization each), so students never see
// each other's addresses. SendGrid takes up to 1000 personalizations per request, so large
// lists are sent in batches.

const SENDGRID_URL = 'https://api.sendgrid.com/v3/mail/send';
const BATCH_SIZE = 1000;
const TIMEOUT_MS = 30000;

export const emailSettings = () => ({
  configured: Boolean(process.env.SENDGRID_API_KEY && process.env.SENDGRID_FROM_EMAIL),
  fromEmail: process.env.SENDGRID_FROM_EMAIL || null,
  fromName: process.env.SENDGRID_FROM_NAME || 'Lumina Placement Cell',
  sandbox: process.env.SENDGRID_SANDBOX === 'true',
});

export class EmailError extends Error {
  // config: the account or sender is not set up (every batch will fail the same way).
  constructor(message, { status = null, config = false } = {}) {
    super(message);
    this.status = status;
    this.config = config;
  }
}

// SendGrid's own error text, e.g. "The from address does not match a verified Sender Identity".
const errorText = async (response) => {
  const body = await response.json().catch(() => null);
  const messages = body?.errors?.map(({ message }) => message).filter(Boolean) ?? [];
  return messages.join(' ') || `SendGrid answered ${response.status}`;
};

const sendBatch = async (payload) => {
  const settings = emailSettings();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let response;
  try {
    response = await fetch(SENDGRID_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.SENDGRID_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(settings.sandbox ? { ...payload, mail_settings: { sandbox_mode: { enable: true } } } : payload),
      signal: controller.signal,
    });
  } catch (error) {
    throw new EmailError(
      error.name === 'AbortError' ? 'SendGrid did not answer in time.' : `Could not reach SendGrid: ${error.message}`,
    );
  } finally {
    clearTimeout(timer);
  }

  // 202: accepted for delivery; 200: sandbox mode checked it.
  if (response.status === 202 || response.status === 200) return;
  const message = await errorText(response);
  // 401: bad key; 403: key without Mail Send, or a From address that is not verified.
  throw new EmailError(message, { status: response.status, config: response.status === 401 || response.status === 403 });
};

// recipients: [{ email, name }]; attachments: [{ fileName, mimeType, data: Buffer }].
// Returns { sent, failed, error } in recipients; stops early when the setup is wrong.
export const sendBulkEmail = async ({ recipients, subject, text, html, attachments = [], categories = [], customArgs = {} }) => {
  const settings = emailSettings();
  if (!settings.configured) {
    throw new EmailError('Email is not set up: add SENDGRID_API_KEY and SENDGRID_FROM_EMAIL to the server .env.', { config: true });
  }

  const encoded = attachments.map(({ fileName, mimeType, data }) => ({
    content: data.toString('base64'),
    filename: fileName,
    type: mimeType,
    disposition: 'attachment',
  }));

  let sent = 0;
  let failed = 0;
  let lastError = null;
  for (let start = 0; start < recipients.length; start += BATCH_SIZE) {
    const batch = recipients.slice(start, start + BATCH_SIZE);
    try {
      await sendBatch({
        personalizations: batch.map(({ email, name }) => ({
          to: [name ? { email, name } : { email }],
          substitutions: { '-name-': name || 'there' },
        })),
        from: { email: settings.fromEmail, name: settings.fromName },
        subject,
        content: [
          { type: 'text/plain', value: text },
          { type: 'text/html', value: html },
        ],
        ...(encoded.length > 0 ? { attachments: encoded } : {}),
        ...(categories.length > 0 ? { categories } : {}),
        custom_args: customArgs,
      });
      sent += batch.length;
    } catch (error) {
      failed += batch.length;
      lastError = error;
      // A setup problem fails every batch the same way: count the rest as failed.
      if (error.config) {
        failed += recipients.length - start - batch.length;
        break;
      }
    }
  }
  return { sent, failed, error: lastError };
};
