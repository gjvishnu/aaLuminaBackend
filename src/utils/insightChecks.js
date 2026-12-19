import { numbersFromFacts, numbersIn, wordsIn } from './aiWriter.js';

// Checks on the sentences the AI model writes for "Lumina's AI Insights". Pure functions.

// Words that turn a fact around. A reworded fact must have one exactly when the point does.
const NEGATIVE = /\b(no|not|none|never|cannot|without|missing|lacks?|lacking|below|only|just|unable|closed)\b|n['’]t\b/i;

// Words that change a fact when the model adds them: a job "looks for" skills (having one is
// enough), it does not require them all; a student without a resume has no "updated" one.
const ADDED_CLAIMS = [/\b(requir\w*|must|mandatory|compulsory|you(['’]ll)? (will )?need)\b/i, /\b(most|many|several) (of the )?(active )?(jobs|drives|companies)\b/i, /\bupdated?\b/i, /\bbacklog (items?|tasks?|work)\b/i, /\b(guarantee\w*|ensures?)\b/i];

// A reworded fact may use the words of its point and these plain ones, nothing else. A small
// model otherwise adds ideas that are not facts ("a strong fit", "your source of income").
const PLAIN_WORDS = new Set(
  `a about across after all already also although am an and any applied apply applying are as at available be because been before being but by
  ca can cannot currently despite do does doing don for from get had has have having here if in into is it its just lack lacking like list listed
  making may meet meeting meets met missing more need needed needs never no none nor not now of on one only open or other out over role
  position s show showing shown shows so some soon still such t than that the their them there these they this those though through to too
  two three four five six seven eight nine ten under up use used uses using ve re ll was were what when where which while who will with within
  without yet you your yours`.split(/\s+/),
);
const wordsOf = (text) => text.toLowerCase().replace(/n['’]t\b/g, ' not').match(/\p{L}+/gu) ?? []; // "haven't" is "have not"
// "clears" and "clearing" count as the word "clear".
const sameWord = (a, b) => a === b || (a.length >= 5 && b.length >= 5 && a.slice(0, 5) === b.slice(0, 5));
const addsIdea = (text, fact) => {
  const factWords = wordsOf(fact);
  return wordsOf(text).some((word) => !PLAIN_WORDS.has(word) && !factWords.some((known) => sameWord(word, known)));
};

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Case-sensitive and whole words, so the skill "Excel" is not found in "you excel at".
const mentions = (text, name) => new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(name)}(?![\\p{L}\\p{N}])`, 'u').test(text);

// The reworded sentence, or null when it does not match its point.
export const checkPoint = (text, point, { keepMeaning, knownNames }) => {
  const value = typeof text === 'string' ? text.trim() : '';
  if (!value || value.length > 240 || wordsIn(value) < 6 || wordsIn(value) > 36) return null;
  if (/cover letter/i.test(value)) return null;
  if (!numbersFromFacts(value, numbersIn(point.text), point.names)) return null;
  if (!point.names.every((name) => value.toLowerCase().includes(name.toLowerCase()))) return null;
  if (knownNames.some((name) => mentions(value, name) && !mentions(point.text, name))) return null;
  if (ADDED_CLAIMS.some((claim) => claim.test(value) && !claim.test(point.text))) return null;
  if (keepMeaning && addsIdea(value, point.text)) return null;
  if (keepMeaning && NEGATIVE.test(value) !== NEGATIVE.test(point.text)) return null;
  return value;
};
