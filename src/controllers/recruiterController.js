import prisma from '../db.js';
import { rejectionReasonUpdate } from './applicationController.js';
import { jdFileFields } from './driveJdController.js';
import { resumeFileUrl } from './resumeController.js';
import { skillFields } from './studentSkillController.js';
import { queueApplicationNotifications } from '../utils/notifications.js';
import { sendPdf } from '../utils/pdfFile.js';
import {
  recruiterApplicationWhere,
  recruiterDriveWhere,
  recruiterRoleWhere,
} from '../utils/recruiterAccess.js';

// The recruiter screens. requireRecruiterProfile has set req.recruiter, and every query
// here is limited to req.recruiter.company (see utils/recruiterAccess.js).

const STATUSES = ['APPLIED', 'SHORTLISTED', 'INTERVIEW', 'SELECTED', 'REJECTED'];

const emptyStatusCounts = () => Object.fromEntries(STATUSES.map((status) => [status, 0]));

const companyId = (req) => req.recruiter.company.id;

const toNumber = (value) => (value === null || value === undefined ? null : Number(value));

const recruiterResumeUrl = (studentId) => `/api/recruiter/students/${studentId}/resume/file`;

// An uploaded resume is read through the recruiter API; a link to a resume stored
// elsewhere is shown as it is.
const formatResume = (studentId, resume) => {
  if (!resume) return null;
  const uploaded = resume.url === resumeFileUrl(studentId);
  return {
    fileName: resume.fileName,
    fileSize: resume.fileSize,
    mimeType: resume.mimeType,
    updatedAt: resume.updatedAt,
    uploaded,
    url: uploaded ? recruiterResumeUrl(studentId) : resume.url,
  };
};

const resumeSelect = { url: true, fileName: true, fileSize: true, mimeType: true, updatedAt: true };

// GET /api/recruiter/me — the signed-in recruiter and their company (header, page titles).
export const getRecruiterProfile = (req, res) =>
  res.status(200).json({
    recruiter: { id: req.recruiter.id, name: req.recruiter.name, email: req.user.email },
    company: req.recruiter.company,
  });

// GET /api/recruiter/dashboard — the company's posted drives, each role's application
// count by status, and totals.
export const getRecruiterDashboard = async (req, res) => {
  try {
    const [drives, groups] = await Promise.all([
      prisma.campusDrive.findMany({
        where: recruiterDriveWhere(companyId(req)),
        select: {
          id: true,
          driveDate: true,
          driveTime: true,
          venue: true,
          registrationEndDate: true,
          status: true,
          roles: {
            select: {
              id: true,
              jobRole: true,
              jobType: true,
              jobLocation: true,
              ctcPackage: true,
              numberOfOpenings: true,
              graduationYears: true,
            },
            orderBy: { createdAt: 'asc' },
          },
        },
        orderBy: { driveDate: 'desc' },
      }),
      prisma.jobApplication.groupBy({
        by: ['driveRoleId', 'status'],
        where: recruiterApplicationWhere(companyId(req)),
        _count: { _all: true },
      }),
    ]);

    const countsByRole = new Map();
    for (const { driveRoleId, status, _count } of groups) {
      const counts = countsByRole.get(driveRoleId) ?? emptyStatusCounts();
      counts[status] = _count._all;
      countsByRole.set(driveRoleId, counts);
    }

    const totals = emptyStatusCounts();
    let roleCount = 0;
    const formattedDrives = drives.map(({ roles, ...drive }) => {
      const driveRoles = roles.map((role) => {
        const statusCounts = countsByRole.get(role.id) ?? emptyStatusCounts();
        const applications = Object.values(statusCounts).reduce((sum, count) => sum + count, 0);
        for (const status of STATUSES) totals[status] += statusCounts[status];
        return { ...role, applications, statusCounts };
      });
      roleCount += driveRoles.length;
      return {
        ...drive,
        applications: driveRoles.reduce((sum, role) => sum + role.applications, 0),
        roles: driveRoles,
      };
    });

    return res.status(200).json({
      company: req.recruiter.company,
      summary: {
        drives: drives.length,
        activeDrives: drives.filter(({ status }) => status === 'UPCOMING' || status === 'ONGOING').length,
        roles: roleCount,
        applications: Object.values(totals).reduce((sum, count) => sum + count, 0),
        statusCounts: totals,
      },
      drives: formattedDrives,
    });
  } catch (error) {
    console.error('Failed to fetch recruiter dashboard:', error.message);
    return res.status(500).json({ message: 'Failed to fetch recruiter dashboard' });
  }
};

