// A drive role's ctcPackage is free text typed by the placement officer, such as
// "6", "7.5 LPA", "6.5 lakhs", "₹6,20,000", "620000", "1.2 Cr" or "6-8 LPA".
// parseCtc turns it into rupees per year, or null when it cannot be read.

const LAKH = 100000;
const CRORE = 10000000;

// Numbers this small are lakhs ("6" means 6 LPA); larger ones are rupees.
const LAKH_THRESHOLD = 1000;

// "/ month", "per month", "a month", "/mo", "monthly", "pm", "p.m."
const MONTHLY_PATTERN = /(\/|\bper|\ba)\s*(month|mon|mo)\b|\bmonthly\b|(?<![a-z])p\.?m\.?(?![a-z])/;

export const parseCtc = (text) => {
  if (typeof text !== 'string') return null;

  const normalized = text.toLowerCase().replace(/,/g, '').replace(/₹|rs\.?|inr/g, ' ');
  const numbers = (normalized.match(/\d+(?:\.\d+)?/g) ?? []).map(Number);

  if (numbers.length === 0) return null;

  // A range such as "6-8 LPA" counts as its midpoint.
  const value = numbers.length >= 2 ? (numbers[0] + numbers[1]) / 2 : numbers[0];

  // The unit follows a number, with or without a space: "1.2Cr", "6.2 L", "450k".
  let rupees;
  if (/\d\s*(cr|crore)/.test(normalized)) rupees = value * CRORE;
  else if (/\d\s*(lpa|lakh|lac|l\b)/.test(normalized)) rupees = value * LAKH;
  else if (/\d\s*k\b/.test(normalized)) rupees = value * 1000;
  else rupees = value < LAKH_THRESHOLD ? value * LAKH : value;

  // Stipends are often typed per month ("25,000 / month", "15k pm"); CTC is per year.
  if (MONTHLY_PATTERN.test(normalized)) rupees *= 12;

  return rupees > 0 ? Math.round(rupees) : null;
};

export const toLpa = (rupees) => (rupees === null ? null : Math.round((rupees / LAKH) * 100) / 100);
