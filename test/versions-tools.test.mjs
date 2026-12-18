// ateam_versions / ateam_make_live / ateam_go_back — the workspace's Versions for the OWNER's own agent (Arie, 2026-12-15) and an
// ADMIN's (2026-12-16, while the owner leaves Versions > AI agents on).
// Behavioural: the real dispatcher against a local server playing the Builder. Core decides who may (releaseDoor); this
// pins what the tools send, that only the number goes, that a refusal comes back with its code and words, and that a call
// with no answer in time says to look before asking again (it may have gone live).
// Run: node --test test/versions-tools.test.mjs
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { setSessionCredentials } from "../src/api.js";
import { handleToolCall, tools, TOOL_SAFETY, AGENT_EXPOSURE } from "../src/tools.js";

const SID = "sess-versions-tools";
let seen = [];
let reply = null;
let server;

before(async () => {
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      seen.push({ method: req.method, url: req.url, body: raw ? JSON.parse(raw) : null });
      res.writeHead(reply?.status || 200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(reply?.body ?? {}));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  setSessionCredentials(SID, {
    apiKey: "adas_tenanta_00000000000000000000000000000000",
    apiUrl: `http://127.0.0.1:${server.address().port}`,
    explicit: true,
  });
});
after(() => server.close());

const run = async (name, args) => {
  seen = [];
  const res = await handleToolCall(name, args, SID);
  return { res, out: JSON.parse(res.content[0].text) };
};

test("the three tools are advertised and classified: reading is read, making live and going back change what runs", () => {
  for (const n of ["ateam_versions", "ateam_make_live", "ateam_go_back"]) assert.ok(tools.find((x) => x.name === n), n);
  assert.ok(TOOL_SAFETY.read.includes("ateam_versions"));
  assert.ok(TOOL_SAFETY.destructive.includes("ateam_make_live"));
  assert.ok(TOOL_SAFETY.destructive.includes("ateam_go_back"));
  assert.ok(AGENT_EXPOSURE.outside_only.includes("ateam_make_live"), "the in-product builder is never a person's own sign-in");
  assert.ok(AGENT_EXPOSURE.outside_only.includes("ateam_go_back"));
  const live = tools.find((x) => x.name === "ateam_make_live");
  assert.deepEqual(live.inputSchema.required, ["candidate"]);
  assert.match(live.description, /OWNER or an ADMIN, signed in as themself/);
  assert.match(live.description, /ADMIN_AGENTS_OFF/);
  assert.match(live.description, /that person asked for it/);
  const promote = tools.find((x) => x.name === "ateam_github_promote");
  assert.match(promote.description, /^GONE/);
  assert.match(promote.description, /ateam_make_live/);
});

test("ateam_versions reads the Builder's versions door", async () => {
  reply = { body: { ok: true, live: { seq: 4, version: "1.0.1" }, waiting: [{ seq: 5, label: "1.0.2", pending: true }] } };
  const { out } = await run("ateam_versions", {});
  assert.equal(out.waiting[0].seq, 5);
  assert.deepEqual([seen[0].method, seen[0].url], ["GET", "/deploy/versions"]);
});

test("ateam_make_live and ateam_go_back send only the number", async () => {
  reply = { body: { ok: true, release: { seq: 5, label: "1.0.2" }, state: "up to date" } };
  const a = await run("ateam_make_live", { candidate: 5, tenant: "other", solution_id: "x" });
  assert.equal(a.out.state, "up to date");
  assert.deepEqual([seen[0].method, seen[0].url, seen[0].body], ["POST", "/deploy/versions/make-live", { candidate: 5 }]);
  await run("ateam_go_back", { release: 3, candidate: 9 });
  assert.deepEqual([seen[0].url, seen[0].body], ["/deploy/versions/go-back", { release: 3 }]);
});

test("a number that is not a candidate's is refused here, and nothing is sent", async () => {
  for (const bad of [0, -2, 1.5, "5", undefined]) {
    const { out } = await run("ateam_make_live", { candidate: bad });
    assert.equal(out.code, "BAD_PARAMS", String(bad));
  }
  assert.equal(seen.length, 0);
});

