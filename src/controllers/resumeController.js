import prisma from '../db.js';

// Largest resume PDF that can be uploaded, in bytes.
export const MAX_RESUME_BYTES = 2 * 1024 * 1024;
export const RESUME_MIME_TYPE = 'application/pdf';

// Where an uploaded resume is downloaded from. It is saved as the resume's `url`.
export const resumeFileUrl = (studentId) => `/api/students/${studentId}/resume/file`;

// Never includes `fileData`: the file is only read by downloadResumeFile.
export const resumeFields = {
  id: true,
  url: true,
  fileName: true,
  fileSize: true,
  mimeType: true,
  createdAt: true,
  updatedAt: true,
};

// Adds the student's resume, or replaces the one they have. Returns 201 for a new resume.
const upsertResume = async (res, studentId, data) => {
  const existing = await prisma.studentResume.findUnique({
    where: { studentId },
    select: { id: true },
  });

  const resume = await prisma.studentResume.upsert({
    where: { studentId },
    create: { studentId, ...data },
    update: data,
    select: resumeFields,
  });

  return res.status(existing ? 200 : 201).json({ resume });
};

export const getResume = async (req, res) => {
  try {
    const resume = await prisma.studentResume.findUnique({
      where: { studentId: req.params.studentId },
      select: resumeFields,
    });

    return res.status(200).json({ resume });
  } catch (error) {
    console.error('Failed to fetch resume:', error.message);
    return res.status(500).json({ message: 'Failed to fetch resume' });
  }
};

// Saves a link to a resume stored elsewhere. Replaces an uploaded file, if there was one.
export const saveResume = async (req, res) => {
  try {
    return await upsertResume(res, req.params.studentId, {
      url: req.body.url,
      fileName: req.body.fileName ?? null,
      fileSize: req.body.fileSize ?? null,
      mimeType: null,
      fileData: null,
    });
  } catch (error) {
    console.error('Failed to save resume:', error.message);
    return res.status(500).json({ message: 'Failed to save resume' });
  }
};

// A PDF starts with "%PDF-", though some tools put a few bytes before it.
const isPdf = (file) => file.subarray(0, 1024).includes('%PDF-');

// Keeps the name safe to send back in a Content-Disposition header.
const cleanFileName = (value) => {
  if (typeof value !== 'string') return null;
  const name = value.replace(/[\u0000-\u001f\u007f"\\/]/g, '').trim().slice(0, 255);
  return name || null;
};

// Stores the uploaded PDF (the raw request body) in the database. Replaces the old resume.
export const uploadResumeFile = async (req, res) => {
  try {
    if (!req.is(RESUME_MIME_TYPE)) {
      return res.status(415).json({ message: 'Send the resume as a PDF with Content-Type: application/pdf' });
    }

    const file = req.body;

    if (!Buffer.isBuffer(file) || file.length === 0) {
      return res.status(400).json({ message: 'The resume file is empty' });
    }

    if (!isPdf(file)) {
      return res.status(400).json({ message: 'The resume must be a PDF file' });
    }

    const { studentId } = req.params;
    return await upsertResume(res, studentId, {
      url: resumeFileUrl(studentId),
      fileName: cleanFileName(req.query.fileName) ?? 'resume.pdf',
      fileSize: file.length,
      mimeType: RESUME_MIME_TYPE,
      fileData: file,
    });
  } catch (error) {
    console.error('Failed to upload resume:', error.message);
    return res.status(500).json({ message: 'Failed to upload resume' });
  }
};

// Sends the uploaded PDF. ?download=true asks the browser to save it instead of showing it.
export const downloadResumeFile = async (req, res) => {
  try {
    const resume = await prisma.studentResume.findUnique({
      where: { studentId: req.params.studentId },
      select: { fileName: true, mimeType: true, fileData: true },
    });

    if (!resume?.fileData) {
      return res.status(404).json({ message: 'This student has no uploaded resume file' });
    }

    const file = Buffer.from(resume.fileData);
    const fileName = resume.fileName ?? 'resume.pdf';
    const asciiName = fileName.replace(/[^\x20-\x7e]/g, '_');
    const disposition = req.query.download === 'true' ? 'attachment' : 'inline';

    res.set({
      'Content-Type': resume.mimeType ?? RESUME_MIME_TYPE,
      'Content-Length': String(file.length),
      'Content-Disposition': `${disposition}; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });

    return res.status(200).send(file);
  } catch (error) {
    console.error('Failed to download resume:', error.message);
    return res.status(500).json({ message: 'Failed to download resume' });
  }
};

export const deleteResume = async (req, res) => {
  try {
    await prisma.studentResume.delete({ where: { studentId: req.params.studentId } });
    return res.status(200).json({ message: 'Resume deleted successfully' });
  } catch (error) {
    if (error.code === 'P2025') {
      return res.status(404).json({ message: 'Resume not found' });
    }

    console.error('Failed to delete resume:', error.message);
    return res.status(500).json({ message: 'Failed to delete resume' });
  }
};