// Adds one applicant to a breakdown row (by department or by batch).
const addToGroup = (groups, key, label, status) => {
  const group = groups.get(key) ?? { key, label, total: 0, statusCounts: emptyStatusCounts() };
  group.total += 1;
  group.statusCounts[status] += 1;
  groups.set(key, group);
};

// GET /api/recruiter/roles/:roleId/applicants — everyone who applied for one of the
// company's roles, with counts by status, by department and by batch (graduation year).
export const getRoleApplicants = async (req, res) => {
  try {
    const role = await prisma.driveRole.findFirst({
      where: { id: req.params.roleId, ...recruiterRoleWhere(companyId(req)) },
      select: {
        id: true,
        jobRole: true,
        jobType: true,
        jobLocation: true,
        ctcPackage: true,
        numberOfOpenings: true,
        graduationYears: true,
        minimumCgpa: true,
        maximumBacklogs: true,
        jdPdfUrl: true,
        jdFile: { select: jdFileFields },
        drive: {
          select: { id: true, driveDate: true, driveTime: true, venue: true, registrationEndDate: true, status: true },
        },
      },
    });
    if (!role) {
      return res.status(404).json({ message: 'Job role not found' });
    }

    const applications = await prisma.jobApplication.findMany({
      where: { driveRoleId: role.id, status: { not: 'WITHDRAWN' } },
      select: {
        id: true,
        status: true,
        currentRound: true,
        rejectionReason: true,
        appliedAt: true,
        updatedAt: true,
        student: {
          select: {
            id: true,
            name: true,
            registrationNumber: true,
            batch: true,
            cgpa: true,
            backlogs: true,
            user: { select: { email: true } },
            department: { select: { id: true, name: true } },
            degree: { select: { degreeName: true } },
            resume: { select: { id: true } },
          },
        },
      },
      orderBy: { appliedAt: 'desc' },
    });

    const statusCounts = emptyStatusCounts();
    const departments = new Map();
    const batches = new Map();
    const applicants = applications.map(({ student, ...application }) => {
      statusCounts[application.status] += 1;
      addToGroup(departments, student.department?.id ?? null, student.department?.name ?? 'No department', application.status);
      addToGroup(batches, student.batch, student.batch === null ? 'Not added' : String(student.batch), application.status);
      return {
        ...application,
        student: {
          id: student.id,
          name: student.name,
          registrationNumber: student.registrationNumber,
          email: student.user.email,
          department: student.department,
          degree: student.degree?.degreeName ?? null,
          batch: student.batch,
          cgpa: toNumber(student.cgpa),
          backlogs: student.backlogs,
          hasResume: Boolean(student.resume),
        },
      };
    });

    // Groups with no value (no department / batch not added) go last.
    const sortGroups = (groups, compare) =>
      [...groups.values()].sort((a, b) => (a.key === null) - (b.key === null) || compare(a, b));

    return res.status(200).json({
      role: { ...role, minimumCgpa: toNumber(role.minimumCgpa), jdFile: role.jdFile ?? null },
      summary: { total: applicants.length, statusCounts },
      byDepartment: sortGroups(departments, (a, b) => a.label.localeCompare(b.label)).map(
        ({ key, ...group }) => ({ departmentId: key, ...group }),
      ),
      byBatch: sortGroups(batches, (a, b) => b.key - a.key).map(({ key, ...group }) => ({ batch: key, ...group })),
      applicants,
    });
  } catch (error) {
    console.error('Failed to fetch applicants:', error.message);
    return res.status(500).json({ message: 'Failed to fetch applicants' });
  }
};

// The student's applications to the recruiter's company. Empty when the student has not
// applied, in which case the recruiter may not see the student at all.
const companyApplications = (req, studentId) =>
  prisma.jobApplication.findMany({
    where: { studentId, ...recruiterApplicationWhere(companyId(req)) },
    select: {
      id: true,
      status: true,
      currentRound: true,
      rejectionReason: true,
      appliedAt: true,
      updatedAt: true,
      driveRole: {
        select: {
          id: true,
          jobRole: true,
          drive: { select: { id: true, driveDate: true, status: true } },
        },
      },
    },
    orderBy: { appliedAt: 'desc' },
  });

const studentNotFound = (res) => res.status(404).json({ message: 'Student not found' });