test("a refusal comes back with its code and words, as the result (no retry)", async () => {
  reply = { status: 403, body: { ok: false, code: "PERSONAL_SIGN_IN_REQUIRED", error: "needs the owner signed in as themself", hint: "sign in" } };
  const { out } = await run("ateam_make_live", { candidate: 5 });
  assert.equal(out.code, "PERSONAL_SIGN_IN_REQUIRED");
  assert.equal(out.http_status, 403);
  assert.equal(seen.length, 1, "sent once");
  reply = { status: 409, body: { ok: false, code: "GO_BACK_UNSAFE", error: "not safe" } };
  assert.equal((await run("ateam_go_back", { release: 2 })).out.code, "GO_BACK_UNSAFE");
});

test("an empty or odd answer is never reported as done (SIL round 1)", async () => {
  for (const body of [{}, { state: "up to date" }, { ok: "yes" }]) {
    reply = { body };
    const { out } = await run("ateam_make_live", { candidate: 5 });
    assert.equal(out.ok, false, JSON.stringify(body));
    assert.equal(out.code, "NO_ANSWER");
    assert.match(out.error, /ateam_versions/);
  }
});

test("a refusal in a 200 answer is handed over as it is, never NO_ANSWER (SIL round 2)", async () => {
  reply = { body: { ok: false, code: "STALE_CANDIDATE", error: "live changed after it was tested: deploy again" } };
  const { out } = await run("ateam_make_live", { candidate: 5 });
  assert.equal(out.ok, false);
  assert.equal(out.code, "STALE_CANDIDATE");
  assert.match(out.error, /deploy again/);
});

// ateam_refresh_test_data (Arie, 2026-12-17: "do the ateam-mcp can request to refresh business data as well?" yes; "it also need to
// know how OLD the test copy"): owner or admin, personal sign-in (the Builder's door refuses a bare key); the age is test_data in
// ateam_versions.
test("ateam_refresh_test_data is advertised for outside agents only, sends nothing but the call, and hands refusals back", async () => {
  const t = tools.find((x) => x.name === "ateam_refresh_test_data");
  assert.ok(t);
  assert.deepEqual(t.inputSchema.required, ["confirm"]);
  assert.match(t.description, /OWNER or an ADMIN, signed in as themself/);
  assert.match(t.description, /ask the person before you call it/);
  assert.match(t.description, /cannot see the chat: it does not check that they agreed/);
  assert.match(t.description, /test_data\.ended_at/);
  assert.ok(AGENT_EXPOSURE.outside_only.includes("ateam_refresh_test_data"));
  assert.ok(TOOL_SAFETY.destructive.includes("ateam_refresh_test_data"), "records made by earlier tries are replaced");
  assert.match(tools.find((x) => x.name === "ateam_versions").description, /ended_at` = WHEN IT WAS COPIED/);
  // Without the person's yes (confirm:true), nothing leaves.
  for (const args of [{}, { confirm: false }, { confirm: "true" }]) {
    const no = await run("ateam_refresh_test_data", args);
    assert.deepEqual([no.out.ok, no.out.code, seen.length], [false, "CONFIRM_REQUIRED", 0], JSON.stringify(args));
    assert.match(no.out.error, /Nothing was sent/);
  }
  reply = { body: { ok: true, started: true } };
  const { out } = await run("ateam_refresh_test_data", { confirm: true, tenant: "other", copy: "tc-x" });
  assert.deepEqual([out.ok, out.started, out._where?.tenant], [true, true, "tenanta"], "says which workspace it acted on");
  assert.deepEqual([seen[0].method, seen[0].url, seen[0].body], ["POST", "/deploy/versions/refresh-test-data", {}]);
  reply = { status: 409, body: { ok: false, code: "TEST_VERSION_BUSY", error: "being made from what is live", hint: "later" } };
  const busy = await run("ateam_refresh_test_data", { confirm: true });
  assert.deepEqual([busy.out.code, busy.out.http_status, seen.length], ["TEST_VERSION_BUSY", 409, 1]);
  reply = { body: {} };
  const odd = await run("ateam_refresh_test_data", { confirm: true });
  assert.equal(odd.out.code, "NO_ANSWER");
  assert.match(odd.out.error, /copy may have started/);
  assert.doesNotMatch(odd.out.error, /going live/);
});
