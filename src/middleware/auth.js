import { randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import prisma from '../db.js';

const getSecret = (name) => {
  if (process.env[name]) {
    return process.env[name];
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error(`${name} must be configured in production`);
  }

  console.warn(
    `${name} is not configured. A temporary development secret will be used; tokens expire when the server restarts.`,
  );
  return randomBytes(64).toString('hex');
};

const accessSecret = getSecret('JWT_ACCESS_SECRET');
const refreshSecret = getSecret('JWT_REFRESH_SECRET');

// Tokens carry no expiry: a login lasts until the user logs out or is made inactive.
const jwtOptions = { algorithm: 'HS256' };

const authMessages = {
  loginRequired: 'Please log in first to continue.',
  sessionExpired: 'Your session has expired. Please log in again.',
  invalidSession: 'We could not verify your login. Please log in again.',
  inactiveAccount: 'Your account is inactive. Please contact the administrator.',
  accessDenied: 'You do not have permission to access this feature.',
};

const signToken = (user, secret, tokenType) =>
  jwt.sign(
    {
      sub: user.userUuid,
      role: user.role,
      tokenVersion: user.tokenVersion ?? 0,
      tokenType,
    },
    secret,
    jwtOptions,
  );

export const createAccessToken = (user) =>
  signToken(user, accessSecret, 'access');

export const createRefreshToken = (user) =>
  signToken(user, refreshSecret, 'refresh');

export const verifyRefreshToken = (token) =>
  jwt.verify(token, refreshSecret, { algorithms: ['HS256'] });

// Password reset links. The signing key includes the user's current password hash and email,
// so a link stops working as soon as either changes: it can be used only once, and nothing
// has to be stored.
export const RESET_MINUTES = 30;

const resetSecret = (user) => `${accessSecret}:password-reset:${user.email}:${user.password}`;

export const createPasswordResetToken = (user) =>
  jwt.sign({ sub: user.userUuid, tokenType: 'password-reset' }, resetSecret(user), {
    algorithm: 'HS256',
    expiresIn: `${RESET_MINUTES}m`,
  });

// The active user a reset link belongs to, or null when it is invalid, expired or used.
export const readPasswordResetToken = async (token) => {
  // Not verified yet: only tells whose key to verify with.
  const userUuid = jwt.decode(token)?.sub;
  if (typeof userUuid !== 'string' || !/^[0-9a-f-]{36}$/i.test(userUuid)) return null;

  const user = await prisma.user.findUnique({
    where: { userUuid },
    select: { userUuid: true, email: true, password: true, status: true },
  });
  if (!user || user.status !== 'ACTIVE') return null;

  try {
    const payload = jwt.verify(token, resetSecret(user), { algorithms: ['HS256'] });
    return payload.tokenType === 'password-reset' ? user : null;
  } catch {
    return null;
  }
};

const getBearerToken = (req) => {
  const authorization = req.get('authorization');

  if (!authorization || !/^Bearer\s+\S+$/i.test(authorization)) {
    return null;
  }

  return authorization.replace(/^Bearer\s+/i, '').trim();
};

class AuthError extends Error {}

// Checks an access token and loads its user. Throws AuthError with the message to show.
// Used by requireAuth and by the Socket.IO handshake (realtime/socket.js).
export const authenticateAccessToken = async (token) => {
  if (!token) throw new AuthError(authMessages.loginRequired);

  let payload;
  try {
    payload = jwt.verify(token, accessSecret, { algorithms: ['HS256'] });
  } catch (error) {
    throw new AuthError(
      error.name === 'TokenExpiredError' ? authMessages.sessionExpired : authMessages.invalidSession,
    );
  }

  if (
    typeof payload === 'string' ||
    payload.tokenType !== 'access' ||
    typeof payload.sub !== 'string'
  ) {
    throw new AuthError(authMessages.invalidSession);
  }

  const user = await prisma.user.findUnique({
    where: { userUuid: payload.sub },
    select: {
      userUuid: true,
      email: true,
      role: true,
      status: true,
      tokenVersion: true,
    },
  });

  if (!user || payload.tokenVersion !== user.tokenVersion) {
    throw new AuthError(authMessages.invalidSession);
  }

  if (user.status !== 'ACTIVE') {
    throw new AuthError(authMessages.inactiveAccount);
  }

  return user;
};

export const isAuthError = (error) => error instanceof AuthError;

export const requireAuth = async (req, res, next) => {
  try {
    req.user = await authenticateAccessToken(getBearerToken(req));
    return next();
  } catch (error) {
    if (isAuthError(error)) {
      return res.status(401).json({ message: error.message });
    }
    console.error('Failed to check login:', error.message);
    return res.status(500).json({ message: 'Failed to check your login' });
  }
};

export const authorizeRoles = (...allowedRoles) => (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({ message: authMessages.loginRequired });
  }

  if (!allowedRoles.includes(req.user.role)) {
    return res.status(403).json({ message: authMessages.accessDenied });
  }

  return next();
};

