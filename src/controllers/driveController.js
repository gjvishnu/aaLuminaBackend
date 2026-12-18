import prisma from '../db.js';
import { meetsRoleCriteria } from '../utils/roleEligibility.js';
import { queueNewJobNotifications } from '../utils/notifications.js';
import { jdFileFields } from './driveJdController.js';

class DriveInputError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const companyFields = {
  id: true,
  name: true,
  website: true,
  description: true,
  location: true,
  status: true,
};

const departmentFields = {
  id: true,
  name: true,
  status: true,
};

const skillFields = {
  id: true,
  skill: true,
  category: true,
  domain: true,
  status: true,
};

const roleDetailInclude = {
  departments: {
    include: { department: { select: departmentFields } },
  },
  skills: {
    include: { skill: { select: skillFields } },
  },
  // The uploaded JD PDF's name and size (null when there is none); never the file itself.
  jdFile: { select: jdFileFields },
};

const driveDetailInclude = {
  company: { select: companyFields },
  roles: {
    orderBy: { createdAt: 'asc' },
    include: roleDetailInclude,
  },
};

const dateOnly = (value) => {
  const date = new Date(value);
  date.setUTCHours(0, 0, 0, 0);
  return date;
};

const formatRole = (role) => ({
  ...role,
  minimumCgpa: role.minimumCgpa === null ? null : Number(role.minimumCgpa),
  departments: role.departments?.map(({ department }) => department) ?? [],
  skills: role.skills?.map(({ skill }) => skill) ?? [],
  jdFile: role.jdFile ?? null,
});

const formatDrive = (drive) => ({
  ...drive,
  roles: drive.roles.map(formatRole),
});

// For each role: how many students meet its criteria ("eligible"), how many applied
// (any status except WITHDRAWN), and how many eligible students have not applied.
// Only ACTIVE students who are placement eligible count as eligible.
const getRoleApplicationCounts = async (roles) => {
  if (roles.length === 0) return new Map();

  const roleIds = roles.map(({ id }) => id);
  const [students, applications] = await Promise.all([
    prisma.student.findMany({
      where: { status: 'ACTIVE', placementEligible: true },
      select: {
        id: true,
        cgpa: true,
        backlogs: true,
        departmentId: true,
        batch: true,
        skills: { select: { skillId: true } },
      },
    }),
    prisma.jobApplication.findMany({
      where: { driveRoleId: { in: roleIds }, status: { not: 'WITHDRAWN' } },
      select: { driveRoleId: true, studentId: true },
    }),
  ]);

  const candidates = students.map((student) => ({
    id: student.id,
    cgpa: student.cgpa === null ? null : Number(student.cgpa),
    backlogs: student.backlogs,
    departmentId: student.departmentId,
    batch: student.batch,
    skillIds: new Set(student.skills.map(({ skillId }) => skillId)),
  }));

  const applicantsByRole = new Map(roleIds.map((roleId) => [roleId, new Set()]));
  for (const { driveRoleId, studentId } of applications) {
    applicantsByRole.get(driveRoleId).add(studentId);
  }

  return new Map(
    roles.map((role) => {
      const criteria = {
        minimumCgpa: role.minimumCgpa === null ? null : Number(role.minimumCgpa),
        maximumBacklogs: role.maximumBacklogs,
        graduationYears: role.graduationYears,
        departmentIds: role.departments.map(({ departmentId }) => departmentId),
        skillIds: role.skills.map(({ skillId }) => skillId),
      };
      const eligibleIds = candidates
        .filter((student) => meetsRoleCriteria(student, criteria))
        .map(({ id }) => id);
      const applicants = applicantsByRole.get(role.id);

      return [
        role.id,
        {
          eligible: eligibleIds.length,
          applied: applicants.size,
          notApplied: eligibleIds.filter((id) => !applicants.has(id)).length,
        },
      ];
    }),
  );
};

const handleError = (res, error, resource) => {
  if (error instanceof DriveInputError) {
    return res.status(error.status).json({ message: error.message });
  }

  if (error.code === 'P2002') {
    return res.status(409).json({ message: 'A duplicate record was detected' });
  }

  if (error.code === 'P2003') {
    return res.status(400).json({ message: 'A referenced record does not exist' });
  }

  if (error.code === 'P2025') {
    return res.status(404).json({ message: `${resource} not found` });
  }

  console.error(`${resource} request failed:`, error.message);
  return res.status(500).json({ message: `Failed to process ${resource.toLowerCase()} request` });
};

