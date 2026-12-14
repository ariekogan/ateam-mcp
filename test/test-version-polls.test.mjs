// STAGE 5E: a test that ran in the workspace's test version is polled and stopped there (src/testVersionJobs.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { rememberTestVersion, followTestVersion, learnFromAnswer, _resetTestVersionJobs } from "../src/testVersionJobs.js";

test("only jobs that ran in the test version are followed there", () => {
  _resetTestVersionJobs();
  rememberTestVersion("s1", { ok: true, chain_id: "c1", job_id: "j1" });
  assert.equal(followTestVersion("s1", "/deploy/jobs/c1/chain").followed, false, "a live kickoff remembers nothing");
  rememberTestVersion("s1", { ran_in: "test_version", chain_id: "c2", job_id: "j2" });
  assert.equal(followTestVersion("s1", "/deploy/jobs/c2/chain").path, "/deploy/jobs/c2/chain?in=test_version");
  assert.equal(followTestVersion("s1", "/deploy/jobs/j2/status").path, "/deploy/jobs/j2/status?in=test_version");
  assert.equal(followTestVersion("s1", "/deploy/jobs/c2/chain?wait=1").path, "/deploy/jobs/c2/chain?wait=1&in=test_version");
  assert.equal(followTestVersion("s1", "/deploy/solutions/s/skills/k/test/j2").path, "/deploy/solutions/s/skills/k/test/j2?in=test_version");
  assert.equal(followTestVersion("s1", "/deploy/jobs/other/status").followed, false);
  assert.equal(followTestVersion("s1", "/deploy/jobs/c2").followed, false, "the Builder's own deploy jobs are not Core jobs");
  assert.equal(followTestVersion("s2", "/deploy/jobs/c2/chain").followed, false, "never another session's job");
});

test("a chain read in the test version teaches its other jobs", () => {
  _resetTestVersionJobs();
  rememberTestVersion("s1", { ran_in: "test_version", chain_id: "c3" });
  learnFromAnswer("s1", { chain: { jobs: [{ jobId: "child-1", children: [{ job_id: "child-2" }] }] } });
  assert.equal(followTestVersion("s1", "/deploy/jobs/child-2/status").followed, true);
  assert.equal(followTestVersion("s1", "/deploy/solutions/s/skills/k/test/child-1").followed, true);
});
