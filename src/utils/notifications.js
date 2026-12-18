import prisma from '../db.js';
import { emitToStudent, isStudentOnline } from '../realtime/socket.js';
import { OPEN_DRIVE_STATUSES, todayUtc } from '../controllers/jobController.js';
import { formatDate } from './formatDate.js';
import { meetsRoleCriteria } from './roleEligibility.js';

// Student notifications: saved in the Notification table, then pushed live over Socket.IO.
//
// - NEW_JOB: a job the student matches went live (its drive is Upcoming or Ongoing, the
//   company is active, and registration has not closed). "Matches" means the same rules as
//   the Jobs tab: CGPA, backlogs, department, graduation year, and at least one of the
//   role's skills. One notification per student per job, ever (dedupeKey). It lights the
//   bell and the "New update" badge on the sidebar's Jobs item until the student opens the
//   Jobs screen (readAt and listSeenAt), or opens that job (GET /api/jobs/:roleId, readAt).
// - APPLICATION_STATUS: an application was submitted or its status changed.
// - ANNOUNCEMENT: the placement cell sent an announcement with the In-App channel. One per
//   student per announcement (dedupeKey). Cleared when the student opens Announcements.
//
// Senders run after the request has been answered, so a slow or failed notification never
// delays or breaks the drive or application change itself.

const MESSAGE_LIMIT = 600;
const clip = (text) => (text.length > MESSAGE_LIMIT ? `${text.slice(0, MESSAGE_LIMIT - 1)}…` : text);

export const notificationSelect = {
  id: true,
  type: true,
  title: true,
  message: true,
  driveRoleId: true,
  applicationId: true,
  applicationStatus: true,
  announcementId: true,
  announcement: { select: { message: true } },
  readAt: true,
  createdAt: true,
};

// An announcement's own message is clipped to fit the column, so send its full text.
export const formatNotification = ({ announcement, ...notification }) => ({
  ...notification,
  message: announcement?.message ?? notification.message,
  read: notification.readAt !== null,
});

// New jobs the student has not seen in the Jobs list yet: neither opened (readAt) nor
// listed since they arrived (listSeenAt), and still open for applications.
const unseenJobsWhere = (studentId) => ({
  studentId,
  type: 'NEW_JOB',
  readAt: null,
  listSeenAt: null,
  driveRole: {
    drive: {
      status: { in: OPEN_DRIVE_STATUSES },
      company: { status: 'ACTIVE' },
      OR: [{ registrationEndDate: null }, { registrationEndDate: { gte: todayUtc() } }],
    },
  },
});

// total/newJobs/updates/announcements feed the bell; unseenJobs feeds the "New update" badge on the sidebar's Jobs item.
export const unreadCounts = async (studentId) => {
  const [groups, unseenJobs] = await Promise.all([
    prisma.notification.groupBy({
      by: ['type'],
      where: { studentId, readAt: null },
      _count: { _all: true },
    }),
    prisma.notification.count({ where: unseenJobsWhere(studentId) }),
  ]);
  const count = (type) => groups.find((group) => group.type === type)?._count._all ?? 0;
  const newJobs = count('NEW_JOB');
  const updates = count('APPLICATION_STATUS');
  const announcements = count('ANNOUNCEMENT');
  return { total: newJobs + updates + announcements, newJobs, updates, announcements, unseenJobs };
};

// Pushes freshly saved notifications to their students' open tabs. Students with no open
// tab are skipped: they get theirs from the database when they next open the app.
const publish = async (notifications) => {
  const byStudent = new Map();
  for (const notification of notifications) {
    if (!byStudent.has(notification.studentId)) byStudent.set(notification.studentId, []);
    byStudent.get(notification.studentId).push(notification);
  }

  for (const [studentId, list] of byStudent) {
    if (!isStudentOnline(studentId)) continue;
    const unread = await unreadCounts(studentId);
    for (const { studentId: _studentId, ...notification } of list) {
      emitToStudent(studentId, 'notification:new', { notification: formatNotification(notification), unread });
    }
  }
};

// Tells a student's open tabs that some notifications were marked as read.
export const publishUnreadChange = async (studentId) => {
  emitToStudent(studentId, 'notification:changed', { unread: await unreadCounts(studentId) });
};

