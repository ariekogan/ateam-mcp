// STAGE 5E (Core plans/test-copy-dev-main): a test of a live workspace runs in its TEST VERSION (the Builder says so in the
// kickoff: ran_in "test_version"). Its jobs live there, so every later read or stop of them must go there too, or Core answers
// "job not found" from live. This session remembers which job ids ran in the test version and adds `in=test_version` to the
// Builder's poll and abort routes for exactly those ids; every other call is untouched.
//
// KEPT PER WORKSPACE, NOT PER MCP SESSION: a client may open a fresh MCP session for every tool call (src/api.js), so the poll
// that follows a kickoff often comes from another session. The scope is the signed-in workspace and its environment
// (api.js testVersionScope: the workspace and a fingerprint of the key, either one is enough): any session of that workspace
// or key follows its test-version jobs, and another workspace's remembered ids never touch this one's calls. Not signed in:
// nothing is remembered or followed.

const MAX_SCOPES = 500;
const MAX_JOBS = 2000;
const byScope = new Map(); // "<environment>|<workspace>" -> Set(job ids), oldest scope first

const scopesOf = (scope) => (Array.isArray(scope) ? scope : [scope]).filter((x) => typeof x === "string" && x);

function jobsOf(scope, create) {
  if (typeof scope !== "string" || !scope) return null;
  let set = byScope.get(scope);
  if (!set && create) {
    set = new Set();
    byScope.set(scope, set);
    while (byScope.size > MAX_SCOPES) byScope.delete(byScope.keys().next().value);
  }
  return set || null;
}

function add(scope, id) {
  if (typeof id !== "string" || !id) return;
  for (const one of scopesOf(scope)) {
    const set = jobsOf(one, true);
    set.add(id);
    while (set.size > MAX_JOBS) set.delete(set.values().next().value);
  }
}

const knows = (scope, id) => scopesOf(scope).some((one) => jobsOf(one, false)?.has(id));

/** After a test's kickoff: remember its job and chain ids when it ran in the test version. */
export function rememberTestVersion(scope, kickoff) {
  if (!kickoff || kickoff.ran_in !== "test_version") return;
  for (const k of ["chain_id", "chainId", "job_id", "jobId"]) add(scope, kickoff[k]);
}

const ROUTES = [
  /^\/deploy\/jobs\/([^/?]+)\/(?:status|chain)(?:\?|$)/,
  /^\/deploy\/solutions\/[^/?]+\/skills\/[^/?]+\/test\/([^/?]+)(?:\?|$)/,
];

/** The path to call: `in=test_version` added when it reads or stops a job that ran in the test version. */
export function followTestVersion(scope, path) {
  if (typeof path !== "string") return { path, followed: false };
  if (!scopesOf(scope).some((one) => jobsOf(one, false)?.size)) return { path, followed: false };
  for (const re of ROUTES) {
    const m = path.match(re);
    if (!m) continue;
    let id;
    try { id = decodeURIComponent(m[1]); } catch { return { path, followed: false }; }
    if (!knows(scope, id) || /[?&]in=/.test(path)) return { path, followed: false };
    return { path: `${path}${path.includes("?") ? "&" : "?"}in=test_version`, followed: true };
  }
  return { path, followed: false };
}

/** A chain read in the test version names its other jobs: they are in the test version too. */
export function learnFromAnswer(scope, data, depth = 0) {
  if (!data || typeof data !== "object" || depth > 8) return;
  if (Array.isArray(data)) { for (const v of data) learnFromAnswer(scope, v, depth + 1); return; }
  for (const [k, v] of Object.entries(data)) {
    if ((k === "jobId" || k === "job_id" || k === "childJobId" || k === "rootJobId") && typeof v === "string") add(scope, v);
    else if (v && typeof v === "object") learnFromAnswer(scope, v, depth + 1);
  }
}

export function _resetTestVersionJobs() { byScope.clear(); }
