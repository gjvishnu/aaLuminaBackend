import prisma from '../db.js';
import { hashPassword } from '../utils/password.js';
import {
  checkNewUser,
  existingUserSelect,
  publicUserFields,
  restoreInactiveUser,
} from '../utils/userAccounts.js';

// Password hashing (scrypt) is slow on purpose and runs on Node's 4 worker threads, so
// hash a few at a time rather than all at once.
const HASH_CONCURRENCY = 4;

const mapWithConcurrency = async (items, limit, fn) => {
  const output = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      output[index] = await fn(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return output;
};

const ALREADY_REGISTERED = 'Email is already registered';

// POST /api/users/bulk (admin only). Body: { users: [{ email, password, role }] }.
// Uses the same rules as single create: each row is checked on its own; valid rows are
// created, a deleted (inactive) account with the same email is restored, and an email
// that already has an active account is skipped. Bad rows are reported, not fatal.
// Replies with one result per row, in upload order: created, restored, skipped or failed.
export const bulkCreateUsers = async (req, res) => {
  const { users } = req.body;

  const results = users.map((row, index) => ({
    row: index + 1,
    email: typeof row.email === 'string' ? row.email.trim().toLowerCase() : '',
    role: typeof row.role === 'string' ? row.role : '',
    status: 'failed',
    message: null,
  }));
  const setResult = (index, status, message = null) => {
    results[index].status = status;
    results[index].message = message;
  };

  // 1. Check every row, and catch the same email twice in this upload.
  const valid = [];
  const firstRowByEmail = new Map();
  users.forEach((row, index) => {
    const checked = checkNewUser(row);
    if (checked.error) {
      setResult(index, 'failed', checked.error);
      return;
    }
    if (checked.value.role === 'RECRUITER') {
      // A recruiter also needs a name and a company, which the upload does not have.
      setResult(index, 'failed', 'Recruiters need a name and a company. Add them one at a time with Create User.');
      return;
    }
    const { email } = checked.value;
    if (firstRowByEmail.has(email)) {
      setResult(index, 'failed', `Same email as row ${firstRowByEmail.get(email) + 1} of this upload`);
      return;
    }
    firstRowByEmail.set(email, index);
    valid.push({ index, ...checked.value });
  });

  try {
    // 2. Find accounts that already use these emails, in one query.
    const existing = valid.length
      ? await prisma.user.findMany({
          where: { email: { in: valid.map((row) => row.email) } },
          select: existingUserSelect,
        })
      : [];
    const existingByEmail = new Map(existing.map((user) => [user.email, user]));

    const toSave = [];
    for (const row of valid) {
      const account = existingByEmail.get(row.email);
      if (account?.status === 'ACTIVE') setResult(row.index, 'skipped', ALREADY_REGISTERED);
      else toSave.push({ ...row, existing: account ?? null });
    }

    // 3. Hash the passwords.
    const hashed = await mapWithConcurrency(toSave, HASH_CONCURRENCY, (row) => hashPassword(row.password));
    toSave.forEach((row, i) => { row.hashedPassword = hashed[i]; });

    // 4. Create the new accounts in one insert. An email taken since step 2 is skipped,
    // not an error.
    const fresh = toSave.filter((row) => !row.existing);
    const created = fresh.length
      ? await prisma.user.createManyAndReturn({
          data: fresh.map(({ email, hashedPassword, role }) => ({ email, password: hashedPassword, role })),
          select: publicUserFields,
          skipDuplicates: true,
        })
      : [];
    const createdEmails = new Set(created.map((user) => user.email));
    for (const row of fresh) {
      if (createdEmails.has(row.email)) setResult(row.index, 'created');
      else setResult(row.index, 'skipped', ALREADY_REGISTERED);
    }

    // 5. Restore deleted accounts, each in its own transaction, so one failure does not
    // undo the others.
    for (const row of toSave.filter((item) => item.existing)) {
      try {
        await prisma.$transaction((tx) =>
          restoreInactiveUser(tx, row.existing, { hashedPassword: row.hashedPassword, role: row.role }),
        );
        setResult(row.index, 'restored', 'A deleted account with this email was restored with the new password and role');
      } catch (error) {
        console.error(`Bulk create: could not restore ${row.email}:`, error.message);
        setResult(row.index, 'failed', 'Could not restore the deleted account with this email');
      }
    }
  } catch (error) {
    console.error('Bulk create: failed:', error.message);
    return res.status(500).json({ message: 'Failed to create the users. No new accounts were created.' });
  }

  const count = (status) => results.filter((result) => result.status === status).length;
  const summary = {
    total: results.length,
    created: count('created'),
    restored: count('restored'),
    skipped: count('skipped'),
    failed: count('failed'),
  };
  console.log(`Bulk create by ${req.user.email}:`, JSON.stringify(summary));

  return res.status(200).json({
    message: `${summary.created + summary.restored} of ${summary.total} users created`,
    summary,
    results,
  });
};
