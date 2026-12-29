import prisma from '../db.js';
import { resumeFields } from './resumeController.js';

const publicStudentFields = {
  id: true,
  userUuid: true,
  name: true,
  registrationNumber: true,
  departmentId: true,
  degreeId: true,
  batch: true,
  semester: true,
  cgpa: true,
  backlogs: true,
  placementEligible: true,
  phone: true,
  dateOfBirth: true,
  location: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  // The student's resume from the StudentResume table, or null.
  resume: { select: resumeFields },
};

const PLACEMENT_ELIGIBLE_ERROR_MESSAGE = 'placementEligible must be true or false';

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

const joinNames = (names) =>
  names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;

// Placement status shown in the students list, from the student's offers
// (applications with status SELECTED, most recent first) and the placementEligible flag.
const buildPlacementStatus = (offers, drivesApplied, placementEligible) => {
  if (offers.length > 0) {
    const [latest] = offers;
    const companies = [...new Set(offers.map(({ company }) => company))];

    return {
      status: 'PLACED',
      label: offers.length === 1 ? 'Placed' : `Placed +${offers.length - 1}`,
      message:
        offers.length === 1
          ? `Placed at ${latest.company} as ${latest.jobRole}.`
          : `Placed with ${offers.length} offers from ${joinNames(companies)}.`,
      offers: offers.length,
      offerDetails: offers,
    };
  }

  if (!placementEligible) {
    return {
      status: 'NOT_ELIGIBLE',
      label: 'Not placement eligible',
      message: 'Marked as not eligible for placements by the placement team.',
      offers: 0,
      offerDetails: [],
    };
  }

  return {
    status: 'NOT_PLACED',
    label: 'Not yet placed',
    message:
      drivesApplied === 0
        ? 'Eligible for placements. Has not applied to any drives yet.'
        : `Eligible for placements. Applied to ${plural(drivesApplied, 'drive')}, no offers yet.`,
    offers: 0,
    offerDetails: [],
  };
};

const NO_RESUME = {
  uploaded: false,
  label: 'Not yet uploaded',
  id: null,
  url: null,
  fileName: null,
  fileSize: null,
  mimeType: null,
  createdAt: null,
  updatedAt: null,
};

// resume is always an object, so the app never has to handle null.
const formatResume = (resume) => (resume ? { uploaded: true, label: 'Uploaded', ...resume } : NO_RESUME);

const isUuid = (value) =>
  typeof value === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value,
  );

