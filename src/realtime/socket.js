import { Server } from 'socket.io';
import prisma from '../db.js';
import { authenticateAccessToken, isAuthError } from '../middleware/auth.js';

// Real-time in-app notifications over Socket.IO. Students only for now.
//
// The client connects with its access token: io(API_URL, { auth: { token } }).
// Each student joins a private room, student:<studentId>, and receives:
//   notification:new     { notification, unread }  a new job, application update or announcement
//   notification:changed { unread }                one or more were marked as read
//
// Notifications are also saved in the database (see utils/notifications.js), so a
// student who is offline sees them on the next login; the socket only makes them live.

let io = null;

const studentRoom = (studentId) => `student:${studentId}`;

export const initRealtime = (httpServer, { corsOrigins }) => {
  io = new Server(httpServer, {
    cors: { origin: corsOrigins, methods: ['GET', 'POST'] },
  });

  io.use(async (socket, next) => {
    try {
      const user = await authenticateAccessToken(socket.handshake.auth?.token);
      if (user.role !== 'STUDENT') {
        return next(new Error('Live notifications are only available to students.'));
      }

      const student = await prisma.student.findUnique({
        where: { userUuid: user.userUuid },
        select: { id: true, status: true },
      });
      if (!student || student.status !== 'ACTIVE') {
        return next(new Error('Complete your student profile to get notifications.'));
      }

      socket.data.studentId = student.id;
      return next();
    } catch (error) {
      if (!isAuthError(error)) console.error('Socket login failed:', error.message);
      return next(new Error(isAuthError(error) ? error.message : 'Could not connect to notifications.'));
    }
  });

  io.on('connection', (socket) => {
    socket.join(studentRoom(socket.data.studentId));
  });

  return io;
};

// Whether the student has at least one tab connected to this server.
export const isStudentOnline = (studentId) => Boolean(io?.sockets.adapter.rooms.has(studentRoom(studentId)));

// Sends an event to every open tab of one student. A no-op before initRealtime runs
// (for example in scripts), so callers never need to check.
export const emitToStudent = (studentId, event, payload) => {
  io?.to(studentRoom(studentId)).emit(event, payload);
};
