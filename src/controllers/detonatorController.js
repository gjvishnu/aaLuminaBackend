import prisma, { seedAdminUser } from '../db.js';

// Detonator: wipes whole tables, for resetting test data. One handler per table.
// Each one runs in a transaction (all or nothing) and replies with what it deleted.

const detonate = (label, wipe) => async (req, res) => {
  try {
    // Remote databases can be slow, and a wipe touches many rows: allow 60s, not the default 5s.
    const deleted = await prisma.$transaction(wipe, { maxWait: 10_000, timeout: 60_000 });
    const counts = Object.entries(deleted)
      .map(([name, count]) => `${count} ${name}`)
      .join(', ');
    console.warn(`Detonator: ${req.user.email} deleted all ${label} (${counts})`);
    return res.status(200).json({ message: `All ${label} deleted`, deleted });
  } catch (error) {
    console.error(`Detonator: could not delete ${label}:`, error.message);
    return res.status(500).json({ message: `Could not delete ${label}` });
  }
};

// DELETE /api/detonator/all
// The full reset: empties every table in the database, so Lumina is back to a fresh
// install. Only Prisma's migration history is kept. Then the default admin account is
// created again, exactly as on first start, so someone can still log in. Every current
// login, including the admin who ran this, stops working.
// The tables are read from the database, so tables added later are wiped too.
export const detonateEverything = detonate('records', async (tx) => {
  const tables = await tx.$queryRaw`
    SELECT tablename FROM pg_tables
    WHERE schemaname = current_schema() AND tablename <> '_prisma_migrations'
    ORDER BY tablename
  `;
  const quote = (name) => `"${name.replaceAll('"', '""')}"`;

  let records = 0;
  for (const { tablename } of tables) {
    const [{ count }] = await tx.$queryRawUnsafe(`SELECT COUNT(*)::int AS count FROM ${quote(tablename)}`);
    records += count;
  }
  if (tables.length > 0) {
    await tx.$executeRawUnsafe(`TRUNCATE ${tables.map(({ tablename }) => quote(tablename)).join(', ')} CASCADE`);
  }
  await seedAdminUser(tx);

  return { tables: tables.length, records };
});

// DELETE /api/detonator/drives
// Deletes every campus drive. The database cascades this to each drive's roles, the
// roles' department and skill links, and every job application to those roles.
// Companies are kept.
export const detonateDrives = detonate('campus drives', async (tx) => {
  const applications = await tx.jobApplication.count();
  const roles = await tx.driveRole.count();
  const { count: drives } = await tx.campusDrive.deleteMany({});
  return { drives, roles, applications };
});

// DELETE /api/detonator/jobs
// Deletes every job (drive role). The database cascades this to every application to
// them and the roles' department and skill links. The drives themselves are kept, empty.
export const detonateJobs = detonate('jobs', async (tx) => {
  const applications = await tx.jobApplication.count();
  const { count: jobs } = await tx.driveRole.deleteMany({});
  return { jobs, applications };
});

// DELETE /api/detonator/applications
// Deletes every job application. Students, drives and jobs are kept.
export const detonateApplications = detonate('applications', async (tx) => {
  const { count: applications } = await tx.jobApplication.deleteMany({});
  return { applications };
});

// DELETE /api/detonator/companies
// Deletes every company. A company cannot be deleted while it has drives, so every
// campus drive goes first, with its jobs and applications (the drives cascade).
export const detonateCompanies = detonate('companies', async (tx) => {
  const applications = await tx.jobApplication.count();
  const jobs = await tx.driveRole.count();
  const { count: drives } = await tx.campusDrive.deleteMany({});
  const { count: companies } = await tx.company.deleteMany({});
  return { companies, drives, jobs, applications };
});

// DELETE /api/detonator/students
// Deletes every student record and every STUDENT login account. The database cascades
// this to their skills, projects, internships, resumes and applications.
export const detonateStudents = detonate('students', async (tx) => {
  const applications = await tx.jobApplication.count();
  const { count: students } = await tx.student.deleteMany({});
  const { count: accounts } = await tx.user.deleteMany({ where: { role: 'STUDENT' } });
  return { students, accounts, applications };
});

// DELETE /api/detonator/users
// Deletes every user account except admins, so an admin can always log in again.
// Deleting student accounts cascades to their student records and everything under them.
export const detonateUsers = detonate('users except admins', async (tx) => {
  const byRole = await tx.user.groupBy({
    by: ['role'],
    where: { role: { not: 'ADMIN' } },
    _count: { _all: true },
  });
  const count = (role) => byRole.find((row) => row.role === role)?._count._all ?? 0;
  const studentRecords = await tx.student.count({ where: { user: { role: { not: 'ADMIN' } } } });
  const { count: users } = await tx.user.deleteMany({ where: { role: { not: 'ADMIN' } } });
  return {
    users,
    students: count('STUDENT'),
    placementOfficers: count('PLACEMENT_OFFICER'),
    recruiters: count('RECRUITER'),
    studentRecords,
  };
});

// DELETE /api/detonator/degrees
// Deletes every degree. Students keep their records; their degree is cleared (the
// database sets it to null). Drive roles store degree names as text, so they are untouched.
export const detonateDegrees = detonate('degrees', async (tx) => {
  const studentsCleared = await tx.student.count({ where: { degreeId: { not: null } } });
  const { count: degrees } = await tx.degree.deleteMany({});
  return { degrees, studentsCleared };
});

// DELETE /api/detonator/departments
// Deletes every department. Drive roles' department links would block this, so they are
// removed first (the roles themselves stay). Students keep their records; their
// department is cleared (the database sets it to null).
export const detonateDepartments = detonate('departments', async (tx) => {
  const studentsCleared = await tx.student.count({ where: { departmentId: { not: null } } });
  const { count: driveRoleLinks } = await tx.driveRoleDepartment.deleteMany({});
  const { count: departments } = await tx.department.deleteMany({});
  return { departments, driveRoleLinks, studentsCleared };
});

// DELETE /api/detonator/skills
// Deletes every skill. Project and drive role skill links would block this, so they are
// removed first (the projects and roles themselves stay). Students' skills are removed by
// the database cascade.
export const detonateSkills = detonate('skills', async (tx) => {
  const studentSkillLinks = await tx.studentSkill.count();
  const { count: projectLinks } = await tx.projectSkill.deleteMany({});
  const { count: driveRoleLinks } = await tx.driveRoleSkill.deleteMany({});
  const { count: skills } = await tx.skill.deleteMany({});
  return { skills, studentSkillLinks, projectLinks, driveRoleLinks };
});
