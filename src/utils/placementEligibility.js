import prisma from '../db.js';
import { meetsRoleCriteria } from './roleEligibility.js';

// The one definition of a "placement eligible" student, shared by the admin Dashboard
// (Placement Eligible card, placement rate, trend) and the admin Students screen
// (Department-wise Eligible Students chart, "No Drive Applications" in Need Attention),
// so the screens always agree:
//
//   the placement team has not marked the student as not eligible (placementEligible), and
//   the student's profile meets every criterion of at least one job role of a drive that is
//   offering jobs (not draft or cancelled). See utils/roleEligibility.js for the criteria.
//
// Callers count only active students (active student profile and active login account).

// Drives with these statuses are not offering jobs, so their roles are not counted.
export const NOT_OFFERING_DRIVE_STATUSES = ['DRAFT', 'CANCELLED'];

// Prisma select for the student fields the rule needs.
export const eligibilityStudentSelect = {
  placementEligible: true,
  cgpa: true,
  backlogs: true,
  departmentId: true,
  batch: true,
  degree: { select: { degreeName: true } },
  skills: { select: { skillId: true } },
};

// Prisma select for the job role fields the rule needs.
export const eligibilityRoleSelect = {
  graduationYears: true,
  minimumCgpa: true,
  maximumBacklogs: true,
  degrees: true,
  departments: { select: { departmentId: true } },
  skills: { select: { skillId: true } },
};

/** A role row (selected with eligibilityRoleSelect) in the shape meetsRoleCriteria expects. */
export const toRoleCriteria = (role) => ({
  graduationYears: role.graduationYears,
  minimumCgpa: role.minimumCgpa === null ? null : Number(role.minimumCgpa),
  maximumBacklogs: role.maximumBacklogs,
  degrees: role.degrees,
  departmentIds: role.departments.map(({ departmentId }) => departmentId),
  skillIds: role.skills.map(({ skillId }) => skillId),
});

/** The criteria of every job role currently offering jobs. */
export const loadOfferingRoleCriteria = async () => {
  const roles = await prisma.driveRole.findMany({
    where: { drive: { status: { notIn: NOT_OFFERING_DRIVE_STATUSES } } },
    select: eligibilityRoleSelect,
  });
  return roles.map(toRoleCriteria);
};

/**
 * Whether a student (selected with eligibilityStudentSelect) is placement eligible,
 * given the criteria of the roles offering jobs (from loadOfferingRoleCriteria or toRoleCriteria).
 */
export const isPlacementEligible = (student, roleCriteria) => {
  if (!student.placementEligible) return false;
  const profile = {
    cgpa: student.cgpa === null ? null : Number(student.cgpa),
    backlogs: student.backlogs,
    departmentId: student.departmentId,
    batch: student.batch,
    degreeName: student.degree?.degreeName ?? null,
    skillIds: new Set(student.skills.map(({ skillId }) => skillId)),
  };
  return roleCriteria.some((role) => meetsRoleCriteria(profile, role));
};
