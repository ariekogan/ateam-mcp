// STAGE 5E (Core plans/test-copy-dev-main): a test of a live workspace runs in its TEST VERSION (the Builder says so in the
// kickoff: ran_in "test_version"). Its jobs live there, so every later read or stop of them must go there too, or Core answers
// "job not found" from live. This session remembers which job ids ran in the test version and adds `in=test_version` to the
// Builder's poll and abort routes for exactly those ids; every other call is untouched.

const MAX_SESSIONS = 500;
const MAX_JOBS = 2000;
const bySession = new Map(); // sid -> Set(job ids), oldest session first

const keyOf = (sid) => sid || "_default";

function jobsOf(sid, create) {
  const k = keyOf(sid);
  let set = bySession.get(k);
  if (!set && create) {
    set = new Set();
    bySession.set(k, set);
    while (bySession.size > MAX_SESSIONS) bySession.delete(bySession.keys().next().value);
  }
  return set || null;
}

function add(sid, id) {
  if (typeof id !== "string" || !id) return;
  const set = jobsOf(sid, true);
  set.add(id);
  while (set.size > MAX_JOBS) set.delete(set.values().next().value);
}

/** After a test's kickoff: remember its job and chain ids when it ran in the test version. */
export function rememberTestVersion(sid, kickoff) {
  if (!kickoff || kickoff.ran_in !== "test_version") return;
  for (const k of ["chain_id", "chainId", "job_id", "jobId"]) add(sid, kickoff[k]);
}

const ROUTES = [
  /^\/deploy\/jobs\/([^/?]+)\/(?:status|chain)(?:\?|$)/,
  /^\/deploy\/solutions\/[^/?]+\/skills\/[^/?]+\/test\/([^/?]+)(?:\?|$)/,
];

/** The path to call: `in=test_version` added when it reads or stops a job that ran in the test version. */
export function followTestVersion(sid, path) {
  if (typeof path !== "string") return { path, followed: false };
  const set = jobsOf(sid, false);
  if (!set?.size) return { path, followed: false };
  for (const re of ROUTES) {
    const m = path.match(re);
    if (!m) continue;
    let id;
    try { id = decodeURIComponent(m[1]); } catch { return { path, followed: false }; }
    if (!set.has(id) || /[?&]in=/.test(path)) return { path, followed: false };
    return { path: `${path}${path.includes("?") ? "&" : "?"}in=test_version`, followed: true };
  }
  return { path, followed: false };
}

/** A chain read in the test version names its other jobs: they are in the test version too. */
export function learnFromAnswer(sid, data, depth = 0) {
  if (!data || typeof data !== "object" || depth > 8) return;
  if (Array.isArray(data)) { for (const v of data) learnFromAnswer(sid, v, depth + 1); return; }
  for (const [k, v] of Object.entries(data)) {
    if ((k === "jobId" || k === "job_id" || k === "childJobId" || k === "rootJobId") && typeof v === "string") add(sid, v);
    else if (v && typeof v === "object") learnFromAnswer(sid, v, depth + 1);
  }
}

export function _resetTestVersionJobs() { bySession.clear(); }
