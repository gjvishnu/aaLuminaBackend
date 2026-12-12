import express from 'express';
import cors from 'cors';
import prisma, { connectDatabase } from './db.js';
import adminRoutes from './routes/adminRoutes.js';
import applicationRoutes from './routes/applicationRoutes.js';
import recommendationRoutes from './routes/recommendationRoutes.js';
import reportRoutes from './routes/reportRoutes.js';
import companyRoutes from './routes/companyRoutes.js';
import degreeRoutes from './routes/degreeRoutes.js';
import departmentRoutes from './routes/departmentRoutes.js';
import detonatorRoutes from './routes/detonatorRoutes.js';
import driveRoutes from './routes/driveRoutes.js';
import jobRoutes from './routes/jobRoutes.js';
import skillRoutes from './routes/skillRoutes.js';
import studentRoutes from './routes/studentRoutes.js';
import userRoutes from './routes/userRoutes.js';

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(
  cors({
    origin: [
      'http://localhost:5173',
      'https://comfy-starship-4af953.netlify.app',
    ],
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  }),
);
app.use('/api/admin', adminRoutes);
app.use('/api/applications', applicationRoutes);
app.use('/api/recommendations', recommendationRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/companies', companyRoutes);
app.use('/api/degrees', degreeRoutes);
app.use('/api/departments', departmentRoutes);
app.use('/api/detonator', detonatorRoutes);
app.use('/api/drives', driveRoutes);
app.use('/api/jobs', jobRoutes);
app.use('/api/skills', skillRoutes);
app.use('/api/students', studentRoutes);
app.use('/api/users', userRoutes);

app.get('/', (req, res) => {
  res.send('Express server is running');
});

app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

const startServer = async () => {
  try {
    await connectDatabase();
    console.log('Connected to PostgreSQL database');

    app.listen(PORT, async (error) => {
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
  } catch (error) {
    console.error('Unable to connect to PostgreSQL database:', error.message);
    await prisma.$disconnect();
    process.exit(1);
  }
};

startServer();
