// Rules for creating user accounts, shared by single create (POST /api/users) and bulk
// create (POST /api/users/bulk), so both accept and reject exactly the same input.

export const USER_ROLES = ['STUDENT', 'PLACEMENT_OFFICER', 'ADMIN', 'RECRUITER'];
export const MIN_PASSWORD_LENGTH = 8;

export const publicUserFields = {
  userUuid: true,
  email: true,
  role: true,
  status: true,
  createdAt: true,
  updatedAt: true,
};

// Checks one new account. Returns { error } with a message for the person, or
// { value: { email, password, role } } with the email trimmed and lowercased.
export const checkNewUser = ({ email, password, role } = {}) => {
  if (!email || !password || !role) {
    return { error: 'Email, password, and role are required' };
  }
  if (typeof email !== 'string' || typeof password !== 'string') {
    return { error: 'Email and password must be strings' };
  }
  if (password.length < MIN_PASSWORD_LENGTH) {
    return { error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters long` };
  }
  if (!USER_ROLES.includes(role)) {
    return { error: `Role must be one of: ${USER_ROLES.join(', ')}` };
  }

  const normalizedEmail = email.trim().toLowerCase();
  if (!normalizedEmail.includes('@')) {
    return { error: 'A valid email is required' };
  }

  return { value: { email: normalizedEmail, password, role } };
};

// Restores a deleted (inactive) account with a new password and role. It keeps its old
// data; tokenVersion changes so no old login still works. `tx` must be a transaction.
export const restoreInactiveUser = async (tx, existing, { hashedPassword, role }) => {
  if (role === 'STUDENT' && existing.student) {
    await tx.student.update({ where: { id: existing.student.id }, data: { status: 'ACTIVE' } });
  }

  return tx.user.update({
    where: { userUuid: existing.userUuid },
    data: {
      password: hashedPassword,
      role,
      status: 'ACTIVE',
      tokenVersion: { increment: 1 },
    },
    select: publicUserFields,
  });
};

// What restoreInactiveUser needs to know about an existing account.
export const existingUserSelect = {
  userUuid: true,
  email: true,
  status: true,
  student: { select: { id: true } },
};

// Creates the account, or restores a deleted one with the same email. Returns null when
// an active account already has the email, else { user, restored }.
export const createOrRestoreUser = async (tx, { email, hashedPassword, role }) => {
  const existing = await tx.user.findUnique({ where: { email }, select: existingUserSelect });

  if (existing?.status === 'ACTIVE') return null;
  if (existing) {
    return { user: await restoreInactiveUser(tx, existing, { hashedPassword, role }), restored: true };
  }

  const user = await tx.user.create({
    data: { email, password: hashedPassword, role },
    select: publicUserFields,
  });
  return { user, restored: false };
};

// A recruiter account also has a name and the company they hire for.
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_RECRUITER_NAME = 150;

// Checks a recruiter's name and company. `partial`: only check the fields that were sent
// (editing an existing recruiter). Returns { error } or { value: { name?, companyId? } }.
export const checkRecruiterDetails = ({ name, companyId } = {}, { partial = false } = {}) => {
  const value = {};

  if (name !== undefined || !partial) {
    const trimmed = typeof name === 'string' ? name.trim().replace(/\s+/g, ' ') : '';
    if (!trimmed) return { error: 'Recruiter name is required' };
    if (!/\p{L}/u.test(trimmed)) return { error: 'Recruiter name must contain letters' };
    if (trimmed.length > MAX_RECRUITER_NAME) {
      return { error: `Recruiter name must be ${MAX_RECRUITER_NAME} characters or fewer` };
    }
    value.name = trimmed;
  }

  if (companyId !== undefined || !partial) {
    if (!companyId) return { error: 'Company is required for a recruiter' };
    if (typeof companyId !== 'string' || !UUID_PATTERN.test(companyId)) {
      return { error: 'Please choose a valid company' };
    }
    value.companyId = companyId;
  }

  return { value };
};

// Returns an error message when the company cannot take recruiters, else null.
export const checkRecruiterCompany = async (client, companyId) => {
  const company = await client.company.findUnique({ where: { id: companyId }, select: { status: true } });
  if (!company) return 'Company not found';
  if (company.status !== 'ACTIVE') return 'This company is inactive. Choose an active company.';
  return null;
};

export const recruiterUserSelect = {
  id: true,
  name: true,
  company: { select: { id: true, name: true } },
};

// Adds or updates the recruiter profile of an account. A new profile needs both name and
// companyId; an update may send either. `tx` must be a transaction.
export const saveRecruiterProfile = async (tx, userUuid, details) => {
  const existing = await tx.recruiter.findUnique({ where: { userUuid }, select: { id: true } });
  return existing
    ? tx.recruiter.update({ where: { userUuid }, data: details, select: recruiterUserSelect })
    : tx.recruiter.create({ data: { userUuid, ...details }, select: recruiterUserSelect });
};
