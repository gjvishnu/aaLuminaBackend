// One background queue for everything the local AI model writes (admin Lumina Insights,
// student AI insights). Ollama on a laptop CPU handles one request at a time, so requests
// are written one by one, highest priority first, and the answers are cached.
//
// Each job: { hash, priority, write: async () => wording | null }
//   hash     identifies the job and its facts; when the facts change, so does the hash
//   write    asks the model and returns the checked wording, or null when the reply was
//            rejected. It throws (OllamaError) when the model cannot be used.
//
// When Ollama is out of service (unreachable, timed out, or an error such as a missing
// model), nothing is sent to it for RETRY_AFTER_FAILURE_MS, however often the APIs are
// called, so dashboards that poll do not keep trying.

export const CACHE_MAX_AGE_MS = 6 * 60 * 60 * 1000;
export const RETRY_AFTER_FAILURE_MS = 2 * 60 * 1000;

// hash -> { status: 'queued' | 'generating' | 'ready' | 'failed', wording, error, at }
const cache = new Map();
const queue = [];
let working = false;
let outage = null; // { error, at, retryAt }

const inOutage = () => outage !== null && Date.now() < outage.retryAt;

const needsWriting = (entry, refresh) =>
  !entry ||
  (refresh && (entry.status === 'ready' || entry.status === 'failed')) ||
  (entry.status === 'ready' && Date.now() - entry.at > CACHE_MAX_AGE_MS) ||
  (entry.status === 'failed' && Date.now() - entry.at > RETRY_AFTER_FAILURE_MS);

const work = async () => {
  if (working) return;
  working = true;
  while (queue.length > 0) {
    const job = queue.shift();
    cache.set(job.hash, { status: 'generating', at: Date.now() });
    try {
      const wording = await job.write();
      cache.set(
        job.hash,
        wording
          ? { status: 'ready', wording, at: Date.now() }
          : { status: 'failed', error: 'The model reply did not pass the checks', at: Date.now() },
      );
      outage = null;
    } catch (error) {
      console.error(`AI writer: could not write ${job.label ?? job.hash}:`, error.message);
      if (error.offline) {
        // Out of service: drop this job and the rest of the queue; they are queued again
        // after the back-off, or at once on refresh.
        const now = Date.now();
        outage = { error: error.message, at: now, retryAt: now + RETRY_AFTER_FAILURE_MS };
        cache.delete(job.hash);
        for (const pending of queue.splice(0)) cache.delete(pending.hash);
      } else {
        // One bad answer: keep the standard wording for this job and go on.
        cache.set(job.hash, { status: 'failed', error: error.message, at: Date.now() });
      }
    }
  }
  working = false;
  for (const [hash, entry] of cache) {
    if (Date.now() - entry.at > CACHE_MAX_AGE_MS) cache.delete(hash);
  }
};

// Queues the jobs whose wording is missing, stale or (with refresh) asked for again.
// refresh also ends an outage, so the model is tried at once.
export const queueWriting = (jobs, { refresh = false } = {}) => {
  if (refresh) outage = null;
  if (inOutage()) return;
  for (const job of jobs) {
    if (!needsWriting(cache.get(job.hash), refresh)) continue;
    cache.set(job.hash, { status: 'queued', at: Date.now() });
    const priority = job.priority ?? 0;
    // Higher priority first; first come, first served within a priority.
    const index = queue.findIndex((queued) => (queued.priority ?? 0) < priority);
    queue.splice(index === -1 ? queue.length : index, 0, job);
  }
  void work();
};

// The wording for each hash (null until written) and the overall status:
//   ready       every wording is from the model
//   generating  some are queued or being written: fetch again in a few seconds
//   offline     the model is out of service until retryAt
//   failed      some replies were rejected; their standard wording is used
//   none        nothing to write
export const writingStatus = (hashes) => {
  const entries = hashes.map((hash) => cache.get(hash));
  const wordings = entries.map((entry) => (entry?.status === 'ready' ? entry.wording : null));
  const written = wordings.filter(Boolean).length;
  const busy = entries.some((entry) => entry && (entry.status === 'queued' || entry.status === 'generating'));
  const failed = entries.find((entry) => entry?.status === 'failed');

  let status;
  if (hashes.length === 0) status = 'none';
  else if (busy) status = 'generating';
  else if (written === hashes.length) status = 'ready';
  else if (inOutage()) status = 'offline';
  else status = 'failed';

  return {
    status,
    error: status === 'offline' ? outage.error : status === 'failed' ? failed?.error ?? null : null,
    retryAt: status === 'offline' ? new Date(outage.retryAt).toISOString() : null,
    written,
    total: hashes.length,
    wordings,
  };
};

// Removes known names (skills, companies) before a reply is checked for digits, so a
// name like "ES6" or "S3" does not count as the model inventing a number.
export const hasInventedDigits = (text, allowedNames = []) => {
  let rest = text;
  for (const name of allowedNames) {
    if (name && /\d/.test(name)) rest = rest.split(name).join(' ');
  }
  return /\d/.test(rest);
};

export const wordsIn = (text) => text.split(/\s+/).filter(Boolean).length;

export const numbersIn = (text) => new Set((text.match(/\d+(?:\.\d+)?/g) ?? []).map((number) => String(Number(number))));

// Every number a reply states must appear in the facts it was given. Names with digits
// (skills like "ES6", companies) are removed first so they do not count.
export const numbersFromFacts = (text, factNumbers, allowedNames) => {
  let rest = text;
  for (const name of allowedNames) {
    if (name && /\d/.test(name)) rest = rest.split(name).join(' ');
  }
  return (rest.match(/\d+(?:\.\d+)?/g) ?? []).every((number) => factNumbers.has(String(Number(number))));
};
