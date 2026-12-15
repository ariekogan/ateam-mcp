// STAGE 5E: a test that ran in the workspace's test version is polled and stopped there (src/testVersionJobs.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { rememberTestVersion, followTestVersion, learnFromAnswer, _resetTestVersionJobs } from "../src/testVersionJobs.js";
import { setSessionCredentials, clearSession, testVersionScope } from "../src/api.js";

test("only jobs that ran in the test version are followed there", () => {
  _resetTestVersionJobs();
  rememberTestVersion("prod|ws-a", { ok: true, chain_id: "c1", job_id: "j1" });
  assert.equal(followTestVersion("prod|ws-a", "/deploy/jobs/c1/chain").followed, false, "a live kickoff remembers nothing");
  rememberTestVersion("prod|ws-a", { ran_in: "test_version", chain_id: "c2", job_id: "j2" });
  assert.equal(followTestVersion("prod|ws-a", "/deploy/jobs/c2/chain").path, "/deploy/jobs/c2/chain?in=test_version");
  assert.equal(followTestVersion("prod|ws-a", "/deploy/jobs/j2/status").path, "/deploy/jobs/j2/status?in=test_version");
  assert.equal(followTestVersion("prod|ws-a", "/deploy/jobs/c2/chain?wait=1").path, "/deploy/jobs/c2/chain?wait=1&in=test_version");
  assert.equal(followTestVersion("prod|ws-a", "/deploy/solutions/s/skills/k/test/j2").path, "/deploy/solutions/s/skills/k/test/j2?in=test_version");
  assert.equal(followTestVersion("prod|ws-a", "/deploy/jobs/other/status").followed, false);
  assert.equal(followTestVersion("prod|ws-a", "/deploy/jobs/c2").followed, false, "the Builder's own deploy jobs are not Core jobs");
  assert.equal(followTestVersion("prod|ws-b", "/deploy/jobs/c2/chain").followed, false, "never another workspace's job");
  assert.equal(followTestVersion(null, "/deploy/jobs/c2/chain").followed, false, "no workspace: nothing followed");
});

test("a chain read in the test version teaches its other jobs", () => {
  _resetTestVersionJobs();
  rememberTestVersion("prod|ws-a", { ran_in: "test_version", chain_id: "c3" });
  learnFromAnswer("prod|ws-a", { chain: { jobs: [{ jobId: "child-1", children: [{ job_id: "child-2" }] }] } });
  assert.equal(followTestVersion("prod|ws-a", "/deploy/jobs/child-2/status").followed, true);
  assert.equal(followTestVersion("prod|ws-a", "/deploy/solutions/s/skills/k/test/child-1").followed, true);
});

// Review round 1 of PR 127: a client may open a fresh MCP session for every call, so the poll after a kickoff often comes
// from another session. Every session signed in to the same workspace follows its test-version jobs; another one does not.
test("a poll from a fresh session of the same workspace still follows the test version", () => {
  _resetTestVersionJobs();
  const key = "adas_prod_ws-a_" + "x".repeat(32);
  setSessionCredentials("kick", { tenant: "ws-a", apiKey: key });
  setSessionCredentials("poll", { tenant: "ws-a", apiKey: key });
  setSessionCredentials("other", { tenant: "ws-b", apiKey: "adas_prod_ws-b_" + "y".repeat(32) });
  try {
    assert.deepEqual(testVersionScope("kick"), testVersionScope("poll"));
    assert.notDeepEqual(testVersionScope("kick"), testVersionScope("other"));
    assert.ok(!JSON.stringify(testVersionScope("kick")).includes(key), "the key itself is never a scope");
    assert.deepEqual(testVersionScope("nobody"), []);
    rememberTestVersion(testVersionScope("kick"), { ran_in: "test_version", chain_id: "c9" });
    assert.equal(followTestVersion(testVersionScope("poll"), "/deploy/jobs/c9/chain").followed, true);
    assert.equal(followTestVersion(testVersionScope("other"), "/deploy/jobs/c9/chain").followed, false);
  } finally {
    for (const s of ["kick", "poll", "other"]) clearSession(s);
  }
});

