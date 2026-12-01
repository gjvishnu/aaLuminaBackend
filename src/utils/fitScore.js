// Recommendation fit score: how well an eligible student suits a job role, 0-100.
// Used by the Best Fit Recommendation screen. Eligibility itself is decided by
// meetsRoleCriteria (utils/roleEligibility.js); this score only ranks eligible students.
//
// Each part and its weight is documented in API_DOCUMENTATION.md ("Best Fit Recommendations").
// Change the weights or band limits here to tune the engine; the API reports them.

export const FIT_WEIGHTS = {
  skills: 50, // share of the role's skills the student has (full marks when the role lists none)
  cgpa: 30, // CGPA out of 10
  backlogs: 10, // 0 backlogs: full; 1 backlog: half; 2 or more, or not provided: none
  readiness: 10, // 5 for an uploaded resume, 5 for at least one project or internship
};

// A student is High at 75 or more, Medium from 50 to 74, and Low below 50.
export const MATCH_BANDS = [
  { key: 'HIGH', label: 'High', min: 75, max: 100, color: '#58bd8f', caption: 'Best suited for roles' },
  { key: 'MEDIUM', label: 'Medium', min: 50, max: 74, color: '#ffbd22', caption: 'May require training' },
  { key: 'LOW', label: 'Low', min: 0, max: 49, color: '#ef555e', caption: 'Not ideal fit' },
];

const round1 = (value) => Math.round(value * 10) / 10;

// student: { cgpa: number|null, backlogs: number|null, skillIds: Set, hasResume: boolean,
//            projectCount: number, internshipCount: number }
// roleSkillIds: string[]
export const computeFitScore = (student, roleSkillIds) => {
  const matchedSkills = roleSkillIds.filter((skillId) => student.skillIds.has(skillId)).length;
  const skills =
    roleSkillIds.length === 0
      ? FIT_WEIGHTS.skills
      : (matchedSkills / roleSkillIds.length) * FIT_WEIGHTS.skills;

  const cgpa = student.cgpa === null ? 0 : (Math.min(student.cgpa, 10) / 10) * FIT_WEIGHTS.cgpa;

  let backlogs = 0;
  if (student.backlogs === 0) backlogs = FIT_WEIGHTS.backlogs;
  else if (student.backlogs === 1) backlogs = FIT_WEIGHTS.backlogs / 2;

  const readiness =
    (student.hasResume ? FIT_WEIGHTS.readiness / 2 : 0) +
    (student.projectCount + student.internshipCount > 0 ? FIT_WEIGHTS.readiness / 2 : 0);

  const score = Math.round(skills + cgpa + backlogs + readiness);

  return {
    score,
    band: matchBand(score).key,
    breakdown: {
      skills: round1(skills),
      cgpa: round1(cgpa),
      backlogs: round1(backlogs),
      readiness: round1(readiness),
    },
    matchedSkills,
    totalSkills: roleSkillIds.length,
  };
};

export const matchBand = (score) =>
  MATCH_BANDS.find((band) => score >= band.min) ?? MATCH_BANDS.at(-1);
