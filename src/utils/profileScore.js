// Profile Completion and Placement Readiness use the same formulas as the student
// profile screen (luminaMock: components/student/shared/helpers.ts), so the dashboard,
// the admin students insights and the profile screen always agree.
//
// The resume counts as done when the student has a resume (StudentResume table).
// Extracurriculars, sports and awards are not stored by the backend yet, so they
// always count as not done.

const hasText = (value) => typeof value === 'string' && value.trim().length > 0;

const roundTo2 = (value) => Math.round(value * 100) / 100;

export const getProfileFlags = ({ cgpa, hasResume, skillCount, projectCount, internshipCount }) => ({
  hasCgpa: cgpa !== null && cgpa !== undefined,
  hasResume,
  hasSkills: skillCount > 0,
  hasProjects: projectCount > 0,
  hasInternships: internshipCount > 0,
  hasExtracurriculars: false,
  hasSports: false,
  hasAwards: false,
});

// Personal details 20 (shared across 4 fields), CGPA 20, resume 25,
// placement profile 25 (skills, projects, internships), activities 10
// (extracurriculars, sports, awards).
// `personal` holds the student's name, phone, dateOfBirth, location and account email.
export const buildProfileCompletion = (personal, flags) => {
  const personalFields = {
    // The profile screen falls back to a name built from the account email, so the
    // name always counts as filled in.
    name: hasText(personal.name) || hasText(personal.email),
    phone: hasText(personal.phone),
    dateOfBirth: personal.dateOfBirth !== null && personal.dateOfBirth !== undefined,
    location: hasText(personal.location),
  };
  const personalFilled = Object.values(personalFields).filter(Boolean).length;
  const placementFilled = [flags.hasSkills, flags.hasProjects, flags.hasInternships].filter(
    Boolean,
  ).length;
  const activitiesFilled = [flags.hasExtracurriculars, flags.hasSports, flags.hasAwards].filter(
    Boolean,
  ).length;

  const sections = [
    { key: 'personalDetails', weight: 20, earned: (personalFilled / 4) * 20 },
    { key: 'academicPerformance', weight: 20, earned: flags.hasCgpa ? 20 : 0 },
    { key: 'resume', weight: 25, earned: flags.hasResume ? 25 : 0 },
    { key: 'placementProfile', weight: 25, earned: (placementFilled / 3) * 25 },
    { key: 'activities', weight: 10, earned: (activitiesFilled / 3) * 10 },
  ];
  const total = sections.reduce((sum, section) => sum + section.earned, 0);

  const missingFields = [
    ...Object.entries(personalFields)
      .filter(([, filled]) => !filled)
      .map(([field]) => field),
    ...[
      ['cgpa', flags.hasCgpa],
      ['resume', flags.hasResume],
      ['skills', flags.hasSkills],
      ['projects', flags.hasProjects],
      ['internships', flags.hasInternships],
      ['extracurriculars', flags.hasExtracurriculars],
      ['sports', flags.hasSports],
      ['awards', flags.hasAwards],
    ]
      .filter(([, done]) => !done)
      .map(([field]) => field),
  ];

  return {
    percentage: Math.min(100, Math.round(total)),
    // Same items, order and labels as the "Profile checklist" on the profile screen.
    checklist: [
      { key: 'personalDetails', label: 'Personal Details', done: personalFilled === 4 },
      { key: 'internships', label: 'Internship Details', done: flags.hasInternships },
      { key: 'cgpa', label: 'CGPA', done: flags.hasCgpa },
      { key: 'resume', label: 'Resume', done: flags.hasResume },
      { key: 'skills', label: 'Skills', done: flags.hasSkills },
      { key: 'projects', label: 'Projects', done: flags.hasProjects },
    ],
    sections: sections.map((section) => ({ ...section, earned: roundTo2(section.earned) })),
    missingFields,
  };
};

// CGPA 25, resume 25, skills 20, projects 15, internships 15.
const READINESS_ITEMS = [
  { key: 'cgpa', flag: 'hasCgpa', weight: 25, label: 'CGPA', todoLabel: 'Add your CGPA' },
  { key: 'resume', flag: 'hasResume', weight: 25, label: 'Resume', todoLabel: 'Upload your resume' },
  { key: 'skills', flag: 'hasSkills', weight: 20, label: 'Skills', todoLabel: 'Add your skills' },
  { key: 'projects', flag: 'hasProjects', weight: 15, label: 'Projects', todoLabel: 'Add a project' },
  {
    key: 'internships',
    flag: 'hasInternships',
    weight: 15,
    label: 'Internships',
    todoLabel: 'Add internship details',
  },
];

export const buildPlacementReadiness = (flags) => {
  // Same items, order and labels as the "Readiness checklist" on the profile screen.
  const checklist = READINESS_ITEMS.map(({ key, flag, weight, label, todoLabel }) => ({
    key,
    label: flags[flag] ? label : todoLabel,
    weight,
    done: flags[flag],
  }));

  return {
    percentage: checklist.reduce((sum, item) => sum + (item.done ? item.weight : 0), 0),
    checklist,
  };
};
