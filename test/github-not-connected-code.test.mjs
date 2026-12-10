// THE STATUS READ'S ANSWER ABOUT THE SOLUTION'S SOURCE (one coder, step B, 2026-12-09). The Builder's status route answers
// 428 GITHUB_NOT_CONNECTED (not kept in GitHub: live as built, nothing to ship), 409 GITHUB_DISCONNECTED (kept, disconnected)
// or 503 GITHUB_STATUS_UNKNOWN (Core could not tell). The Builder chat reads the code of ateam_github_status, never the prose:
// the code is in the text's first line AND in structuredContent.code. Only that route's answer is read this way: any other
// GitHub call that fails because GitHub is not connected (push, patch, promote ...) keeps its connect guide and no code, so
// "nothing to ship" is never said about a push that did not happen (final review, third hold, 2026-12-09).
//
// Run: node --test test/github-not-connected-code.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { formatError, sourceAnswerOf, setSessionCredentials, runToolCall } from "../src/api.js";
import * as TOOLS from "../src/tools.js";

const STATUS = "/deploy/solutions/reading-list/github/status";
const NOT_KEPT = { ok: false, code: "GITHUB_NOT_CONNECTED", error: 'github_not_connected: tenant "t" has not connected its GitHub.' };
const DISCONNECTED = { ok: false, code: "GITHUB_DISCONNECTED", error: "This solution is kept in GitHub, but GitHub is not connected now." };
const UNKNOWN = { ok: false, code: "GITHUB_STATUS_UNKNOWN", retryable: true, error: "Could not tell." };

test("sourceAnswerOf: exactly the status route's three shapes, nothing else", () => {
  const j = JSON.stringify;
  assert.deepEqual(sourceAnswerOf("GET", STATUS, 428, j(NOT_KEPT)), { code: "GITHUB_NOT_CONNECTED", said: NOT_KEPT.error });
  assert.equal(sourceAnswerOf("GET", STATUS + "/", 409, j(DISCONNECTED))?.code, "GITHUB_DISCONNECTED");
  assert.equal(sourceAnswerOf("GET", STATUS, 503, j(UNKNOWN))?.code, "GITHUB_STATUS_UNKNOWN");
  // another route, another method, another status, no code, an older Builder's bare words: none of them
  assert.equal(sourceAnswerOf("POST", "/deploy/solutions/reading-list/github/push", 428, j(NOT_KEPT)), null);
  assert.equal(sourceAnswerOf("POST", STATUS, 428, j(NOT_KEPT)), null);
  assert.equal(sourceAnswerOf("GET", STATUS, 409, j(NOT_KEPT)), null);
  assert.equal(sourceAnswerOf("GET", STATUS, 500, j({ error: "github_not_connected: no" })), null);
  assert.equal(sourceAnswerOf("GET", STATUS, 428, "not json"), null);
  assert.equal(sourceAnswerOf("GET", "/deploy/solutions/a/b/github/status", 428, j(NOT_KEPT)), null);
});

