// The GitHub-not-connected answer keeps its code in the first line of the text a tool returns (one coder, step B,
// 2026-12-09): the Builder chat reads GITHUB_NOT_CONNECTED from ateam_github_status (no GitHub = the solution is kept
// in the Builder's own store, live as built, nothing to ship) and never matches the sentence around it.
import test from "node:test";
import assert from "node:assert/strict";
import { formatError } from "../src/api.js";

test("a 428 GITHUB_NOT_CONNECTED from a route that needs GitHub names its code in the first line, with the connect guide", () => {
  const body = JSON.stringify({ ok: false, code: "GITHUB_NOT_CONNECTED", error: 'github_not_connected: tenant "t" has not connected its GitHub.' });
  const text = formatError("POST", "/deploy/solutions/s/github/push", 428, body, "https://api.x");
  const first = text.split("\n")[0];
  assert.match(first, /GitHub isn't connected for this tenant \(GITHUB_NOT_CONNECTED\)\.$/);
  assert.match(text, /connect-github/, "the connect guide is still there");
});

test("the STATUS route's 428 GITHUB_NOT_CONNECTED is the solution's true answer: not kept in GitHub, live as built, nothing to ship, no connect guide", () => {
  // Final review (2026-12-09): the status route answers it only when Core says the solution is not kept in GitHub, and the old
  // tenant-level guide ("connect GitHub, the repo is auto-created on the next deploy") sent a direct reader to the wrong admin step.
  const body = JSON.stringify({ ok: false, code: "GITHUB_NOT_CONNECTED", error: 'github_not_connected: tenant "t" has not connected its GitHub.', connect_url: "https://github.com/apps/x/installations/new" });
  for (const path of ["/deploy/solutions/s/github/status", "/deploy/solutions/s/github/status/"]) {
    const text = formatError("GET", path, 428, body, "https://api.x");
    assert.match(text.split("\n")[0], /this solution is not kept in GitHub \(GITHUB_NOT_CONNECTED\)\.$/, path);
    assert.match(text, /live as soon as it is built, and there is nothing to ship/);
    assert.doesNotMatch(text, /connect-github|Connect GitHub|isn't connected for this tenant|auto-created/, path);
  }
});

test("the older bare answer (a 409 or a 500 carrying github_not_connected) reads the same way", () => {
  for (const status of [409, 500]) {
    const first = formatError("GET", "/p", status, JSON.stringify({ error: "github_not_connected: no" }), "").split("\n")[0];
    assert.match(first, /\(GITHUB_NOT_CONNECTED\)\.$/, String(status));
  }
});

// END TO END: the tool's own answer (handleToolCall) carries the code in structuredContent.code AND in the text's first
// line, for every answer the Builder's status route gives. A disconnected solution is never read as "not kept".
import { setSessionCredentials, runToolCall, githubCodeOf } from "../src/api.js";
import * as TOOLS from "../src/tools.js";

const KEY = "adas_tenanta_00000000000000000000000000000000";
setSessionCredentials("sess-gh", { apiKey: KEY, apiUrl: "http://builder.test", explicit: true });
const statusCall = () => runToolCall("sess-gh", () => TOOLS.handleToolCall("ateam_github_status", { solution_id: "reading-list" }, "sess-gh"), { transport: "http" });
function answer(t, status, body) {
  const realFetch = globalThis.fetch;
  const paths = [];
  globalThis.fetch = async (url) => {
    paths.push(new URL(String(url)).pathname);
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  };
  t.after(() => { globalThis.fetch = realFetch; });
  return paths;
}

for (const [status, body, code, firstLine] of [
  [428, { ok: false, code: "GITHUB_NOT_CONNECTED", error: 'github_not_connected: tenant "t" has not connected its GitHub.' }, "GITHUB_NOT_CONNECTED", /this solution is not kept in GitHub \(GITHUB_NOT_CONNECTED\)\.$/],
  [409, { ok: false, code: "GITHUB_DISCONNECTED", error: "This solution is kept in GitHub, but GitHub is not connected now." }, "GITHUB_DISCONNECTED", /kept in GitHub, but GitHub is not connected now \(GITHUB_DISCONNECTED\)\.$/],
  [503, { ok: false, code: "GITHUB_STATUS_UNKNOWN", retryable: true, error: "Could not tell." }, "GITHUB_STATUS_UNKNOWN", /\(GITHUB_STATUS_UNKNOWN\)\.$/],
  [409, { error: "github_not_connected: no" }, "GITHUB_NOT_CONNECTED", /GitHub isn't connected for this tenant \(GITHUB_NOT_CONNECTED\)\.$/],
  [500, { error: "github_not_connected: no" }, "GITHUB_NOT_CONNECTED", /GitHub isn't connected for this tenant \(GITHUB_NOT_CONNECTED\)\.$/],
]) {
  test(`ateam_github_status, HTTP ${status} ${body.code || "(bare: an older Builder, said about the tenant)"}: structuredContent.code is ${code}, and the first line names it`, async (t) => {
    const paths = answer(t, status, body);
    const r = await statusCall();
    assert.equal(paths[0], "/deploy/solutions/reading-list/github/status");
    assert.equal(r.isError, true);
    assert.equal(r.structuredContent?.code, code);
    assert.match(r.content[0].text.split("\n")[0], firstLine);
    if (code !== "GITHUB_NOT_CONNECTED") assert.doesNotMatch(r.content[0].text, /GITHUB_NOT_CONNECTED|isn't connected for this tenant/);
  });
}

test("githubCodeOf: a GitHub code in the body wins over the old words; any other answer has no GitHub code", () => {
  assert.equal(githubCodeOf(JSON.stringify({ code: "GITHUB_DISCONNECTED", error: "github_not_connected" })), "GITHUB_DISCONNECTED");
  assert.equal(githubCodeOf(JSON.stringify({ code: "github_not_connected" })), "GITHUB_NOT_CONNECTED");
  assert.equal(githubCodeOf(JSON.stringify({ code: "OTHER", error: "github_not_connected: x" })), "GITHUB_NOT_CONNECTED");
  assert.equal(githubCodeOf(JSON.stringify({ code: "SKILL_NOT_FOUND" })), null);
  assert.equal(githubCodeOf("bad gateway"), null);
  assert.equal(githubCodeOf(undefined), null);
});

test("another tool's failure keeps its own code (only a GitHub answer sets one)", async (t) => {
  answer(t, 404, { ok: false, code: "SOLUTION_NOT_FOUND", error: "no such solution" });
  const r = await statusCall();
  assert.notEqual(r.structuredContent?.code, "GITHUB_NOT_CONNECTED");
  assert.ok(!/^GITHUB_/.test(r.structuredContent?.code || ""));
});