const saveAndPublish = async (rows) => {
  if (rows.length === 0) return 0;
  const created = await prisma.notification.createManyAndReturn({
    data: rows,
    skipDuplicates: true,
    select: { ...notificationSelect, studentId: true },
  });
  await publish(created);
  return created.length;
};

const runLater = (label, task) => {
  setImmediate(() => {
    task().catch((error) => console.error(`Failed to send ${label} notifications:`, error.message));
  });
};

// ---------------------------------------------------------------------------
// New jobs

const newJobKey = (studentId, roleId) => `NEW_JOB:${studentId}:${roleId}`;

// Notifies every matching student about the live jobs of these drives that they have not
// been told about yet. Safe to call after any drive or role change: students who were
// already notified, or who already applied, are skipped.
export const notifyNewJobs = async (driveIds) => {
  const ids = [...new Set(driveIds.filter(Boolean))];
  if (ids.length === 0) return 0;

  const roles = await prisma.driveRole.findMany({
    where: {
      driveId: { in: ids },
      drive: {
        status: { in: OPEN_DRIVE_STATUSES },
        company: { status: 'ACTIVE' },
        OR: [{ registrationEndDate: null }, { registrationEndDate: { gte: todayUtc() } }],
      },
    },
    select: {
      id: true,
      jobRole: true,
      ctcPackage: true,
      minimumCgpa: true,
      maximumBacklogs: true,
      graduationYears: true,
      departments: { select: { departmentId: true } },
      skills: { select: { skillId: true } },
      drive: { select: { registrationEndDate: true, company: { select: { name: true } } } },
    },
  });
  if (roles.length === 0) return 0;

  const roleIds = roles.map(({ id }) => id);
  const students = await prisma.student.findMany({
    where: { status: 'ACTIVE', user: { status: 'ACTIVE' } },
    select: {
      id: true,
      cgpa: true,
      backlogs: true,
      departmentId: true,
      batch: true,
      skills: { select: { skillId: true } },
      applications: { where: { driveRoleId: { in: roleIds } }, select: { driveRoleId: true } },
    },
  });

  const rows = [];
  for (const role of roles) {
    const criteria = {
      minimumCgpa: role.minimumCgpa === null ? null : Number(role.minimumCgpa),
      maximumBacklogs: role.maximumBacklogs,
      graduationYears: role.graduationYears,
      departmentIds: role.departments.map(({ departmentId }) => departmentId),
      skillIds: role.skills.map(({ skillId }) => skillId),
    };
    const company = role.drive.company.name;
    const applyBy = role.drive.registrationEndDate;

    for (const student of students) {
      if (student.applications.some(({ driveRoleId }) => driveRoleId === role.id)) continue;
      const profile = {
        cgpa: student.cgpa === null ? null : Number(student.cgpa),
        backlogs: student.backlogs,
        departmentId: student.departmentId,
        batch: student.batch,
        skillIds: new Set(student.skills.map(({ skillId }) => skillId)),
      };
      if (!meetsRoleCriteria(profile, criteria)) continue;

      rows.push({
        studentId: student.id,
        type: 'NEW_JOB',
        title: `New job match: ${role.jobRole}`,
        message: clip(
          `${company} is hiring a ${role.jobRole}${role.ctcPackage ? ` (${role.ctcPackage})` : ''}, and your profile matches.` +
            (applyBy ? ` Apply by ${formatDate(applyBy)}.` : ''),
        ),
        driveRoleId: role.id,
        dedupeKey: newJobKey(student.id, role.id),
      });
    }
  }

  return saveAndPublish(rows);
};

export const queueNewJobNotifications = (driveIds) => runLater('new job', () => notifyNewJobs(driveIds));

// The student opened this job: its NEW_JOB notification is now seen.
// Returns true when there was an unread one.
export const markJobSeen = async (studentId, roleId) => {
  const { count } = await prisma.notification.updateMany({
    where: { studentId, type: 'NEW_JOB', driveRoleId: roleId, readAt: null },
    data: { readAt: new Date() },
  });
  if (count > 0) await publishUnreadChange(studentId);
  return count > 0;
};