// Review round 2 of PR 127: a session whose workspace lookup failed (http.js seeds the key with tenant null; Core names the
// workspace from the key) still remembers its test-version jobs, and a later session of the same key follows them, also once
// the lookup has worked and the workspace is known.
test("a key whose workspace lookup failed still follows its test-version jobs from a fresh session", () => {
  _resetTestVersionJobs();
  const key = "adas_prod_" + "z".repeat(60);
  setSessionCredentials("kick", { tenant: null, apiKey: key });
  setSessionCredentials("poll", { tenant: "ws-c", apiKey: key });
  setSessionCredentials("stranger", { tenant: null, apiKey: "adas_prod_" + "q".repeat(60) });
  try {
    assert.equal(testVersionScope("kick").length, 1);
    rememberTestVersion(testVersionScope("kick"), { ran_in: "test_version", job_id: "j7" });
    assert.equal(followTestVersion(testVersionScope("kick"), "/deploy/jobs/j7/status").followed, true);
    assert.equal(followTestVersion(testVersionScope("poll"), "/deploy/jobs/j7/status").followed, true);
    assert.equal(followTestVersion(testVersionScope("stranger"), "/deploy/jobs/j7/status").followed, false);
  } finally {
    for (const s of ["kick", "poll", "stranger"]) clearSession(s);
  }
});

// Review round 3 of PR 127: the cap counts jobs, not scopes, so many other workspaces' tests never evict a workspace's memory.
test("many other workspaces' tests do not evict an earlier workspace's job", () => {
  _resetTestVersionJobs();
  const mine = ["prod|ws:A", "prod|key:a"];
  rememberTestVersion(mine, { ran_in: "test_version", chain_id: "cA" });
  for (let i = 0; i < 1000; i++) rememberTestVersion([`prod|ws:W${i}`, `prod|key:k${i}`], { ran_in: "test_version", chain_id: `c${i}`, job_id: `j${i}` });
  assert.equal(followTestVersion(mine, "/deploy/jobs/cA/chain").followed, true);
  assert.equal(followTestVersion(["prod|ws:W1"], "/deploy/jobs/cA/chain").followed, false, "never another workspace's job");
  assert.equal(followTestVersion([], "/deploy/jobs/cA/chain").followed, false);
});

// Land review of PR 127: after a restart this server remembers nothing, so a poll's own on: "test_version" sends THAT call
// there; on: "live" keeps it on live even for a remembered job; and the word is never remembered, so a wrong one is corrected
// by the next call (re-check of the land review).
test("on applies to its own call only: test_version after a restart, live always wins, nothing sticks", async () => {
  const { withPollOn } = await import("../src/testVersionJobs.js");
  _resetTestVersionJobs();
  const me = ["prod|ws:A"];
  const at = (on) => withPollOn(on, () => followTestVersion(me, "/deploy/jobs/L1/status"));
  assert.equal(at(undefined).followed, false, "nothing remembered: live");
  assert.equal(at("test_version").path, "/deploy/jobs/L1/status?in=test_version", "the caller's word after a restart");
  assert.equal(at("live").followed, false, "a wrong word is corrected by the next call");
  assert.equal(at(undefined).followed, false, "the word was never remembered");
  rememberTestVersion(me, { ran_in: "test_version", job_id: "L1" });
  assert.equal(at(undefined).followed, true, "remembered: followed");
  assert.equal(at("live").followed, false, "on: live goes to live even for a remembered job");
  assert.equal(withPollOn("test_version", () => followTestVersion([], "/deploy/jobs/x/status?in=live")).followed, false, "an explicit in= is never changed");
  const src = (await import("node:fs")).readFileSync(new URL("../src/tools.js", import.meta.url), "utf8");
  assert.match(src, /POLL_ON_TOOLS\.has\(name\) \? withPollOn\(args\?\.on, \(\) => handler\(args, sessionId\)\)/);
  for (const t of ["ateam_test_status", "ateam_get_chain", "ateam_chain_status", "ateam_test_abort"]) assert.match(src, new RegExp(`"${t}"[^\\]]*\\]\\);\\n// as_me|POLL_ON_TOOLS = new Set\\(\\[[^\\]]*"${t}"`));
  assert.match(src, /slim: `ateam_chain_status\(chain_id: "\$\{chainId\}"\$\{onTv\}\)/);
});
