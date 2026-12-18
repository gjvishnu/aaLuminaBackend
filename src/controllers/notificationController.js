import prisma from '../db.js';
import {
  formatNotification,
  markJobsListSeen,
  notificationSelect,
  publishUnreadChange,
  unreadCounts,
} from '../utils/notifications.js';

// The logged-in student's notifications. Students only for now; see utils/notifications.js.

const findStudentId = async (user) => {
  const student = await prisma.student.findUnique({
    where: { userUuid: user.userUuid },
    select: { id: true },
  });
  return student?.id ?? null;
};

const noStudentRecord = (res) =>
  res.status(404).json({ message: 'Complete your student profile to get notifications.' });

// GET /api/notifications
export const getNotifications = async (req, res) => {
  try {
    const studentId = await findStudentId(req.user);
    if (!studentId) return noStudentRecord(res);

    const { page, pageSize, type, unreadOnly } = req.validatedQuery;
    const where = { studentId };
    if (type) where.type = type;
    if (unreadOnly) where.readAt = null;

    const [total, notifications, unread] = await Promise.all([
      prisma.notification.count({ where }),
      prisma.notification.findMany({
        where,
        // Unread first, newest first.
        orderBy: [{ readAt: { sort: 'desc', nulls: 'first' } }, { createdAt: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: notificationSelect,
      }),
      unreadCounts(studentId),
    ]);

    return res.status(200).json({
      data: notifications.map(formatNotification),
      unread,
      pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    });
  } catch (error) {
    console.error('Failed to fetch notifications:', error.message);
    return res.status(500).json({ message: 'Failed to fetch notifications' });
  }
};

// PATCH /api/notifications/:id/read
export const markNotificationRead = async (req, res) => {
  try {
    const studentId = await findStudentId(req.user);
    if (!studentId) return noStudentRecord(res);

    const notification = await prisma.notification.findFirst({
      where: { id: req.params.id, studentId },
      select: { id: true, readAt: true },
    });
    if (!notification) return res.status(404).json({ message: 'Notification not found' });

    const updated = notification.readAt
      ? await prisma.notification.findUnique({ where: { id: notification.id }, select: notificationSelect })
      : await prisma.notification.update({
          where: { id: notification.id },
          data: { readAt: new Date() },
          select: notificationSelect,
        });
    if (!notification.readAt) await publishUnreadChange(studentId);

    return res.status(200).json({ notification: formatNotification(updated), unread: await unreadCounts(studentId) });
  } catch (error) {
    console.error('Failed to mark notification as read:', error.message);
    return res.status(500).json({ message: 'Failed to mark notification as read' });
  }
};

// PATCH /api/notifications/read-all
// Marks every application update (or, with ?type=ANNOUNCEMENT, every announcement) as read. New-job notifications are left alone: they clear
// when the student opens the Jobs screen or the job.
export const markAllUpdatesRead = async (req, res) => {
  try {
    const studentId = await findStudentId(req.user);
    if (!studentId) return noStudentRecord(res);

    const { count } = await prisma.notification.updateMany({
      where: { studentId, type: req.validatedQuery.type, readAt: null },
      data: { readAt: new Date() },
    });
    if (count > 0) await publishUnreadChange(studentId);

    return res.status(200).json({ updated: count, unread: await unreadCounts(studentId) });
  } catch (error) {
    console.error('Failed to mark notifications as read:', error.message);
    return res.status(500).json({ message: 'Failed to mark notifications as read' });
  }
};

// PATCH /api/notifications/jobs-seen
// The student opened the Jobs screen: their new-job notifications are marked as seen and
// read, which clears the sidebar's "New update" badge and the new jobs in the bell.
export const markJobsSeen = async (req, res) => {
  try {
    const studentId = await findStudentId(req.user);
    if (!studentId) return noStudentRecord(res);

    const updated = await markJobsListSeen(studentId);
    return res.status(200).json({ updated, unread: await unreadCounts(studentId) });
  } catch (error) {
    console.error('Failed to mark new jobs as seen:', error.message);
    return res.status(500).json({ message: 'Failed to mark new jobs as seen' });
  }
};
