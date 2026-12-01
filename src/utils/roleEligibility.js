// Whether a student meets a drive role's criteria. These are the same rules the Jobs
// APIs use (see eligibleRoleWhere and toJob in controllers/jobController.js):
// a criterion the role leaves empty is open to everyone, and a student whose matching
// profile field is empty does not meet a criterion the role sets.
//
// student: { cgpa: number|null, backlogs: number|null, departmentId, batch, skillIds: Set }
// role:    { minimumCgpa: number|null, maximumBacklogs: number|null,
//            graduationYears: number[], departmentIds: string[], skillIds: string[] }
export const meetsRoleCriteria = (student, role) => {
  if (role.minimumCgpa !== null && (student.cgpa === null || student.cgpa < role.minimumCgpa)) {
    return false;
  }

  if (
    role.maximumBacklogs !== null &&
    (student.backlogs === null || student.backlogs > role.maximumBacklogs)
  ) {
    return false;
  }

  if (role.departmentIds.length > 0 && !role.departmentIds.includes(student.departmentId)) {
    return false;
  }

  if (role.graduationYears.length > 0 && !role.graduationYears.includes(student.batch)) {
    return false;
  }

  // At least one of the role's skills, when the role lists any.
  if (role.skillIds.length > 0 && !role.skillIds.some((skillId) => student.skillIds.has(skillId))) {
    return false;
  }

  return true;
};