const ensureCompany = async (tx, companyId) => {
  const company = await tx.company.findUnique({
    where: { id: companyId },
    select: companyFields,
  });

  if (!company || company.status !== 'ACTIVE') {
    throw new DriveInputError('Active company not found', 404);
  }
};

const resolveDepartmentIds = async (tx, departmentIds) => {
  const departments = await tx.department.findMany({
    where: { id: { in: departmentIds }, status: 'ACTIVE' },
    select: { id: true },
  });

  const found = new Set(departments.map((department) => department.id));
  const missing = departmentIds.find((departmentId) => !found.has(departmentId));

  if (missing) {
    throw new DriveInputError(`Active department not found: ${missing}`, 404);
  }

  return departmentIds;
};

const resolveSkillIds = async (tx, skillIds) => {
  if (skillIds.length === 0) {
    return [];
  }

  const skills = await tx.skill.findMany({
    where: { id: { in: skillIds }, status: 'ACTIVE' },
    select: { id: true },
  });

  const found = new Set(skills.map((skill) => skill.id));
  const missing = skillIds.find((skillId) => !found.has(skillId));

  if (missing) {
    throw new DriveInputError(`Active skill not found: ${missing}`, 404);
  }

  return skillIds;
};

const roleScalarData = (roleInput, includeDefaults = false) => {
  const data = {};
  const fields = [
    'jobRole',
    'jobLocation',
    'jobType',
    'ctcPackage',
    'numberOfOpenings',
    'graduationYears',
    'minimumCgpa',
    'maximumBacklogs',
    'degrees',
    'otherCriteria',
    'jobDescription',
    'jdPdfUrl',
    'selectionProcesses',
  ];

  for (const field of fields) {
    if (includeDefaults || Object.hasOwn(roleInput, field)) {
      data[field] = roleInput[field] ?? null;
    }
  }

  if (includeDefaults) {
    data.jobLocation ??= null;
    data.minimumCgpa ??= null;
    data.maximumBacklogs ??= null;
    data.jdPdfUrl ??= null;
  }

  return data;
};

// Also used by bulk drive create (bulkDriveController.js).
export const createRoleInTransaction = async (tx, driveId, roleInput) => {
  const departmentIds = await resolveDepartmentIds(tx, roleInput.departments);
  const skillIds = await resolveSkillIds(tx, roleInput.skillIds);

  const role = await tx.driveRole.create({
    data: {
      driveId,
      ...roleScalarData(roleInput, true),
    },
    select: { id: true },
  });

  if (departmentIds.length > 0) {
    await tx.driveRoleDepartment.createMany({
      data: departmentIds.map((departmentId) => ({
        driveRoleId: role.id,
        departmentId,
      })),
    });
  }

  if (skillIds.length > 0) {
    await tx.driveRoleSkill.createMany({
      data: skillIds.map((skillId) => ({
        driveRoleId: role.id,
        skillId,
      })),
    });
  }

  return role.id;
};

const getDriveInTransaction = (tx, id) =>
  tx.campusDrive.findUnique({
    where: { id },
    include: driveDetailInclude,
  });

export const createDrive = async (req, res) => {
  try {
    const input = req.body;
    const drive = await prisma.$transaction(async (tx) => {
      await ensureCompany(tx, input.companyId);

      const createdDrive = await tx.campusDrive.create({
        data: {
          companyId: input.companyId,
          driveDate: input.driveDate,
          driveTime: input.driveTime,
          venue: input.venue,
          registrationEndDate: input.registrationEndDate ?? null,
          status: input.status,
        },
      });

      const roleIds = [];
      for (const role of input.roles) {
        roleIds.push(await createRoleInTransaction(tx, createdDrive.id, role));
      }

      // Roles created in one transaction share a createdAt, so put them back in the order
      // they were sent: the app matches each role to its JD PDF upload by position.
      const created = await getDriveInTransaction(tx, createdDrive.id);
      created.roles.sort((a, b) => roleIds.indexOf(a.id) - roleIds.indexOf(b.id));
      return created;
    });

    // Notifies matching students when the drive is created as Upcoming or Ongoing.
    queueNewJobNotifications([drive.id]);
    return res.status(201).json(formatDrive(drive));
  } catch (error) {
    return handleError(res, error, 'Campus drive');
  }
};

