import prisma from '../db.js';

export const resumeFields = {
  id: true,
  url: true,
  fileName: true,
  fileSize: true,
  createdAt: true,
  updatedAt: true,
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

// Adds the student's resume, or replaces it if they already have one.
export const saveResume = async (req, res) => {
  try {
    const { studentId } = req.params;
    const data = {
      url: req.body.url,
      fileName: req.body.fileName ?? null,
      fileSize: req.body.fileSize ?? null,
    };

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
  } catch (error) {
    console.error('Failed to save resume:', error.message);
    return res.status(500).json({ message: 'Failed to save resume' });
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
