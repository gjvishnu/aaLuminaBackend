// Selection rounds (DriveRole.selectionProcesses, CompanyReview.toughestRound) as students
// read them, and one preparation step for each. Used by the AI insights on the Job Details
// screen and by the review insights ("What past drives tell us"). OTHER has neither.

export const ROUND_NAMES = {
  ONLINE_ASSESSMENT: 'online assessment',
  APTITUDE_TEST: 'aptitude test',
  TECHNICAL_TEST: 'technical test',
  CODING_ROUND: 'coding round',
  GROUP_DISCUSSION: 'group discussion',
  TECHNICAL_INTERVIEW: 'technical interview',
  HR_INTERVIEW: 'HR interview',
  MANAGERIAL_INTERVIEW: 'managerial interview',
  CASE_STUDY: 'case study',
};

// "technical interview" -> "Technical interview"
export const roundLabel = (round) =>
  ROUND_NAMES[round] ? ROUND_NAMES[round].charAt(0).toUpperCase() + ROUND_NAMES[round].slice(1) : 'Other round';

export const ROUND_PREP = {
  ONLINE_ASSESSMENT: 'Take two timed online practice tests this week to get used to the online assessment format.',
  APTITUDE_TEST: 'Practise quantitative, logical and verbal aptitude questions daily for the aptitude test.',
  TECHNICAL_TEST: 'Revise your core subjects and solve past technical test questions.',
  CODING_ROUND: 'Solve timed data structure and algorithm problems to prepare for the coding round.',
  GROUP_DISCUSSION: 'Practise group discussions on current topics, focusing on clear and short points.',
  TECHNICAL_INTERVIEW: 'Rehearse explaining one project end to end for the technical interview.',
  HR_INTERVIEW: 'Prepare short answers about your strengths, goals and projects for the HR interview.',
  MANAGERIAL_INTERVIEW: 'Prepare examples of teamwork and problem solving for the managerial interview.',
  CASE_STUDY: 'Practise breaking business problems into steps for the case study.',
};

