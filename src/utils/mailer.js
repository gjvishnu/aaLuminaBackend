import nodemailer from 'nodemailer';

// Sends email over SMTP, through a Gmail account by default.
//
// Settings, in .env:
//   SMTP_USER       required. The Gmail address; every email is sent from it.
//   SMTP_PASSWORD   required. A Google app password (myaccount.google.com/apppasswords),
//                   not the account's own password. Spaces are ignored.
//   MAIL_FROM_NAME  optional, default "Lumina Placement Cell".
//   SMTP_HOST, SMTP_PORT  optional, default smtp.gmail.com and 465.
//
// Every recipient gets their own copy, so students never see each other's addresses.
// Gmail limits how many emails an account can send per day (about 500 for a free account).

const CONNECTIONS = 5;
const TIMEOUT_MS = 20000;

export const emailSettings = () => ({
  configured: Boolean(process.env.SMTP_USER && process.env.SMTP_PASSWORD),
  fromEmail: process.env.SMTP_USER || null,
  fromName: process.env.MAIL_FROM_NAME || 'Lumina Placement Cell',
});

const createTransport = () => {
  const port = Number(process.env.SMTP_PORT) || 465;
  return nodemailer.createTransport({
    pool: true,
    maxConnections: CONNECTIONS,
    host: process.env.SMTP_HOST || 'smtp.gmail.com',
    port,
    secure: port === 465,
    // Never send the password over an unencrypted connection.
    requireTLS: port === 587,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD.replace(/\s/g, '') },
    connectionTimeout: TIMEOUT_MS,
    greetingTimeout: TIMEOUT_MS,
    socketTimeout: TIMEOUT_MS,
  });
};

// Domains reserved for documentation and testing (RFC 2606, RFC 6761): mail to them can
// only bounce, and bounces count against the sending account.
const isTestAddress = (email) => /(@|\.)(example\.(com|net|org)|example|test|invalid|localhost)$/i.test(email);

// What went wrong, in words the sender can act on. stop: every other email would fail too.
const explain = (error) => {
  if (error.code === 'EAUTH') return { stop: true, message: 'Gmail refused the login. Check SMTP_USER and SMTP_PASSWORD (a Google app password) on the server.' };
  if (['ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'EDNS'].includes(error.code)) return { stop: true, message: 'Could not connect to the mail server.' };
  if (/5\.4\.5|limit exceeded/i.test(error.response ?? '')) return { stop: true, message: "Gmail's daily sending limit has been reached. Try again tomorrow." };
  return { stop: false, message: error.response || error.message };
};

// recipients: [{ email, name }]; attachments: [{ fileName, mimeType, data: Buffer }].
// body(name) returns that recipient's { text, html }.
// Returns { sent, failed, error } in recipients. "sent" means the mail server accepted it.
export const sendBulkEmail = async ({ recipients, subject, body, attachments = [], headers = {} }) => {
  const { configured, fromEmail, fromName } = emailSettings();
  if (!configured) throw new Error('Email is not set up: add SMTP_USER and SMTP_PASSWORD to the server .env.');

  const queue = recipients.filter(({ email }) => !isTestAddress(email));
  const skipped = recipients.length - queue.length;
  const files = attachments.map(({ fileName, mimeType, data }) => ({ filename: fileName, contentType: mimeType, content: data }));

  let sent = 0;
  let problem = null;
  const transport = createTransport();
  const worker = async () => {
    while (queue.length > 0 && !problem?.stop) {
      const { email, name } = queue.shift();
      try {
        await transport.sendMail({
          from: { name: fromName, address: fromEmail },
          to: { name: name ?? '', address: email },
          subject,
          ...body(name),
          attachments: files,
          headers,
        });
        sent += 1;
      } catch (error) {
        const reason = explain(error);
        if (!problem || reason.stop) problem = reason;
      }
    }
  };
  try {
    await Promise.all(Array.from({ length: CONNECTIONS }, worker));
  } finally {
    transport.close();
  }

  const messages = [
    problem?.message.trim().replace(/\.?$/, '.'),
    skipped > 0 && `${skipped} skipped: test addresses such as @example.com cannot receive email.`,
  ].filter(Boolean);
  return { sent, failed: recipients.length - sent, error: messages.length > 0 ? new Error(messages.join(' ')) : null };
};