test("formatError, status route: each answer names its code in the first line and says what it means; no connect guide", () => {
  const notKept = formatError("GET", STATUS, 428, JSON.stringify({ ...NOT_KEPT, connect_url: "https://github.com/apps/x/installations/new" }), "https://api.x");
  assert.match(notKept.split("\n")[0], /this solution is not kept in GitHub \(GITHUB_NOT_CONNECTED\)\.$/);
  assert.match(notKept, /live as soon as it is built, and there is nothing to ship/);
  assert.doesNotMatch(notKept, /connect-github|Connect GitHub|isn't connected for this tenant|auto-created/);
  const disc = formatError("GET", STATUS, 409, JSON.stringify(DISCONNECTED), "https://api.x");
  assert.match(disc.split("\n")[0], /kept in GitHub, but GitHub is not connected now \(GITHUB_DISCONNECTED\)\.$/);
  assert.doesNotMatch(disc, /already exist|nothing to ship/);
  const unk = formatError("GET", STATUS, 503, JSON.stringify(UNKNOWN), "https://api.x");
  assert.match(unk.split("\n")[0], /\(GITHUB_STATUS_UNKNOWN\)\.$/);
  assert.doesNotMatch(unk, /temporarily unavailable/);
});

test("formatError, any other GitHub call that is not connected: the connect guide as before, no code in the first line", () => {
  for (const [method, path, status] of [["POST", "/deploy/solutions/s/github/push", 428], ["POST", "/deploy/solutions/s/github/patch", 409], ["GET", STATUS, 500]]) {
    const text = formatError(method, path, status, JSON.stringify({ error: "github_not_connected: no", code: status === 428 ? "GITHUB_NOT_CONNECTED" : undefined }), "https://api.x");
    assert.match(text.split("\n")[0], /GitHub isn't connected for this tenant\.$/, path);
    assert.match(text, /connect-github/);
    assert.doesNotMatch(text, /nothing to ship/);
  }
});

// END TO END: the tool's own answer (handleToolCall), over a stubbed fetch.
const KEY = "adas_tenanta_00000000000000000000000000000000";
setSessionCredentials("sess-gh", { apiKey: KEY, apiUrl: "http://builder.test", explicit: true });
const call = (tool, args) => runToolCall("sess-gh", () => TOOLS.handleToolCall(tool, args, "sess-gh"), { transport: "http" });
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

for (const [status, body, firstLine] of [
  [428, NOT_KEPT, /this solution is not kept in GitHub \(GITHUB_NOT_CONNECTED\)\.$/],
  [409, DISCONNECTED, /kept in GitHub, but GitHub is not connected now \(GITHUB_DISCONNECTED\)\.$/],
  [503, UNKNOWN, /\(GITHUB_STATUS_UNKNOWN\)\.$/],
]) {
  test(`ateam_github_status, HTTP ${status} ${body.code}: structuredContent.code is ${body.code}, and the first line names it`, async (t) => {
    const paths = answer(t, status, body);
    const r = await call("ateam_github_status", { solution_id: "reading-list" });
    assert.equal(paths[0], STATUS);
    assert.equal(r.isError, true);
    assert.equal(r.structuredContent?.code, body.code);
    assert.match(r.content[0].text.split("\n")[0], firstLine);
  });
}

test("ateam_github_status from an older Builder (a bare github_not_connected 500): no source code, the connect guide", async (t) => {
  answer(t, 500, { error: "github_not_connected: no" });
  const r = await call("ateam_github_status", { solution_id: "reading-list" });
  assert.ok(!/^GITHUB_/.test(r.structuredContent?.code || ""), r.structuredContent?.code);
  assert.match(r.content[0].text.split("\n")[0], /GitHub isn't connected for this tenant\.$/);
});

test("a push that fails because GitHub is not connected never carries a source code: nobody is told there is nothing to ship", async (t) => {
  const paths = answer(t, 428, NOT_KEPT);
  const r = await call("ateam_github_push", { solution_id: "reading-list" });
  assert.match(paths[0] || "", /\/github\/push$/);
  assert.equal(r.isError, true);
  assert.ok(!/^GITHUB_/.test(r.structuredContent?.code || ""), r.structuredContent?.code);
  assert.doesNotMatch(r.content[0].text, /nothing to ship/);
  assert.match(r.content[0].text, /connect-github/);
});

test("ateam_status_all says each solution's source answer as itself, never \"not configured\" for a disconnected or unknown one", async (t) => {
  // Final review (2026-12-10): the sweep swallowed every status error as "not configured", so a SysAdmin was told a solution kept
  // in GitHub (its GitHub disconnected now) had no GitHub at all.
  setSessionCredentials("sess-master", { tenant: "tenanta", masterKey: "made-up-master-key", apiUrl: "http://builder.test", explicit: true });
  const byTenant = { t1: [428, NOT_KEPT], t2: [409, DISCONNECTED], t3: [503, UNKNOWN], t4: [500, { error: "boom" }] };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const path = new URL(String(url)).pathname;
    const tenant = (init.headers?.["X-ADAS-TENANT"] ?? init.headers?.["x-adas-tenant"]) || null;
    const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
    if (path === "/deploy/tenants") return json(200, { tenants: Object.keys(byTenant).map((id) => ({ id })) });
    if (path === "/deploy/solutions") return json(200, { ok: true, solutions: [{ id: `sol-${tenant}` }] });
    if (path.endsWith("/github/status")) return json(...byTenant[tenant]);
    return json(404, { error: "not_found" });
  };
  t.after(() => { globalThis.fetch = realFetch; });
  const r = await runToolCall("sess-master", () => TOOLS.handleToolCall("ateam_status_all", {}, "sess-master"), { transport: "stdio" });
  const out = JSON.parse(r.content[0].text);
  const gh = Object.fromEntries((out.results || out.solutions || out).map((x) => [x.tenant, x.github]));
  assert.deepEqual(gh.t1, { source: "GITHUB_NOT_CONNECTED", says: "this solution is not kept in GitHub" });
  assert.deepEqual(gh.t2, { source: "GITHUB_DISCONNECTED", says: "this solution is kept in GitHub, but GitHub is not connected now" });
  assert.deepEqual(gh.t3, { source: "GITHUB_STATUS_UNKNOWN", says: "could not tell whether this solution is kept in GitHub" });
  assert.equal(gh.t4, "not configured", "any other failure reads as before");
});