// The student opened the Jobs screen: every new job that has arrived so far is now seen,
// which clears both the sidebar's "New update" badge (listSeenAt) and the new-job items in
// the bell (readAt). Times already set are kept. Returns how many notifications changed.
export const markJobsListSeen = async (studentId) => {
  const now = new Date();
  const base = { studentId, type: 'NEW_JOB' };
  const [listed, read] = await prisma.$transaction([
    prisma.notification.updateMany({ where: { ...base, listSeenAt: null }, data: { listSeenAt: now } }),
    prisma.notification.updateMany({ where: { ...base, readAt: null }, data: { readAt: now } }),
  ]);
  const count = Math.max(listed.count, read.count);
  if (count > 0) await publishUnreadChange(studentId);
  return count;
};

// Roles (of the given ones) the student has an unread NEW_JOB notification for.
export const unseenJobIds = async (studentId, roleIds) => {
  if (roleIds.length === 0) return new Set();
  const rows = await prisma.notification.findMany({
    where: { studentId, type: 'NEW_JOB', readAt: null, driveRoleId: { in: roleIds } },
    select: { driveRoleId: true },
  });
  return new Set(rows.map(({ driveRoleId }) => driveRoleId));
};

// ---------------------------------------------------------------------------
// Application updates

const STATUS_TEXT = {
  APPLIED: {
    title: 'Application submitted',
    message: (job) => `Your application for ${job} was submitted.`,
  },
  SHORTLISTED: {
    title: "You've been shortlisted",
    message: (job) => `You were shortlisted for ${job}.`,
  },
  INTERVIEW: {
    title: 'Moved to interview',
    message: (job) => `Your application for ${job} moved to the interview stage.`,
  },
  REJECTED: {
    title: 'Application not selected',
    message: (job, reason) => `Your application for ${job} was not taken forward.${reason ? ` Reason: ${reason}` : ''}`,
  },
  SELECTED: {
    title: "Congratulations, you're selected!",
    message: (job) => `You were selected for ${job}.`,
  },
  WITHDRAWN: {
    title: 'Application withdrawn',
    message: (job) => `Your application for ${job} was withdrawn.`,
  },
};

// applicationIds: applications that were just created or whose status just changed.
export const notifyApplicationUpdates = async (applicationIds) => {
  const ids = [...new Set(applicationIds)];
  if (ids.length === 0) return 0;

  const applications = await prisma.jobApplication.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      studentId: true,
      driveRoleId: true,
      status: true,
      rejectionReason: true,
      driveRole: { select: { jobRole: true, drive: { select: { company: { select: { name: true } } } } } },
    },
  });

  const rows = applications.map((application) => {
    const text = STATUS_TEXT[application.status];
    const job = `${application.driveRole.jobRole} at ${application.driveRole.drive.company.name}`;
    return {
      studentId: application.studentId,
      type: 'APPLICATION_STATUS',
      title: text.title,
      message: clip(text.message(job, application.rejectionReason)),
      driveRoleId: application.driveRoleId,
      applicationId: application.id,
      applicationStatus: application.status,
    };
  });

  return saveAndPublish(rows);
};

export const queueApplicationNotifications = (applicationIds) =>
  runLater('application', () => notifyApplicationUpdates(applicationIds));

// ---------------------------------------------------------------------------
// Announcements

// Saves an announcement as a notification for each student and returns how many have it.
// Unlike the senders above this is awaited, so the sender sees the real count; only the
// live push runs afterwards. Safe to repeat: a student never gets the same one twice.
export const notifyAnnouncement = async ({ id, title, message }, studentIds) => {
  const created = await prisma.notification.createManyAndReturn({
    data: studentIds.map((studentId) => ({
      studentId,
      type: 'ANNOUNCEMENT',
      title,
      message: clip(message),
      announcementId: id,
      dedupeKey: `ANNOUNCEMENT:${studentId}:${id}`,
    })),
    skipDuplicates: true,
    select: { ...notificationSelect, studentId: true },
  });
  if (created.length > 0) runLater('announcement', () => publish(created));
  return prisma.notification.count({ where: { announcementId: id, studentId: { in: studentIds } } });
};
