import prisma from '../db.js';
import { eligibleRoleWhere } from './jobController.js';
import { checkPdfUpload, cleanFileName, PDF_MIME_TYPE, sendPdf } from '../utils/pdfFile.js';
import { recruiterCanReadRole } from '../utils/recruiterAccess.js';

// A job role's JD uploaded as a PDF. It is stored in the database (DriveRoleJdFile) and the
// role's jdPdfUrl is set to its download API. A role has either a typed JD or a PDF, so
// uploading a PDF clears the typed jobDescription.

// Largest JD PDF that can be uploaded, in bytes.
export const MAX_JD_BYTES = 5 * 1024 * 1024;

// Where an uploaded JD is downloaded from. It is saved as the role's `jdPdfUrl`.
export const jdFileUrl = (driveId, roleId) => `/api/drives/${driveId}/roles/${roleId}/jd`;

// What the drive and job APIs show about an uploaded JD. Never includes `fileData`.
export const jdFileFields = { fileName: true, fileSize: true, updatedAt: true };

const DRIVE_MANAGER_ROLES = ['ADMIN', 'PLACEMENT_OFFICER'];

const findRole = (driveId, roleId) =>
  prisma.driveRole.findFirst({
    where: { id: roleId, driveId },
    select: { id: true, jdFile: { select: { id: true } } },
  });

// PUT /api/drives/:id/roles/:roleId/jd — body: the PDF. Adds the JD or replaces the old one.
export const uploadRoleJd = async (req, res) => {
  try {
    const problem = checkPdfUpload(req, 'JD');
    if (problem) {
      return res.status(problem.status).json({ message: problem.message });
    }

    const { id: driveId, roleId } = req.params;
    const role = await findRole(driveId, roleId);
    if (!role) {
      return res.status(404).json({ message: 'Drive role not found for this campus drive' });
    }

    const file = req.body;
    const data = {
      fileName: cleanFileName(req.query.fileName) ?? 'job-description.pdf',
      fileSize: file.length,
      mimeType: PDF_MIME_TYPE,
      fileData: file,
    };
    const jdPdfUrl = jdFileUrl(driveId, roleId);

    const [jdFile] = await prisma.$transaction([
      prisma.driveRoleJdFile.upsert({
        where: { driveRoleId: roleId },
        create: { driveRoleId: roleId, ...data },
        update: data,
        select: jdFileFields,
      }),
      prisma.driveRole.update({
        where: { id: roleId },
        data: { jdPdfUrl, jobDescription: null },
        select: { id: true },
      }),
    ]);

    return res.status(role.jdFile ? 200 : 201).json({ roleId, jdPdfUrl, jobDescription: null, jdFile });
  } catch (error) {
    console.error('Failed to upload JD:', error.message);
    return res.status(500).json({ message: 'Failed to upload JD' });
  }
};

// Students may read the JD of a job they can see (open to them) or have applied for.
const studentCanReadJd = async (user, driveId, roleId) => {
  const student = await prisma.student.findFirst({
    where: { userUuid: user.userUuid, status: 'ACTIVE' },
    select: { id: true, departmentId: true, batch: true, cgpa: true, backlogs: true },
  });
  if (!student) return false;

  const match = await prisma.driveRole.findFirst({
    where: {
      id: roleId,
      driveId,
      OR: [
        eligibleRoleWhere({ ...student, cgpa: student.cgpa === null ? null : Number(student.cgpa) }),
        { applications: { some: { studentId: student.id } } },
      ],
    },
    select: { id: true },
  });
  return Boolean(match);
};

const canReadJd = (user, driveId, roleId) => {
  if (user.role === 'STUDENT') return studentCanReadJd(user, driveId, roleId);
  // Recruiters: only their own company's posted drives.
  if (user.role === 'RECRUITER') return recruiterCanReadRole(user.userUuid, driveId, roleId);
  return false;
};

// GET /api/drives/:id/roles/:roleId/jd — sends the PDF (?download=true to save it).
export const downloadRoleJd = async (req, res) => {
  try {
    const { id: driveId, roleId } = req.params;
    const isManager = DRIVE_MANAGER_ROLES.includes(req.user.role);

    if (!isManager) {
      const allowed = await canReadJd(req.user, driveId, roleId);
      if (!allowed) {
        return res.status(404).json({ message: 'JD not found' });
      }
    }

    const jdFile = await prisma.driveRoleJdFile.findFirst({
      where: { driveRoleId: roleId, driveRole: { driveId } },
      select: { fileName: true, mimeType: true, fileData: true },
    });
    if (!jdFile) {
      return res.status(404).json({ message: 'This role has no uploaded JD' });
    }

    return sendPdf(req, res, jdFile);
  } catch (error) {
    console.error('Failed to download JD:', error.message);
    return res.status(500).json({ message: 'Failed to download JD' });
  }
};

// DELETE /api/drives/:id/roles/:roleId/jd — removes the uploaded PDF and the role's link to it.
export const deleteRoleJd = async (req, res) => {
  try {
    const { id: driveId, roleId } = req.params;
    const role = await findRole(driveId, roleId);
    if (!role) {
      return res.status(404).json({ message: 'Drive role not found for this campus drive' });
    }
    if (!role.jdFile) {
      return res.status(404).json({ message: 'This role has no uploaded JD' });
    }

    await prisma.$transaction([
      prisma.driveRoleJdFile.delete({ where: { driveRoleId: roleId } }),
      prisma.driveRole.update({ where: { id: roleId }, data: { jdPdfUrl: null }, select: { id: true } }),
    ]);

    return res.status(200).json({ message: 'JD deleted successfully', roleId, jdPdfUrl: null, jdFile: null });
  } catch (error) {
    console.error('Failed to delete JD:', error.message);
    return res.status(500).json({ message: 'Failed to delete JD' });
  }
};
