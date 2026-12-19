import prisma from '../db.js';
import {
  createAccessToken,
  createRefreshToken,
  verifyRefreshToken,
} from '../middleware/auth.js';
import { hashPassword, verifyPassword } from '../utils/password.js';
import {
  checkNewUser,
  checkRecruiterCompany,
  checkRecruiterDetails,
  createOrRestoreUser,
  publicUserFields,
  recruiterUserSelect,
  saveRecruiterProfile,
  USER_ROLES as userRoles,
} from '../utils/userAccounts.js';

const plainTextAdminEmail = 'admin@lm.com';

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
        { recruiter: { name: contains } },
        { recruiter: { company: { name: contains } } },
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
          recruiter: { select: recruiterUserSelect },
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
      data: users.map(({ student, recruiter, ...user }) => ({
        ...user,
        // Students and recruiters have a name; other users have none yet.
        name: student?.name ?? recruiter?.name ?? null,
        student,
        // Recruiters only: { id, name, company: { id, name } }.
        recruiter,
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
    const checked = checkNewUser(req.body);

    if (checked.error) {
      return res.status(400).json({ message: checked.error });
    }

    const { email, password, role } = checked.value;

    // A recruiter also needs a name and an active company.
    let recruiterDetails = null;
    if (role === 'RECRUITER') {
      const details = checkRecruiterDetails(req.body);
      if (details.error) return res.status(400).json({ message: details.error });
      const companyError = await checkRecruiterCompany(prisma, details.value.companyId);
      if (companyError) return res.status(400).json({ message: companyError });
      recruiterDetails = details.value;
    }

    const hashedPassword = await hashPassword(password);

    // A deleted (inactive) user with this email is restored with the new password and
    // role, and keeps its old data.
    const result = await prisma.$transaction(async (tx) => {
      const saved = await createOrRestoreUser(tx, { email, hashedPassword, role });
      if (!saved || !recruiterDetails) return saved;
      return { ...saved, recruiter: await saveRecruiterProfile(tx, saved.user.userUuid, recruiterDetails) };
    });

    if (!result) {
      return res.status(409).json({ message: 'Email is already registered' });
    }

    return res.status(result.restored ? 200 : 201).json({
      ...result.user,
      ...(result.recruiter && { name: result.recruiter.name, recruiter: result.recruiter }),
      restored: result.restored,
    });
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
    const { email, password, role, status, name, companyId } = req.body ?? {};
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

    // A recruiter's name and company. Changing an account to RECRUITER needs both, unless
    // it already has a recruiter profile.
    let recruiterDetails = null;
    if (role !== undefined || name !== undefined || companyId !== undefined) {
      const existing = await prisma.user.findUnique({
        where: { userUuid },
        select: { role: true, recruiter: { select: { id: true } } },
      });
      if (!existing) return res.status(404).json({ message: 'User not found' });

      const isRecruiter = (role ?? existing.role) === 'RECRUITER';
      const sendsDetails = name !== undefined || companyId !== undefined;
      if (sendsDetails && !isRecruiter) {
        return res.status(400).json({ message: 'Name and company can only be set on recruiter accounts' });
      }
      if (isRecruiter && (sendsDetails || !existing.recruiter)) {
        const details = checkRecruiterDetails({ name, companyId }, { partial: Boolean(existing.recruiter) });
        if (details.error) return res.status(400).json({ message: details.error });
        if (details.value.companyId) {
          const companyError = await checkRecruiterCompany(prisma, details.value.companyId);
          if (companyError) return res.status(400).json({ message: companyError });
        }
        recruiterDetails = details.value;
      }
    }

    if (Object.keys(data).length === 0 && !recruiterDetails) {
      return res.status(400).json({
        message: 'At least one user field is required to update',
      });
    }

    const user = await prisma.$transaction(async (tx) => {
      const saved = Object.keys(data).length
        ? await tx.user.update({ where: { userUuid }, data, select: publicUserFields })
        : await tx.user.findUniqueOrThrow({ where: { userUuid }, select: publicUserFields });
      if (!recruiterDetails) return saved;
      const recruiter = await saveRecruiterProfile(tx, userUuid, recruiterDetails);
      return { ...saved, name: recruiter.name, recruiter };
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
