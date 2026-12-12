import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { hashPassword } from './utils/password.js';

const envPath = fileURLToPath(new URL('./.env', import.meta.url));
const projectRoot = fileURLToPath(new URL('./', import.meta.url));
const execFileAsync = promisify(execFile);
const seedAdminEmail = 'admin@lm.com';
const seedAdminPassword = 'pass@247';

if (existsSync(envPath)) {
  loadEnvFile(envPath);
}

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error('DATABASE_URL is not configured');
}

const targetDatabaseUrl = new URL(databaseUrl);
const targetDatabaseName = decodeURIComponent(
  targetDatabaseUrl.pathname.replace(/^\/+/, ''),
);

if (!['postgres:', 'postgresql:'].includes(targetDatabaseUrl.protocol)) {
  throw new Error('DATABASE_URL must use a PostgreSQL connection string');
}

if (!/^[A-Za-z_][A-Za-z0-9_$]*$/.test(targetDatabaseName)) {
  throw new Error(`Invalid PostgreSQL database name: ${targetDatabaseName}`);
}

const prisma = new PrismaClient();

const quoteIdentifier = (identifier) => `"${identifier.replaceAll('"', '""')}"`;

// `prisma migrate deploy` takes a session-level advisory lock. Through a
// transaction-mode pooler (PgBouncer, e.g. Neon's "-pooler" host) the unlock can
// run on a different server connection, leaving the lock stuck. Run migrations
// over a direct connection: DIRECT_URL if set, otherwise strip Neon's "-pooler".
const getMigrationDatabaseUrl = () => {
  if (process.env.DIRECT_URL) {
    return process.env.DIRECT_URL;
  }

  const directUrl = new URL(databaseUrl);
  directUrl.hostname = directUrl.hostname.replace(/-pooler(?=\.)/, '');
  return directUrl.toString();
};

const applyMigrations = async () => {
  const prismaCli = fileURLToPath(
    new URL(
      `./node_modules/.bin/prisma${process.platform === 'win32' ? '.cmd' : ''}`,
      import.meta.url,
    ),
  );

  const { stdout, stderr } = await execFileAsync(
    prismaCli,
    ['migrate', 'deploy'],
    {
      cwd: projectRoot,
      env: { ...process.env, DATABASE_URL: getMigrationDatabaseUrl() },
      maxBuffer: 1024 * 1024,
    },
  );

  if (stdout.trim()) {
    console.log(stdout.trim());
  }

  if (stderr.trim()) {
    console.error(stderr.trim());
  }
};

// Creates the default admin account if it is missing. `client` may be a transaction.
export const seedAdminUser = async (client = prisma) => {
  const { count } = await client.user.createMany({
    data: [
      {
        email: seedAdminEmail,
        password: await hashPassword(seedAdminPassword),
        role: 'ADMIN',
      },
    ],
    skipDuplicates: true,
  });

  console.log(
    count > 0
      ? `Seeded admin user: ${seedAdminEmail}`
      : `Admin user already exists: ${seedAdminEmail}`,
  );
};

export const connectDatabase = async () => {
  if (targetDatabaseName !== 'postgres') {
    const maintenanceDatabaseUrl = new URL(targetDatabaseUrl);
    maintenanceDatabaseUrl.pathname = '/postgres';
    maintenanceDatabaseUrl.searchParams.delete('schema');

    const maintenancePrisma = new PrismaClient({
      datasources: {
        db: {
          url: maintenanceDatabaseUrl.toString(),
        },
      },
    });

    try {
      await maintenancePrisma.$connect();

      const existingDatabase = await maintenancePrisma.$queryRaw`
        SELECT 1 FROM pg_database WHERE datname = ${targetDatabaseName}
      `;

      if (existingDatabase.length === 0) {
        console.log(
          `PostgreSQL database "${targetDatabaseName}" does not exist. Creating it...`,
        );

        await maintenancePrisma.$executeRawUnsafe(
          `CREATE DATABASE ${quoteIdentifier(targetDatabaseName)}`,
        );
        console.log(`Created PostgreSQL database: ${targetDatabaseName}`);
      }
    } finally {
      await maintenancePrisma.$disconnect();
    }
  }

  await applyMigrations();
  await prisma.$connect();
  await seedAdminUser();
};

export default prisma;