// Letters (any language), spaces, dots, apostrophes and hyphens; starts with a letter. No digits.
const NAME_PATTERN = /^\p{L}[\p{L}\p{M}\s.'-]*$/u;
const NAME_RULES = 'can contain only letters, spaces, dots, apostrophes and hyphens (up to 150 characters)';

const isValidName = (value) =>
  typeof value === 'string' &&
  value.trim().length > 0 &&
  value.trim().length <= 150 &&
  NAME_PATTERN.test(value.trim());

const CGPA_ERROR_MESSAGE =
  'cgpa must be a number between 0 and 10 with at most 2 decimal places, or null';

// cgpa is optional: null clears it; otherwise 0–10 with up to 2 decimals (DECIMAL(4,2)).
const isValidCgpa = (value) =>
  value === null ||
  (typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= 10 &&
    Math.abs(Math.round(value * 100) - value * 100) < 1e-9);

const BACKLOGS_ERROR_MESSAGE = 'backlogs must be a whole number of 0 or more, or null';

// backlogs is optional: null clears it; otherwise a non-negative integer that fits a Postgres INTEGER.
const isValidBacklogs = (value) =>
  value === null || (Number.isInteger(value) && value >= 0 && value <= 2147483647);

const PHONE_ERROR_MESSAGE =
  'phone must be a valid 10-digit Indian mobile number starting with 6, 7, 8 or 9, or null';

// phone is optional: empty or null clears it. Otherwise an Indian mobile number: spaces and
// hyphens and a +91 / 91 / 0 prefix are allowed and removed, leaving 10 digits that start
// with 6–9. Returns the 10 digits to store, null to clear, or undefined when invalid.
const normalizePhone = (value) => {
  if (value === null || value === '') return null;
  if (typeof value !== 'string') return undefined;
  const digits = value.replace(/[\s-]/g, '').replace(/^(\+91|91|0)(?=\d{10}$)/, '');
  return /^[6-9]\d{9}$/.test(digits) ? digits : undefined;
};

// Prisma returns Decimal columns as Decimal objects (serialized as strings); expose a number.
const formatStudent = (student) =>
  student && {
    ...student,
    cgpa: student.cgpa === null ? null : Number(student.cgpa),
    resume: formatResume(student.resume),
  };

const validateStudentUser = async (userUuid) => {
  if (!isUuid(userUuid)) {
    return { status: 400, message: 'A valid userUuid is required' };
  }

  const user = await prisma.user.findUnique({
    where: { userUuid },
    select: { role: true, status: true },
  });

  if (!user) {
    return { status: 404, message: 'User not found' };
  }

  if (user.role !== 'STUDENT' || user.status !== 'ACTIVE') {
    return {
      status: 403,
      message: 'Only active users with the STUDENT role can access this API',
    };
  }

  return null;
};

const validateDegree = async (degreeId) => {
  if (!isUuid(degreeId)) {
    return { status: 400, message: 'degreeId must be a valid UUID' };
  }

  const degree = await prisma.degree.findUnique({
    where: { id: degreeId },
    select: { status: true },
  });

  if (!degree || degree.status !== 'ACTIVE') {
    return { status: 400, message: 'Active degree not found' };
  }

  return null;
};

const parseDate = (value) => {
  if (value === undefined || value === null || value === '') {
    return null;
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return null;
  }

  return date;
};

// Builds the database filter for the students list. A student whose cgpa or backlogs
// is empty never matches a cgpa or backlogs filter.
const buildStudentListWhere = ({
  departmentId,
  batch,
  cgpaMin,
  cgpaMax,
  backlogsMin,
  backlogsMax,
  search,
}) => {
  const where = {};

  if (departmentId) where.departmentId = departmentId;
  if (batch !== undefined) where.batch = batch;

  if (cgpaMin !== undefined || cgpaMax !== undefined) {
    where.cgpa = {};
    if (cgpaMin !== undefined) where.cgpa.gte = cgpaMin;
    if (cgpaMax !== undefined) where.cgpa.lte = cgpaMax;
  }

  if (backlogsMin !== undefined || backlogsMax !== undefined) {
    where.backlogs = {};
    if (backlogsMin !== undefined) where.backlogs.gte = backlogsMin;
    if (backlogsMax !== undefined) where.backlogs.lte = backlogsMax;
  }

  if (search) {
    const contains = { contains: search, mode: 'insensitive' };
    where.OR = [
      { name: contains },
      { registrationNumber: contains },
      { user: { email: contains } },
    ];
  }

  return where;
};

const DEFAULT_STUDENT_PAGE_SIZE = 10;
const PROFILE_PENDING_MESSAGE = 'Student has not completed their profile yet.';

// Only a search can match a student who has no profile: the other filters need profile fields.
const canMatchPendingStudents = ({
  departmentId,
  batch,
  cgpaMin,
  cgpaMax,
  backlogsMin,
  backlogsMax,
  placementStatus,
}) =>
  [departmentId, batch, cgpaMin, cgpaMax, backlogsMin, backlogsMax, placementStatus].every(
    (value) => value === undefined,
  );

// Active STUDENT accounts that have no student record yet, so they are shown as profile pending.
const getPendingStudentRows = async ({ search }) => {
  const users = await prisma.user.findMany({
    where: {
      role: 'STUDENT',
      status: 'ACTIVE',
      student: { is: null },
      ...(search && { email: { contains: search, mode: 'insensitive' } }),
    },
    select: { userUuid: true, email: true, createdAt: true },
  });

  return users.map((user) => ({
    id: null,
    userUuid: user.userUuid,
    email: user.email,
    name: null,
    registrationNumber: null,
    department: null,
    batch: null,
    semester: null,
    cgpa: null,
    backlogs: null,
    skills: [],
    drives: { applied: 0, applications: 0 },
    placementStatus: null,
    resume: NO_RESUME,
    status: 'ACTIVE',
    profileCompleted: false,
    profileMessage: PROFILE_PENDING_MESSAGE,
    createdAt: user.createdAt,
  }));
};

export const getStudents = async (req, res) => {
  try {
    const filters = req.validatedQuery ?? {};
    const [students, pendingRows] = await Promise.all([
      prisma.student.findMany({
        where: buildStudentListWhere(filters),
        select: {
          ...publicStudentFields,
          department: { select: { id: true, name: true } },
          user: { select: { email: true } },
          skills: { select: { skill: { select: { id: true, skill: true } } } },
          applications: {
            select: {
              status: true,
              updatedAt: true,
              driveRole: {
                select: {
                  driveId: true,
                  jobRole: true,
                  drive: { select: { company: { select: { name: true } } } },
                },
              },
            },
            orderBy: { updatedAt: 'desc' },
          },
        },
        orderBy: { createdAt: 'desc' },
      }),
      canMatchPendingStudents(filters) ? getPendingStudentRows(filters) : [],
    ]);

    const rows = students.map(({ skills, applications, user, ...student }) => {
      const offers = applications
        .filter(({ status }) => status === 'SELECTED')
        .map(({ driveRole }) => ({
          company: driveRole.drive.company.name,
          jobRole: driveRole.jobRole,
        }));
      const drivesApplied = new Set(applications.map(({ driveRole }) => driveRole.driveId)).size;

      return {
        ...formatStudent(student),
        // The student's login email, from their user account.
        email: user.email,
        skills: skills
          .map(({ skill }) => skill)
          .sort((a, b) => a.skill.localeCompare(b.skill)),
        drives: {
          applied: drivesApplied,
          applications: applications.length,
        },
        placementStatus: buildPlacementStatus(offers, drivesApplied, student.placementEligible),
        profileCompleted: true,
        profileMessage: null,
      };
    });

    // Placement status is worked out from applications, so it is filtered here.
    const studentRows = filters.placementStatus
      ? rows.filter(({ placementStatus }) => placementStatus.status === filters.placementStatus)
      : rows;
    const allRows = [...studentRows, ...pendingRows].sort(
      (a, b) => new Date(b.createdAt) - new Date(a.createdAt),
    );

    if (filters.page === undefined && filters.pageSize === undefined) {
      return res.status(200).json(allRows);
    }

    const pageSize = filters.pageSize ?? DEFAULT_STUDENT_PAGE_SIZE;
    const total = allRows.length;
    const totalPages = Math.ceil(total / pageSize);
    const page = filters.page ?? 1;

    return res.status(200).json({
      students: allRows.slice((page - 1) * pageSize, page * pageSize),
      pagination: { page, pageSize, total, totalPages },
    });
  } catch (error) {
    console.error('Failed to fetch students:', error.message);
    return res.status(500).json({ message: 'Failed to fetch students' });
  }
};

// Fixed choices for the CGPA, placement status and backlogs dropdowns. Each option
// carries the query parameters to send to GET /api/students.
const CGPA_RANGE_OPTIONS = [
  { value: 'BELOW_6', label: 'Below 6.0', cgpaMin: null, cgpaMax: 5.99 },
  { value: '6_TO_6.9', label: '6.0 - 6.9', cgpaMin: 6, cgpaMax: 6.99 },
  { value: '7_TO_7.9', label: '7.0 - 7.9', cgpaMin: 7, cgpaMax: 7.99 },
  { value: '8_TO_8.9', label: '8.0 - 8.9', cgpaMin: 8, cgpaMax: 8.99 },
  { value: '9_TO_10', label: '9.0 - 10.0', cgpaMin: 9, cgpaMax: 10 },
];

const PLACEMENT_STATUS_OPTIONS = [
  { value: 'PLACED', label: 'Placed' },
  { value: 'NOT_PLACED', label: 'Not yet placed' },
  { value: 'NOT_ELIGIBLE', label: 'Not placement eligible' },
];

const BACKLOG_OPTIONS = [
  { value: 'NONE', label: 'No Backlogs', backlogsMin: 0, backlogsMax: 0 },
  { value: '1', label: '1 Backlog', backlogsMin: 1, backlogsMax: 1 },
  { value: '2', label: '2 Backlogs', backlogsMin: 2, backlogsMax: 2 },
  { value: '3_PLUS', label: '3+ Backlogs', backlogsMin: 3, backlogsMax: null },
];

// Options for the filter bar on the students screen.
export const getStudentFilterOptions = async (req, res) => {
  try {
    const [departments, batches] = await Promise.all([
      prisma.department.findMany({
        where: { status: 'ACTIVE' },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
      prisma.student.findMany({
        where: { batch: { not: null } },
        distinct: ['batch'],
        select: { batch: true },
        orderBy: { batch: 'desc' },
      }),
    ]);

    return res.status(200).json({
      departments,
      batches: batches.map(({ batch }) => ({ value: batch, label: String(batch) })),
      cgpaRanges: CGPA_RANGE_OPTIONS,
      placementStatuses: PLACEMENT_STATUS_OPTIONS,
      backlogs: BACKLOG_OPTIONS,
    });
  } catch (error) {
    console.error('Failed to fetch student filter options:', error.message);
    return res.status(500).json({ message: 'Failed to fetch student filter options' });
  }
};

export const getStudentProfile = async (req, res) => {
  try {
    const { userId } = req.validatedQuery;

    if (req.user.role === 'STUDENT' && userId !== req.user.userUuid) {
      return res.status(403).json({
        message: 'You do not have permission to access this feature.',
      });
    }

    const userError = await validateStudentUser(userId);

    if (userError) {
      return res.status(userError.status).json({ message: userError.message });
    }

    const student = await prisma.student.findUnique({
      where: { userUuid: userId },
      select: publicStudentFields,
    });

    return res.status(200).json({ freshUser: !student, student: formatStudent(student) });
  } catch (error) {
    console.error('Failed to fetch student profile:', error.message);
    return res.status(500).json({ message: 'Failed to fetch student profile' });
  }
};

export const createStudent = async (req, res) => {
  try {
    const {
      userUuid,
      name,
      registrationNumber,
      departmentId,
      degreeId,
      batch,
      semester,
      cgpa,
      backlogs,
      placementEligible,
      phone,
      dateOfBirth,
      location,
    } = req.body;

    if (!userUuid || !registrationNumber) {
      return res.status(400).json({
        message: 'userUuid and registrationNumber are required',
      });
    }

    if (!isValidName(name)) {
      return res.status(400).json({
        message: `name is required and ${NAME_RULES}`,
      });
    }

    const userError = await validateStudentUser(userUuid);

    if (userError) {
      return res.status(userError.status).json({ message: userError.message });
    }

    const normalizedPhone = phone === undefined ? null : normalizePhone(phone);
    if (normalizedPhone === undefined) {
      return res.status(400).json({ message: PHONE_ERROR_MESSAGE });
    }

    if (typeof registrationNumber !== 'string' || !registrationNumber.trim()) {
      return res.status(400).json({
        message: 'registrationNumber is required',
      });
    }

    if (departmentId !== undefined && departmentId !== null && !isUuid(departmentId)) {
      return res.status(400).json({ message: 'departmentId must be a valid UUID' });
    }

    if (degreeId !== undefined && degreeId !== null) {
      const degreeError = await validateDegree(degreeId);

      if (degreeError) {
        return res.status(degreeError.status).json({ message: degreeError.message });
      }
    }

    if (cgpa !== undefined && !isValidCgpa(cgpa)) {
      return res.status(400).json({ message: CGPA_ERROR_MESSAGE });
    }

    if (backlogs !== undefined && !isValidBacklogs(backlogs)) {
      return res.status(400).json({ message: BACKLOGS_ERROR_MESSAGE });
    }

    if (placementEligible !== undefined && typeof placementEligible !== 'boolean') {
      return res.status(400).json({ message: PLACEMENT_ELIGIBLE_ERROR_MESSAGE });
    }

    const parsedDateOfBirth = parseDate(dateOfBirth);

    if (dateOfBirth && !parsedDateOfBirth) {
      return res.status(400).json({ message: 'dateOfBirth must be a valid date' });
    }

    const student = await prisma.student.create({
      data: {
        userUuid,
        name: name.trim(),
        registrationNumber: registrationNumber.trim(),
        departmentId: departmentId || null,
        degreeId: degreeId ?? null,
        batch: batch ?? null,
        semester: semester ?? null,
        cgpa: cgpa ?? null,
        backlogs: backlogs ?? null,
        placementEligible: placementEligible ?? true,
        phone: normalizedPhone,
        dateOfBirth: parsedDateOfBirth,
        location: location || null,
      },
      select: publicStudentFields,
    });

    return res.status(201).json(formatStudent(student));
  } catch (error) {
    if (error.code === 'P2002') {
      return res.status(409).json({
        message: 'A student already exists for this user or registration number already exists',
      });
    }

    if (error.code === 'P2003') {
      return res.status(400).json({ message: 'Department not found' });
    }

    console.error('Failed to create student:', error.message);
    return res.status(500).json({ message: 'Failed to create student' });
  }
};

export const updateStudent = async (req, res) => {
  try {
    const { id } = req.params;
    const {
      userUuid,
      name,
      registrationNumber,
      departmentId,
      degreeId,
      batch,
      semester,
      cgpa,
      backlogs,
      placementEligible,
      phone,
      dateOfBirth,
      location,
    } = req.body;

    if (!userUuid) {
      return res.status(400).json({ message: 'userUuid is required' });
    }

    const userError = await validateStudentUser(userUuid);

    if (userError) {
      return res.status(userError.status).json({ message: userError.message });
    }

    const data = {};

    if (name !== undefined) {
      if (!isValidName(name)) {
        return res.status(400).json({
          message: `name cannot be empty and ${NAME_RULES}`,
        });
      }
      data.name = name.trim();
    }

    if (registrationNumber !== undefined) {
      if (typeof registrationNumber !== 'string' || !registrationNumber.trim()) {
        return res.status(400).json({ message: 'registrationNumber cannot be empty' });
      }
      data.registrationNumber = registrationNumber.trim();
    }

    if (departmentId !== undefined) {
      if (departmentId !== null && !isUuid(departmentId)) {
        return res.status(400).json({ message: 'departmentId must be a valid UUID' });
      }
      data.departmentId = departmentId;
    }

    if (degreeId !== undefined) {
      if (degreeId !== null) {
        const degreeError = await validateDegree(degreeId);

        if (degreeError) {
          return res.status(degreeError.status).json({ message: degreeError.message });
        }
      }
      data.degreeId = degreeId;
    }

    if (batch !== undefined) data.batch = batch;
    if (semester !== undefined) data.semester = semester;

    if (cgpa !== undefined) {
      if (!isValidCgpa(cgpa)) {
        return res.status(400).json({ message: CGPA_ERROR_MESSAGE });
      }
      data.cgpa = cgpa;
    }

    if (backlogs !== undefined) {
      if (!isValidBacklogs(backlogs)) {
        return res.status(400).json({ message: BACKLOGS_ERROR_MESSAGE });
      }
      data.backlogs = backlogs;
    }

    if (placementEligible !== undefined) {
      if (typeof placementEligible !== 'boolean') {
        return res.status(400).json({ message: PLACEMENT_ELIGIBLE_ERROR_MESSAGE });
      }
      data.placementEligible = placementEligible;
    }

    if (phone !== undefined) {
      const normalizedPhone = normalizePhone(phone);
      if (normalizedPhone === undefined) {
        return res.status(400).json({ message: PHONE_ERROR_MESSAGE });
      }
      data.phone = normalizedPhone;
    }
    if (location !== undefined) data.location = location || null;

    if (dateOfBirth !== undefined) {
      const parsedDateOfBirth = parseDate(dateOfBirth);

      if (dateOfBirth && !parsedDateOfBirth) {
        return res.status(400).json({ message: 'dateOfBirth must be a valid date' });
      }

      data.dateOfBirth = parsedDateOfBirth;
    }

    if (Object.keys(data).length === 0) {
      return res.status(400).json({
        message: 'At least one student field is required to update',
      });
    }

    const student = await prisma.student.update({
      where: { id },
      data,
      select: publicStudentFields,
    });

    return res.status(200).json(formatStudent(student));
  } catch (error) {
    if (error.code === 'P2002') {
      return res.status(409).json({ message: 'Registration number already exists' });
    }

    if (error.code === 'P2003') {
      return res.status(400).json({ message: 'Department not found' });
    }

    if (error.code === 'P2025') {
      return res.status(404).json({ message: 'Student not found' });
    }

    console.error('Failed to update student:', error.message);
    return res.status(500).json({ message: 'Failed to update student' });
  }
};

export const deleteStudent = async (req, res) => {
  try {
    const { id } = req.params;

    const student = await prisma.student.update({
      where: { id },
      data: { status: 'INACTIVE' },
      select: publicStudentFields,
    });

    return res.status(200).json({
      message: 'Student marked as inactive',
      student: formatStudent(student),
    });
  } catch (error) {
    if (error.code === 'P2025') {
      return res.status(404).json({ message: 'Student not found' });
    }

    console.error('Failed to delete student:', error.message);
    return res.status(500).json({ message: 'Failed to delete student' });
  }
};
