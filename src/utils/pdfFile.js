import express from 'express';

// PDF files uploaded as the raw request body (Content-Type: application/pdf) and stored in
// the database: student resumes and job role JDs. `name` is used in messages ("resume", "JD").

export const PDF_MIME_TYPE = 'application/pdf';

// A PDF starts with "%PDF-", though some tools put a few bytes before it.
export const isPdf = (file) => file.subarray(0, 1024).includes('%PDF-');

// Keeps the name safe to send back in a Content-Disposition header.
export const cleanFileName = (value) => {
  if (typeof value !== 'string') return null;
  const name = value.replace(/[\u0000-\u001f\u007f"\\/]/g, '').trim().slice(0, 255);
  return name || null;
};

// Middleware that reads the PDF body. Use it after the access checks, so the file is only
// read for someone allowed to upload it.
export const readPdfBody = (maxBytes, name) => {
  const read = express.raw({ type: PDF_MIME_TYPE, limit: maxBytes });
  const maxMb = Math.round(maxBytes / (1024 * 1024));
  return (req, res, next) =>
    read(req, res, (error) => {
      if (!error) return next();
      if (error.type === 'entity.too.large') {
        return res.status(413).json({ message: `The ${name} must be ${maxMb} MB or smaller` });
      }
      return res.status(400).json({ message: `Could not read the uploaded ${name}` });
    });
};

// Checks the uploaded body. Returns { status, message } to send back, or null when it is a PDF.
export const checkPdfUpload = (req, name) => {
  if (!req.is(PDF_MIME_TYPE)) {
    return { status: 415, message: `Send the ${name} as a PDF with Content-Type: application/pdf` };
  }
  const file = req.body;
  if (!Buffer.isBuffer(file) || file.length === 0) {
    return { status: 400, message: `The ${name} file is empty` };
  }
  if (!isPdf(file)) {
    return { status: 400, message: `The ${name} must be a PDF file` };
  }
  return null;
};

// Sends a stored PDF. ?download=true asks the browser to save it instead of showing it.
export const sendPdf = (req, res, { fileName, mimeType, fileData }) => {
  const file = Buffer.from(fileData);
  const asciiName = fileName.replace(/[^\x20-\x7e]/g, '_');
  const disposition = req.query.download === 'true' ? 'attachment' : 'inline';

  res.set({
    'Content-Type': mimeType ?? PDF_MIME_TYPE,
    'Content-Length': String(file.length),
    'Content-Disposition': `${disposition}; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  });

  return res.status(200).send(file);
};
