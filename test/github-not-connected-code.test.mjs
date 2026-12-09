// The GitHub-not-connected answer keeps its code in the first line of the text a tool returns (one coder, step B,
// 2026-12-09): the Builder chat reads GITHUB_NOT_CONNECTED from ateam_github_status (no GitHub = the solution is kept
// in the Builder's own store, live as built, nothing to ship) and never matches the sentence around it.
import test from "node:test";
import assert from "node:assert/strict";
import { formatError } from "../src/api.js";

test("a 428 GITHUB_NOT_CONNECTED answer (the status route's) names its code in the first line", () => {
  const body = JSON.stringify({ ok: false, code: "GITHUB_NOT_CONNECTED", error: 'github_not_connected: tenant "t" has not connected its GitHub.' });
  const text = formatError("GET", "/deploy/solutions/s/github/status", 428, body, "https://api.x");
  const first = text.split("\n")[0];
  assert.match(first, /GitHub isn't connected for this tenant \(GITHUB_NOT_CONNECTED\)\.$/);
  assert.match(text, /connect-github/, "the connect guide is still there");
});

test("the older bare answer (a 409 or a 500 carrying github_not_connected) reads the same way", () => {
  for (const status of [409, 500]) {
    const first = formatError("GET", "/p", status, JSON.stringify({ error: "github_not_connected: no" }), "").split("\n")[0];
    assert.match(first, /\(GITHUB_NOT_CONNECTED\)\.$/, String(status));
  }
});