export const listDrives = async (req, res) => {
  try {
    const {
      page,
      pageSize,
      search,
      companyId,
      status,
      driveDate,
      driveDateFrom,
      driveDateTo,
      jobRole,
      jobType,
    } = req.validatedQuery ?? req.query;

    const driveWhere = {};

    if (companyId) driveWhere.companyId = companyId;
    if (status) driveWhere.status = status;

    if (driveDate || driveDateFrom || driveDateTo) {
      driveWhere.driveDate = {};
      if (driveDate) {
        driveWhere.driveDate.equals = dateOnly(driveDate);
      } else {
        if (driveDateFrom) driveWhere.driveDate.gte = dateOnly(driveDateFrom);
        if (driveDateTo) driveWhere.driveDate.lte = dateOnly(driveDateTo);
      }
    }

    const roleWhere = { drive: driveWhere };

    if (jobRole || jobType) {
      if (jobRole) roleWhere.jobRole = { contains: jobRole, mode: 'insensitive' };
      if (jobType) roleWhere.jobType = jobType;
    }

    if (search) {
      const contains = { contains: search, mode: 'insensitive' };
      roleWhere.OR = [
        { jobRole: contains },
        { jobLocation: contains },
        { drive: { venue: contains } },
        { drive: { company: { name: contains } } },
      ];
    }

    const [total, roles] = await prisma.$transaction([
      prisma.driveRole.count({ where: roleWhere }),
      prisma.driveRole.findMany({
        where: roleWhere,
        select: {
          id: true,
          jobRole: true,
          jobLocation: true,
          jobType: true,
          ctcPackage: true,
          numberOfOpenings: true,
          // Criteria, for the eligible / applied / not applied counts.
          minimumCgpa: true,
          maximumBacklogs: true,
          graduationYears: true,
          departments: { select: { departmentId: true } },
          skills: { select: { skillId: true } },
          drive: {
            select: {
              id: true,
              companyId: true,
              driveDate: true,
              driveTime: true,
              venue: true,
              registrationEndDate: true,
              status: true,
              createdAt: true,
              updatedAt: true,
              company: { select: companyFields },
            },
          },
        },
        orderBy: [
          { drive: { driveDate: 'asc' } },
          { drive: { driveTime: 'asc' } },
          { createdAt: 'asc' },
        ],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    const countsByRole = await getRoleApplicationCounts(roles);

    const data = roles.map((role) => ({
      ...countsByRole.get(role.id),
      id: role.drive.id,
      companyId: role.drive.companyId,
      driveDate: role.drive.driveDate,
      driveTime: role.drive.driveTime,
      venue: role.drive.venue,
      registrationEndDate: role.drive.registrationEndDate,
      status: role.drive.status,
      createdAt: role.drive.createdAt,
      updatedAt: role.drive.updatedAt,
      company: role.drive.company,
      roles: [
        {
          id: role.id,
          jobRole: role.jobRole,
          jobLocation: role.jobLocation,
          jobType: role.jobType,
          ctcPackage: role.ctcPackage,
          numberOfOpenings: role.numberOfOpenings,
          ...countsByRole.get(role.id),
        },
      ],
    }));

    return res.status(200).json({
      data,
      pagination: {
        page,
        pageSize,
        total,
        totalPages: Math.ceil(total / pageSize),
      },
    });
  } catch (error) {
    return handleError(res, error, 'Campus drive');
  }
};

export const getDrive = async (req, res) => {
  try {
    const drive = await prisma.campusDrive.findUnique({
      where: { id: req.params.id },
      include: driveDetailInclude,
    });

    if (!drive) {
      return res.status(404).json({ message: 'Campus drive not found' });
    }

    return res.status(200).json(formatDrive(drive));
  } catch (error) {
    return handleError(res, error, 'Campus drive');
  }
};

export const updateDrive = async (req, res) => {
  try {
    const { id } = req.params;
    const input = req.body;

    if (Object.keys(input).length === 0) {
      return res.status(400).json({ message: 'At least one drive field is required to update' });
    }

    const drive = await prisma.$transaction(async (tx) => {
      if (input.companyId) await ensureCompany(tx, input.companyId);

      // Only checked when a date changes, so other edits still work on older drives.
      if (input.driveDate !== undefined || input.registrationEndDate !== undefined) {
        const current = await tx.campusDrive.findUnique({
          where: { id },
          select: { driveDate: true, registrationEndDate: true },
        });
        if (!current) throw new DriveInputError('Campus drive not found', 404);

        const driveDate = input.driveDate ?? current.driveDate;
        const registrationEndDate =
          input.registrationEndDate === undefined ? current.registrationEndDate : input.registrationEndDate;
        if (registrationEndDate && registrationEndDate > driveDate) {
          throw new DriveInputError('registrationEndDate cannot be after driveDate');
        }
      }

      await tx.campusDrive.update({
        where: { id },
        data: input,
      });

      return getDriveInTransaction(tx, id);
    });

    // A drive leaving Draft (or reopening, or a later apply-by date) can put its jobs in
    // front of students for the first time; students already told are skipped.
    queueNewJobNotifications([id]);
    return res.status(200).json(formatDrive(drive));
  } catch (error) {
    return handleError(res, error, 'Campus drive');
  }
};

export const deleteDrive = async (req, res) => {
  try {
    await prisma.campusDrive.delete({ where: { id: req.params.id } });
    return res.status(200).json({ message: 'Campus drive deleted successfully' });
  } catch (error) {
    return handleError(res, error, 'Campus drive');
  }
};

export const addRole = async (req, res) => {
  try {
    const role = await prisma.$transaction(async (tx) => {
      const drive = await tx.campusDrive.findUnique({
        where: { id: req.params.id },
        select: { id: true },
      });

      if (!drive) {
        throw new DriveInputError('Campus drive not found', 404);
      }

      const roleId = await createRoleInTransaction(tx, drive.id, req.body);
      return tx.driveRole.findUnique({
        where: { id: roleId },
        include: roleDetailInclude,
      });
    });

    queueNewJobNotifications([req.params.id]);
    return res.status(201).json(formatRole(role));
  } catch (error) {
    return handleError(res, error, 'Drive role');
  }
};

export const updateRole = async (req, res) => {
  try {
    const { id: driveId, roleId } = req.params;
    const input = req.body;
    const relationFields = ['departments', 'skillIds'];
    const scalarInput = { ...input };
    relationFields.forEach((field) => delete scalarInput[field]);

    if (Object.keys(input).length === 0) {
      return res.status(400).json({ message: 'At least one role field is required to update' });
    }

    const role = await prisma.$transaction(async (tx) => {
      const existingRole = await tx.driveRole.findFirst({
        where: { id: roleId, driveId },
        select: { id: true },
      });

      if (!existingRole) {
        throw new DriveInputError('Drive role not found for this campus drive', 404);
      }

      if (Object.keys(scalarInput).length > 0) {
        const data = roleScalarData(scalarInput);
        // A role has either a typed JD or a PDF. Typed text replaces any PDF; a new JD link
        // replaces the typed text. Either one (or clearing the link) drops an uploaded PDF.
        const setsText = Boolean(scalarInput.jobDescription);
        const setsLink = Object.hasOwn(scalarInput, 'jdPdfUrl');
        if (setsText && !setsLink) data.jdPdfUrl = null;
        if (scalarInput.jdPdfUrl) data.jobDescription = null;
        if (setsText || setsLink) {
          await tx.driveRoleJdFile.deleteMany({ where: { driveRoleId: roleId } });
        }

        await tx.driveRole.update({
          where: { id: roleId },
          data,
        });
      }

      if (input.departments !== undefined) {
        const departmentIds = await resolveDepartmentIds(tx, input.departments);
        await tx.driveRoleDepartment.deleteMany({ where: { driveRoleId: roleId } });
        if (departmentIds.length > 0) {
          await tx.driveRoleDepartment.createMany({
            data: departmentIds.map((departmentId) => ({ driveRoleId: roleId, departmentId })),
          });
        }
      }

      if (input.skillIds !== undefined) {
        const skillIds = await resolveSkillIds(tx, input.skillIds);
        await tx.driveRoleSkill.deleteMany({ where: { driveRoleId: roleId } });
        if (skillIds.length > 0) {
          await tx.driveRoleSkill.createMany({
            data: skillIds.map((skillId) => ({ driveRoleId: roleId, skillId })),
          });
        }
      }

      return tx.driveRole.findUnique({
        where: { id: roleId },
        include: roleDetailInclude,
      });
    });

    // Changed criteria can make more students match this job.
    queueNewJobNotifications([driveId]);
    return res.status(200).json(formatRole(role));
  } catch (error) {
    return handleError(res, error, 'Drive role');
  }
};

export const deleteRole = async (req, res) => {
  try {
    const role = await prisma.driveRole.findFirst({
      where: { id: req.params.roleId, driveId: req.params.id },
      select: { id: true },
    });

    if (!role) {
      return res.status(404).json({ message: 'Drive role not found for this campus drive' });
    }

    await prisma.driveRole.delete({ where: { id: role.id } });
    return res.status(200).json({ message: 'Drive role deleted successfully' });
  } catch (error) {
    return handleError(res, error, 'Drive role');
  }
};

// Change of a count against last year, for the "vs last year" line on a summary card.
const buildYearChange = (current, previous) => {
  if (current === previous) return { value: 0, direction: 'flat', label: 'No change vs last year' };
  if (previous === 0) return { value: null, direction: 'up', label: 'New this year' };
  const change = Math.round(((current - previous) / previous) * 1000) / 10;
  return {
    value: change,
    direction: change > 0 ? 'up' : 'down',
    label: `${Math.abs(change).toFixed(1)}% vs last year`,
  };
};

const formatCardDate = (date) =>
  new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(date);

// GET /api/drives/summary: the four cards at the top of the Campus Drives screen.
// Values cover every drive; "vs last year" compares drives dated this calendar year
// with those dated last year (UTC).
export const getDriveSummary = async (req, res) => {
  try {
    const thisYear = new Date().getUTCFullYear();
    const yearRange = (year) => ({ gte: new Date(Date.UTC(year, 0, 1)), lt: new Date(Date.UTC(year + 1, 0, 1)) });
    const counted = { status: { not: 'WITHDRAWN' } };
    const today = dateOnly(new Date());

    const [drives, applications, applicationsThisYear, applicationsLastYear] = await Promise.all([
      prisma.campusDrive.findMany({ select: { status: true, driveDate: true } }),
      prisma.jobApplication.count({ where: counted }),
      prisma.jobApplication.count({
        where: { ...counted, driveRole: { drive: { driveDate: yearRange(thisYear) } } },
      }),
      prisma.jobApplication.count({
        where: { ...counted, driveRole: { drive: { driveDate: yearRange(thisYear - 1) } } },
      }),
    ]);

    const inYear = (year) => ({ driveDate }) => driveDate.getUTCFullYear() === year;
    const withStatus = (status) => (drive) => drive.status === status;
    const count = (list, ...predicates) => list.filter((item) => predicates.every((test) => test(item))).length;

    const upcoming = drives.filter(withStatus('UPCOMING'));
    const nextDrive = upcoming
      .map(({ driveDate }) => driveDate)
      .filter((date) => date >= today)
      .sort((a, b) => a - b)[0];

    return res.status(200).json({
      year: thisYear,
      cards: [
        {
          key: 'TOTAL_DRIVES',
          title: 'Total Drives',
          value: drives.length,
          change: buildYearChange(count(drives, inYear(thisYear)), count(drives, inYear(thisYear - 1))),
        },
        {
          key: 'UPCOMING_DRIVES',
          title: 'Upcoming Drives',
          value: upcoming.length,
          // Last year's drives are all in the past, so this card shows the next date instead.
          change: null,
          caption: nextDrive ? `Next on ${formatCardDate(nextDrive)}` : 'No upcoming dates',
        },
        {
          key: 'APPLICATIONS',
          title: 'Applications',
          value: applications,
          change: buildYearChange(applicationsThisYear, applicationsLastYear),
        },
        {
          key: 'COMPLETED_DRIVES',
          title: 'Completed Drives',
          value: count(drives, withStatus('COMPLETED')),
          change: buildYearChange(
            count(drives, withStatus('COMPLETED'), inYear(thisYear)),
            count(drives, withStatus('COMPLETED'), inYear(thisYear - 1)),
          ),
        },
      ],
    });
  } catch (error) {
    return handleError(res, error, 'Campus drive summary');
  }
};