// GET /api/recruiter/students/:studentId — a student who applied to the company: details,
// qualifications, skills, projects, internships, resume, and their applications here.
export const getRecruiterStudent = async (req, res) => {
  try {
    const { studentId } = req.params;
    const applications = await companyApplications(req, studentId);
    if (applications.length === 0) return studentNotFound(res);

    const student = await prisma.student.findUnique({
      where: { id: studentId },
      select: {
        id: true,
        name: true,
        registrationNumber: true,
        batch: true,
        cgpa: true,
        backlogs: true,
        phone: true,
        location: true,
        user: { select: { email: true } },
        department: { select: { id: true, name: true } },
        degree: { select: { id: true, degreeName: true } },
        resume: { select: resumeSelect },
        skills: { select: { skill: { select: skillFields } }, orderBy: { skill: { skill: 'asc' } } },
        projects: {
          select: {
            id: true,
            title: true,
            projectType: true,
            description: true,
            technologies: { select: { skill: { select: skillFields } }, orderBy: { skill: { skill: 'asc' } } },
          },
          orderBy: { createdAt: 'desc' },
        },
        internships: {
          select: {
            id: true,
            title: true,
            companyName: true,
            startDate: true,
            endDate: true,
            description: true,
            isVerified: true,
          },
          orderBy: { startDate: 'desc' },
        },
      },
    });
    if (!student) return studentNotFound(res);

    const { user, degree, resume, skills, projects, ...details } = student;
    return res.status(200).json({
      student: {
        ...details,
        email: user.email,
        degree: degree?.degreeName ?? null,
        cgpa: toNumber(details.cgpa),
        resume: formatResume(student.id, resume),
        skills: skills.map(({ skill }) => skill),
        projects: projects.map(({ technologies, ...project }) => ({
          ...project,
          technologies: technologies.map(({ skill }) => skill),
        })),
      },
      applications: applications.map(({ driveRole, ...application }) => ({
        ...application,
        role: { id: driveRole.id, jobRole: driveRole.jobRole },
        drive: driveRole.drive,
      })),
    });
  } catch (error) {
    console.error('Failed to fetch student for recruiter:', error.message);
    return res.status(500).json({ message: 'Failed to fetch student' });
  }
};

// GET /api/recruiter/students/:studentId/resume/file — the resume PDF of a student who
// applied to the company (?download=true to save it).
export const downloadRecruiterStudentResume = async (req, res) => {
  try {
    const { studentId } = req.params;
    const applied = await prisma.jobApplication.findFirst({
      where: { studentId, ...recruiterApplicationWhere(companyId(req)) },
      select: { id: true },
    });
    if (!applied) return studentNotFound(res);

    const resume = await prisma.studentResume.findUnique({
      where: { studentId },
      select: { fileName: true, mimeType: true, fileData: true },
    });
    if (!resume?.fileData) {
      return res.status(404).json({ message: 'This student has no uploaded resume file' });
    }
    return sendPdf(req, res, { ...resume, fileName: resume.fileName ?? 'resume.pdf' });
  } catch (error) {
    console.error('Failed to download resume for recruiter:', error.message);
    return res.status(500).json({ message: 'Failed to download resume' });
  }
};

// PATCH /api/recruiter/applications/:id — body: { status: SHORTLISTED | SELECTED | REJECTED,
// rejectionReason? }. The student is notified (live, and on their dashboard) when the
// status changes.
export const updateRecruiterApplication = async (req, res) => {
  try {
    const { id } = req.params;
    const { status, rejectionReason } = req.body;

    const existing = await prisma.jobApplication.findFirst({
      where: { id, ...recruiterApplicationWhere(companyId(req)) },
      select: { id: true, status: true },
    });
    if (!existing) {
      return res.status(404).json({ message: 'Application not found' });
    }

    const reasonUpdate = rejectionReasonUpdate({ status, rejectionReason }, [existing.status]);
    if (reasonUpdate.error) return res.status(400).json({ message: reasonUpdate.error });

    const application = await prisma.jobApplication.update({
      where: { id },
      data: { ...reasonUpdate.data, status },
      select: {
        id: true,
        status: true,
        currentRound: true,
        rejectionReason: true,
        appliedAt: true,
        updatedAt: true,
        studentId: true,
        driveRoleId: true,
      },
    });

    if (application.status !== existing.status) queueApplicationNotifications([application.id]);
    return res.status(200).json(application);
  } catch (error) {
    console.error('Failed to update application for recruiter:', error.message);
    return res.status(500).json({ message: 'Failed to update application' });
  }
};
