import prisma from '../db.js';
import {
  createAccessToken,
  createRefreshToken,
  verifyRefreshToken,
} from '../middleware/auth.js';
import { hashPassword, verifyPassword } from '../utils/password.js';

const userRoles = ['STUDENT', 'PLACEMENT_OFFICER', 'ADMIN', 'RECRUITER'];
const plainTextAdminEmail = 'admin@lm.com';

const publicUserFields = {
  userUuid: true,
  email: true,
  role: true,
  status: true,
  createdAt: true,
  updatedAt: true,
};

// Batch options for the Actions screen: the current year and the 5 years before it.
const BATCH_YEARS = 6;

// GET /api/users: the Actions screen. Filters, search and paging run in the database;
// student details come with each student user.
export const getUsers = async (req, res) => {
  try {
    const { role, status, search, departmentId, batch, page, pageSize } = req.validatedQuery;

    const where = {};
    if (role) where.role = role;
    if (status) where.status = status;
    if (departmentId || batch !== undefined) {
      where.student = {
        ...(departmentId ? { departmentId } : {}),
        ...(batch !== undefined ? { batch } : {}),
      };
    }
    if (search) {
      const contains = { contains: search, mode: 'insensitive' };
      where.OR = [
        { email: contains },
        { student: { name: contains } },
        { student: { registrationNumber: contains } },
      ];
    }

    const [total, users, roleGroups, departments] = await Promise.all([
      prisma.user.count({ where }),
      prisma.user.findMany({
        where,
        select: {
          ...publicUserFields,
          student: {
            select: {
              id: true,
              name: true,
              registrationNumber: true,
              batch: true,
              semester: true,
              department: { select: { id: true, name: true } },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.user.groupBy({ by: ['role'], _count: { _all: true } }),
      prisma.department.findMany({
        where: { status: 'ACTIVE' },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
    ]);

    const roleCount = (key) => roleGroups.find((group) => group.role === key)?._count._all ?? 0;
    const thisYear = new Date().getUTCFullYear();

    return res.status(200).json({
      // Every user by role, ignoring the filters: the cards and the tab counts.
      summary: {
        students: roleCount('STUDENT'),
        placementOfficers: roleCount('PLACEMENT_OFFICER'),
        admins: roleCount('ADMIN'),
        recruiters: roleCount('RECRUITER'),
        total: userRoles.reduce((sum, key) => sum + roleCount(key), 0),
      },
      filters: {
        departments: departments.map(({ id, name }) => ({ value: id, label: name })),
        batches: Array.from({ length: BATCH_YEARS }, (_, index) => thisYear - index).map((year) => ({
          value: year,
          label: String(year),
        })),
        statuses: [
          { value: 'ACTIVE', label: 'Active' },
          { value: 'INACTIVE', label: 'Inactive' },
        ],
      },
      data: users.map(({ student, ...user }) => ({
        ...user,
        // Only students have a name; other users have none yet.
        name: student?.name ?? null,
        student,
      })),
      pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    });
  } catch (error) {
    console.error('Failed to fetch users:', error.message);
    return res.status(500).json({ message: 'Failed to fetch users' });
  }
};

export const createUser = async (req, res) => {
  try {
    const { email, password, role } = req.body;

    if (!email || !password || !role) {
      return res.status(400).json({
        message: 'Email, password, and role are required',
      });
    }

    if (typeof email !== 'string' || typeof password !== 'string') {
      return res.status(400).json({
        message: 'Email and password must be strings',
      });
    }

    if (password.length < 8) {
      return res.status(400).json({
        message: 'Password must be at least 8 characters long',
      });
    }

    if (!userRoles.includes(role)) {
      return res.status(400).json({
        message: `Role must be one of: ${userRoles.join(', ')}`,
      });
    }

    const normalizedEmail = email.trim().toLowerCase();

    if (!normalizedEmail.includes('@')) {
      return res.status(400).json({ message: 'A valid email is required' });
    }

    const hashedPassword = await hashPassword(password);

    const result = await prisma.$transaction(async (tx) => {
      const existing = await tx.user.findUnique({
        where: { email: normalizedEmail },
        select: { userUuid: true, status: true, student: { select: { id: true } } },
      });

      if (existing?.status === 'ACTIVE') return null;

      if (existing) {
        // A deleted (inactive) user with this email is restored with the new password and
        // role, and keeps its old data. tokenVersion changes so no old login still works.
        if (role === 'STUDENT' && existing.student) {
          await tx.student.update({ where: { id: existing.student.id }, data: { status: 'ACTIVE' } });
        }

        const user = await tx.user.update({
          where: { userUuid: existing.userUuid },
          data: {
            password: hashedPassword,
            role,
            status: 'ACTIVE',
            tokenVersion: { increment: 1 },
          },
          select: publicUserFields,
        });
        return { user, restored: true };
      }

      const user = await tx.user.create({
        data: { email: normalizedEmail, password: hashedPassword, role },
        select: publicUserFields,
      });
      return { user, restored: false };
    });

    if (!result) {
      return res.status(409).json({ message: 'Email is already registered' });
    }

    return res.status(result.restored ? 200 : 201).json({ ...result.user, restored: result.restored });
  } catch (error) {
    if (error.code === 'P2002') {
      return res.status(409).json({ message: 'Email is already registered' });
    }

    console.error('Failed to create user:', error.message);
    return res.status(500).json({ message: 'Failed to create user' });
  }
};

export const loginUser = async (req, res) => {
  try {
    const { email, password } = req.body ?? {};

    if (
      typeof email !== 'string' ||
      typeof password !== 'string' ||
      !email.trim() ||
      !password
    ) {
      return res.status(400).json({
        message: 'Email and password are required',
      });
    }

    const user = await prisma.user.findUnique({
      where: { email: email.trim().toLowerCase() },
      select: {
        ...publicUserFields,
        password: true,
        tokenVersion: true,
      },
    });

    if (!user || user.status !== 'ACTIVE') {
      return res.status(401).json({ message: 'Invalid email or password' });
    }

    // Seeded admins are hashed like every other user. An admin record created
    // before seeding may still store its password as plain text.
    const passwordMatches =
      (await verifyPassword(password, user.password)) ||
      (user.email === plainTextAdminEmail && user.password === password);

    if (!passwordMatches) {
      return res.status(401).json({ message: 'Invalid email or password' });
    }

    const {
      password: _password,
      tokenVersion: _tokenVersion,
      ...safeUser
    } = user;

    return res.status(200).json({
      message: 'Login successful',
      user: safeUser,
      accessToken: createAccessToken({ ...safeUser, tokenVersion: user.tokenVersion }),
      refreshToken: createRefreshToken({ ...safeUser, tokenVersion: user.tokenVersion }),
      tokenType: 'Bearer',
    });
  } catch (error) {
    console.error('Failed to login user:', error.message);
    return res.status(500).json({ message: 'Failed to login user' });
  }
};

export const refreshUserToken = async (req, res) => {
  try {
    const { refreshToken } = req.body ?? {};

    if (typeof refreshToken !== 'string' || !refreshToken.trim()) {
      return res.status(400).json({ message: 'refreshToken is required' });
    }

    const payload = verifyRefreshToken(refreshToken);

    if (
      typeof payload === 'string' ||
      payload.tokenType !== 'refresh' ||
      typeof payload.sub !== 'string'
    ) {
      return res.status(401).json({ message: 'Invalid refresh token' });
    }

    const user = await prisma.user.findUnique({
      where: { userUuid: payload.sub },
      select: {
        ...publicUserFields,
        tokenVersion: true,
      },
    });

    if (!user || payload.tokenVersion !== user.tokenVersion) {
      return res.status(401).json({
        message: 'Your refresh session is invalid or expired. Please log in again.',
      });
    }

    if (user.status !== 'ACTIVE') {
      return res.status(401).json({
        message: 'Your account is inactive. Please contact the administrator.',
      });
    }

    return res.status(200).json({
      accessToken: createAccessToken(user),
      refreshToken: createRefreshToken(user),
      tokenType: 'Bearer',
    });
  } catch (error) {
    return res.status(401).json({ message: 'Invalid or expired refresh token' });
  }
};

export const logoutUser = async (req, res) => {
  try {
    await prisma.user.update({
      where: { userUuid: req.user.userUuid },
      data: { tokenVersion: { increment: 1 } },
    });

    return res.status(200).json({
      message: 'Logout successful. All active tokens have been invalidated.',
    });
  } catch (error) {
    if (error.code === 'P2025') {
      return res.status(401).json({
        message: 'Your account could not be found. Please log in again.',
      });
    }

    console.error('Failed to logout user:', error.message);
    return res.status(500).json({ message: 'Failed to logout user' });
  }
};

export const updateUser = async (req, res) => {
  try {
    const { userUuid } = req.params;
    const { email, password, role, status } = req.body ?? {};
    const data = {};

    if (email !== undefined) {
      if (typeof email !== 'string' || !email.trim() || !email.includes('@')) {
        return res.status(400).json({ message: 'A valid email is required' });
      }
      data.email = email.trim().toLowerCase();
    }

    if (password !== undefined) {
      if (typeof password !== 'string' || password.length < 8) {
        return res.status(400).json({
          message: 'Password must be at least 8 characters long',
        });
      }
      data.password = await hashPassword(password);
    }

    if (role !== undefined) {
      if (!userRoles.includes(role)) {
        return res.status(400).json({
          message: `Role must be one of: ${userRoles.join(', ')}`,
        });
      }
      data.role = role;
    }

    if (status !== undefined) {
      if (!['ACTIVE', 'INACTIVE'].includes(status)) {
        return res.status(400).json({
          message: 'Status must be ACTIVE or INACTIVE',
        });
      }
      data.status = status;
    }

    if (Object.keys(data).length === 0) {
      return res.status(400).json({
        message: 'At least one user field is required to update',
      });
    }

    const user = await prisma.user.update({
      where: { userUuid },
      data,
      select: publicUserFields,
    });

    return res.status(200).json(user);
  } catch (error) {
    if (error.code === 'P2002') {
      return res.status(409).json({ message: 'Email is already registered' });
    }

    if (error.code === 'P2025') {
      return res.status(404).json({ message: 'User not found' });
    }

    console.error('Failed to update user:', error.message);
    return res.status(500).json({ message: 'Failed to update user' });
  }
};

export const deleteUser = async (req, res) => {
  try {
    const { userUuid } = req.params;

    const user = await prisma.user.update({
      where: { userUuid },
      data: { status: 'INACTIVE' },
      select: publicUserFields,
    });

    return res.status(200).json({
      message: 'User marked as inactive',
      user,
    });

  } catch (error) {
    if (error.code === 'P2025') {
      return res.status(404).json({ message: 'User not found' });
    }

    console.error('Failed to delete user:', error.message);
    return res.status(500).json({ message: 'Failed to delete user' });
  }
};
