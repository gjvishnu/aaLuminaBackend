// Whether a student meets a drive role's criteria. These are the same rules the Jobs
// APIs use (see eligibleRoleWhere and toJob in controllers/jobController.js):
// a criterion the role leaves empty is open to everyone, and a student whose matching
// profile field is empty does not meet a criterion the role sets.
//
// student: { cgpa: number|null, backlogs: number|null, departmentId, batch, skillIds: Set,
//            degreeName?: string|null }
// role:    { minimumCgpa: number|null, maximumBacklogs: number|null,
//            graduationYears: number[], departmentIds: string[], skillIds: string[],
//            degrees?: string[] }
// The degree is checked only when the caller passes role.degrees (the admin dashboard does;
// the Jobs APIs do not check degrees yet).
// The criteria a student does not meet, in this order: 'cgpa', 'backlogs', 'department',
// 'batch' (graduation year), 'skills', 'degree'. Empty when the student qualifies.
export const failedRoleCriteria = (student, role) => {
  const failed = [];
  if (role.minimumCgpa !== null && (student.cgpa === null || student.cgpa < role.minimumCgpa)) {
    failed.push('cgpa');
  }
  if (
    role.maximumBacklogs !== null &&
    (student.backlogs === null || student.backlogs > role.maximumBacklogs)
  ) {
    failed.push('backlogs');
  }
  if (role.departmentIds.length > 0 && !role.departmentIds.includes(student.departmentId)) {
    failed.push('department');
  }
  if (role.graduationYears.length > 0 && !role.graduationYears.includes(student.batch)) {
    failed.push('batch');
  }
  // At least one of the role's skills, when the role lists any.
  if (role.skillIds.length > 0 && !role.skillIds.some((skillId) => student.skillIds.has(skillId))) {
    failed.push('skills');
  }
  if (role.degrees !== undefined && role.degrees.length > 0 && !role.degrees.includes(student.degreeName)) {
    failed.push('degree');
  }
  return failed;
};

export const meetsRoleCriteria = (student, role) => failedRoleCriteria(student, role).length === 0;
