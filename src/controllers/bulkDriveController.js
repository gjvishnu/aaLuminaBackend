import prisma from '../db.js';
import { createRoleInTransaction } from './driveController.js';
import { bulkDriveSchema } from '../validators/bulkDriveValidator.js';
import { queueNewJobNotifications } from '../utils/notifications.js';

// A message for the person about why one drive could not be created.
class BulkDriveError extends Error {}

// Skills created by a bulk upload get this category and domain; edit them later on the
// Skills screen if needed.
const NEW_SKILL_GROUP = 'General';

const insensitive = (value) => ({ equals: value, mode: 'insensitive' });

const firstIssue = (error) => {
  const issue = error.issues[0];
  const path = issue.path
    .map((key, index) => (typeof key === 'number' ? (issue.path[index - 1] === 'roles' ? `role ${key + 1}` : `[${key}]`) : key))
    .filter((key) => key !== 'roles')
    .join(' › ');
  return path ? `${path}: ${issue.message}` : issue.message;
};

// Finds an active record by name, ignoring case, or creates it. A matching record that was
// deactivated is not brought back: the drive fails with a message instead.
const findOrCreate = async (tx, { model, field, value, label, data }) => {
  const existing = await tx[model].findFirst({
    where: { [field]: insensitive(value) },
    select: { id: true, status: true },
  });
  if (existing?.status === 'ACTIVE') return { id: existing.id, created: false };
  if (existing) throw new BulkDriveError(`${label} "${value}" is deactivated. Reactivate it or use another one.`);
  const created = await tx[model].create({ data: { [field]: value, ...data }, select: { id: true } });
  return { id: created.id, created: true };
};

const createOneDrive = async (tx, drive) => {
  const created = { company: null, departments: new Set(), skills: new Set() };

  // Company: an active one with this name, or a new one.
  let company = await tx.company.findFirst({
    where: { name: insensitive(drive.company.name), status: 'ACTIVE' },
    select: { id: true, name: true },
  });
  if (!company) {
    if (!drive.company.location) {
      throw new BulkDriveError(`Company "${drive.company.name}" does not exist yet: add its companyLocation so it can be created.`);
    }
    company = await tx.company.create({
      data: { name: drive.company.name, location: drive.company.location },
      select: { id: true, name: true },
    });
    created.company = company.name;
  }

  // The same company, date and venue already has a drive: most likely the same file
  // uploaded twice, so skip instead of creating a copy.
  const duplicate = await tx.campusDrive.findFirst({
    where: { companyId: company.id, driveDate: new Date(`${drive.driveDate}T00:00:00Z`), venue: insensitive(drive.venue) },
    select: { id: true },
  });
  if (duplicate) return { skipped: true, driveId: duplicate.id, company: company.name };

  const createdDrive = await tx.campusDrive.create({
    data: {
      companyId: company.id,
      driveDate: new Date(`${drive.driveDate}T00:00:00Z`),
      driveTime: drive.driveTime,
      venue: drive.venue,
      registrationEndDate: new Date(`${drive.registrationEndDate}T00:00:00Z`),
      status: drive.status,
    },
    select: { id: true },
  });

  for (const role of drive.roles) {
    const departmentIds = [];
    for (const departmentName of role.departments) {
      const department = await findOrCreate(tx, { model: 'department', field: 'name', value: departmentName, label: 'Department' });
      if (department.created) created.departments.add(departmentName);
      departmentIds.push(department.id);
    }
    const skillIds = [];
    for (const skillName of role.skills) {
      const skill = await findOrCreate(tx, {
        model: 'skill',
        field: 'skill',
        value: skillName,
        label: 'Skill',
        data: { category: NEW_SKILL_GROUP, domain: NEW_SKILL_GROUP },
      });
      if (skill.created) created.skills.add(skillName);
      skillIds.push(skill.id);
    }
    // Two names can point to the same record (e.g. "CSE" and "cse").
    await createRoleInTransaction(tx, createdDrive.id, {
      ...role,
      departments: [...new Set(departmentIds)],
      skillIds: [...new Set(skillIds)],
    });
  }

  return {
    skipped: false,
    driveId: createdDrive.id,
    company: company.name,
    created: { company: created.company, departments: [...created.departments], skills: [...created.skills] },
  };
};

// POST /api/drives/bulk (admin and placement officer). Body: { drives: [...] }, each drive
// with its roles; companies, departments and skills by name. Each drive is checked and
// created on its own, in its own transaction: a bad drive is reported and the rest are
// still created. Replies with one result per drive, in upload order:
// created, skipped (same company, date and venue already has a drive) or failed.
export const bulkCreateDrives = async (req, res) => {
  const results = [];

  for (const [index, input] of req.body.drives.entries()) {
    const base = {
      index: index + 1,
      ref: typeof input.ref === 'string' ? input.ref : null,
      company: typeof input.company?.name === 'string' ? input.company.name : '',
      roles: Array.isArray(input.roles) ? input.roles.length : 0,
    };

    const parsed = bulkDriveSchema.safeParse(input);
    if (!parsed.success) {
      results.push({ ...base, status: 'failed', message: firstIssue(parsed.error) });
      continue;
    }

    try {
      const outcome = await prisma.$transaction((tx) => createOneDrive(tx, parsed.data), {
        maxWait: 10_000,
        timeout: 30_000,
      });
      results.push(
        outcome.skipped
          ? { ...base, company: outcome.company, status: 'skipped', driveId: outcome.driveId, message: 'A drive for this company on this date at this venue already exists' }
          : { ...base, company: outcome.company, status: 'created', driveId: outcome.driveId, message: null, created: outcome.created },
      );
    } catch (error) {
      if (!(error instanceof BulkDriveError)) console.error(`Bulk drives: drive ${index + 1} failed:`, error.message);
      results.push({
        ...base,
        status: 'failed',
        message: error instanceof BulkDriveError || error.status ? error.message : 'Could not create this drive',
      });
    }
  }

  queueNewJobNotifications(results.filter((result) => result.status === 'created').map((result) => result.driveId));

  const count = (status) => results.filter((result) => result.status === status).length;
  const summary = {
    total: results.length,
    created: count('created'),
    skipped: count('skipped'),
    failed: count('failed'),
    rolesCreated: results.filter((result) => result.status === 'created').reduce((sum, result) => sum + result.roles, 0),
  };
  console.log(`Bulk drives by ${req.user.email}:`, JSON.stringify(summary));

  return res.status(200).json({
    message: `${summary.created} of ${summary.total} drives created`,
    summary,
    results,
  });
};
