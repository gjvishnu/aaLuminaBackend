import express from 'express';
import cors from 'cors';
import prisma, { connectDatabase } from './db.js';
import adminRoutes from './routes/adminRoutes.js';
import announcementRoutes from './routes/announcementRoutes.js';
import applicationRoutes from './routes/applicationRoutes.js';
import recruiterRoutes from './routes/recruiterRoutes.js';
import recommendationRoutes from './routes/recommendationRoutes.js';
import reportRoutes from './routes/reportRoutes.js';
import companyRoutes from './routes/companyRoutes.js';
import degreeRoutes from './routes/degreeRoutes.js';
import departmentRoutes from './routes/departmentRoutes.js';
import detonatorRoutes from './routes/detonatorRoutes.js';
import driveRoutes from './routes/driveRoutes.js';
import jobRoutes from './routes/jobRoutes.js';
import notificationRoutes from './routes/notificationRoutes.js';
import skillRoutes from './routes/skillRoutes.js';
import studentRoutes from './routes/studentRoutes.js';
import userRoutes from './routes/userRoutes.js';
import { initRealtime } from './realtime/socket.js';

const app = express();
const PORT = process.env.PORT || 3000;
// Any website may call the API and open the notifications socket ('*'). This is safe
// because sign-in uses a Bearer token in the Authorization header, never cookies, so a
// request from another site carries no login unless it has the token.
const CORS_ORIGINS = '*';

// Bulk user upload sends up to 500 rows: allow a larger body there than the 100kb default.
app.use('/api/users/bulk', express.json({ limit: '1mb' }));
app.use('/api/drives/bulk', express.json({ limit: '2mb' }));
// Announcements carry their attachments base64 encoded (up to 18 MB of files in total).
app.use('/api/announcements', express.json({ limit: '30mb' }));
app.use(express.json());
app.use(
  cors({
    origin: CORS_ORIGINS,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  }),
);
app.use('/api/admin', adminRoutes);
app.use('/api/announcements', announcementRoutes);
app.use('/api/applications', applicationRoutes);
app.use('/api/recommendations', recommendationRoutes);
app.use('/api/recruiter', recruiterRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/companies', companyRoutes);
app.use('/api/degrees', degreeRoutes);
app.use('/api/departments', departmentRoutes);
app.use('/api/detonator', detonatorRoutes);
app.use('/api/drives', driveRoutes);
app.use('/api/jobs', jobRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/skills', skillRoutes);
app.use('/api/students', studentRoutes);
app.use('/api/users', userRoutes);

app.get('/', (req, res) => {
  res.send('Express server is running');
});

app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// A request body that is too large or not valid JSON: answer in JSON, like every other error.
app.use((error, req, res, next) => {
  if (error.type === 'entity.too.large') {
    return res.status(413).json({ message: 'The request is too large. Attachments must be 18 MB or smaller in total.' });
  }
  if (error.type === 'entity.parse.failed') {
    return res.status(400).json({ message: 'The request body is not valid JSON.' });
  }
  return next(error);
});

const startServer = async () => {
  try {
    await connectDatabase();
    console.log('Connected to PostgreSQL database');

    const server = app.listen(PORT, async (error) => {
      if (error) {
        console.error(
          error.code === 'EADDRINUSE'
            ? `Port ${PORT} is already in use. Stop the other process or set a different PORT.`
            : `Failed to start server: ${error.message}`,
        );
        await prisma.$disconnect();
        process.exit(1);
      }
      console.log(`Server listening on port ${PORT}`);
    });
    // Live notifications share the HTTP server and port.
    initRealtime(server, { corsOrigins: CORS_ORIGINS });
  } catch (error) {
    console.error('Unable to connect to PostgreSQL database:', error.message);
    await prisma.$disconnect();
    process.exit(1);
  }
};

startServer();
