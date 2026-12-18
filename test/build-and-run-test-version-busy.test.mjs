// The test version busy (17 Dec 2026, Arie: "the blocking error tells the builder EXACTLY why it refused"): the Builder's deploy door
// refuses before any step (nothing_changed) with Core's code, words and the making's progress. ateam_build_and_run hands that on
// as a refusal (refused, code, error, retry, making_progress; phase "refused"), not as "Deployment returned an error".
// Run: node --test test/build-and-run-test-version-busy.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { handlers, deployRefusalOf } from "../src/tools.js";

const REFUSAL = {
  ok: false, code: "TEST_VERSION_BUSY", nothing_changed: true, making: true, skills_deployed: 0,
  error: "This change goes to the workspace's test version first, and that is not possible right now: it is being made from what is live. Nothing was changed.",
  making_progress: { started_at: "2026-12-17T23:30:55.668Z", step: "install", counts: { agents: 1, tools: 1 } },
  retry: "Nothing was changed. Deploy again once the test version is free.",
};

test("deployRefusalOf: only the door's refusal before any step", () => {
  assert.deepEqual(deployRefusalOf(REFUSAL), {
    refused: true, code: "TEST_VERSION_BUSY", error: REFUSAL.error, retry: REFUSAL.retry, making: true, making_progress: REFUSAL.making_progress,
  });
  // The async job carries the same answer, its words as `message` too.
  assert.equal(deployRefusalOf({ ...REFUSAL, status: "failed", stage: "refused", refused: true }).code, "TEST_VERSION_BUSY");
  for (const other of [null, {}, { ok: true }, { ok: false, code: "X", error: "boom" }, { ...REFUSAL, ok: true }]) assert.equal(deployRefusalOf(other), null);
});

test("ateam_build_and_run hands the refusal on: code, Core's words, the making's progress, and the deploy phase says refused", async () => {
  const origFetch = global.fetch;
  const sent = [];
  global.fetch = async (url, init = {}) => {
    const u = String(url);
    sent.push([init.method || "GET", u]);
    const [status, body] = /\/deploy\/solution$/.test(new URL(u).pathname) ? [409, REFUSAL] : [200, { ok: true, valid: true, errors: [], warnings: [] }];
    return { ok: status < 400, status, headers: { get: () => "application/json" }, json: async () => body, text: async () => JSON.stringify(body) };
  };
  try {
    const result = await handlers.ateam_build_and_run({
      solution: { id: "walkmate", name: "WalkMate", skills: [{ id: "walk" }] },
      skills: [{ id: "walk", name: "Walk", role: { name: "Walk", persona: "x" } }],
      mcp_store: {}, skip_github: true,
    }, "sid");
    const deployPosts = sent.filter(([m, u]) => m === "POST" && /\/deploy\/solution$/.test(new URL(u).pathname));
    assert.equal(deployPosts.length, 1, `one deploy, never sent again: ${JSON.stringify(result).slice(0, 400)}`);
    assert.equal(result.ok, false);
    assert.deepEqual([result.refused, result.code, result.retry, result.making_progress], [true, "TEST_VERSION_BUSY", REFUSAL.retry, REFUSAL.making_progress]);
    assert.match(result.error, /being made from what is live/);
    assert.deepEqual(result.phases.at(-1), { phase: "deploy", status: "refused" });
  } finally { global.fetch = origFetch; }
});
