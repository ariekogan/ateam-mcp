import { AsyncLocalStorage } from "node:async_hooks";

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

// ONE RECORD PER JOB, evicted as one: a job id -> the scopes that may follow it. The cap counts JOBS (newest kept), so a
// workspace's two scopes (its name and its key's fingerprint) never cost two places, and many other workspaces' tests evict
// only older jobs, never a scope's whole memory at once.
const MAX_JOBS = 20000;
const byJob = new Map(); // job id -> Set(scopes), oldest job first

const scopesOf = (scope) => (Array.isArray(scope) ? scope : [scope]).filter((x) => typeof x === "string" && x);

function add(scope, id) {
  if (typeof id !== "string" || !id) return;
  const scopes = scopesOf(scope);
  if (!scopes.length) return;
  const had = byJob.get(id);
  byJob.delete(id); // re-insert: the newest job is kept longest
  byJob.set(id, new Set([...(had || []), ...scopes]));
  while (byJob.size > MAX_JOBS) byJob.delete(byJob.keys().next().value);
}

const knows = (scope, id) => {
  const owners = byJob.get(id);
  return Boolean(owners) && scopesOf(scope).some((one) => owners.has(one));
};

/** After a test's kickoff: remember its job and chain ids when it ran in the test version. */
export function rememberTestVersion(scope, kickoff) {
  if (!kickoff || kickoff.ran_in !== "test_version") return;
  for (const k of ["chain_id", "chainId", "job_id", "jobId"]) add(scope, kickoff[k]);
}

const ROUTES = [
  /^\/deploy\/jobs\/([^/?]+)\/(?:status|chain)(?:\?|$)/,
  /^\/deploy\/solutions\/[^/?]+\/skills\/[^/?]+\/test\/([^/?]+)(?:\?|$)/,
];

// THE CALLER'S OWN WORD, FOR ONE CALL: a poll or abort that says on: "test_version" or "live" (src/tools.js) runs inside
// withPollOn, and its word decides where that call goes, for that call only: nothing is remembered from it, so a wrong word is
// corrected by the next call. With no word, what this server remembers decides (it is lost when the server restarts, which is
// why the kickoff's poll commands carry the word).
const callOn = new AsyncLocalStorage();
export function withPollOn(on, fn) {
  return on === "test_version" || on === "live" ? callOn.run(on, fn) : fn();
}

/** The path to call: `in=test_version` added when it reads or stops a job that ran in the test version. */
export function followTestVersion(scope, path) {
  if (typeof path !== "string") return { path, followed: false };
  const said = callOn.getStore();
  if (said === "live") return { path, followed: false };
  if (said !== "test_version" && (!scopesOf(scope).length || !byJob.size)) return { path, followed: false };
  for (const re of ROUTES) {
    const m = path.match(re);
    if (!m) continue;
    let id;
    try { id = decodeURIComponent(m[1]); } catch { return { path, followed: false }; }
    if (/[?&]in=/.test(path)) return { path, followed: false };
    if (said !== "test_version" && !knows(scope, id)) return { path, followed: false };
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

export function _resetTestVersionJobs() { byJob.clear(); }
