// A screen check in a workspace's test version renders as a test person (Core ui.surfaceProbe): the one of the roles named,
// the person a test with those roles ran as, so the screen shows what that test made. Box speed1, 18 Dec 2026: a coach build's
// try made a client as the test person of its roles; the check rendered as the owner view (another test person) and failed
// every round. roles is a role view, never an actor: it does not become the session's actor (touchSession binds actor_id).
//
// Run: node --test test/verify-surface-roles.test.mjs

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { setSessionCredentials, getSessionContext } from "../src/api.js";
import { tools, handleToolCall } from "../src/tools.js";

const SID = "sess-verify-surface-roles";
const seen = [];
let server;

before(async () => {
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => { raw += c; });
    req.on("end", () => {
      seen.push({ url: req.url, body: raw ? JSON.parse(raw) : null, actor: req.headers["x-adas-actor-id"] || null });
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, verdict: "surface_ok", visible_text: "Dana", calls: [], failures: [], ran_in: "test_version" }));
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

test("ateam_verify_surface declares roles: string[], a test version's role view", () => {
  const props = tools.find((t) => t.name === "ateam_verify_surface")?.inputSchema?.properties || {};
  assert.equal(props.roles?.type, "array");
  assert.deepEqual(props.roles?.items, { type: "string" });
  assert.match(props.roles?.description || "", /test version[\s\S]*roles of the test person to render as[\s\S]*\[\] for a test that named no role[\s\S]*Left out: the owner view/);
});

test("roles go to the Builder's verify-surface as they were named, and never become the session's actor", async () => {
  seen.length = 0;
  const res = await handleToolCall("ateam_verify_surface", { solution_id: "sol", plugin_id: "mcp:coach-mcp:home", roles: ["coach"], expect: { values: ["Dana"] } }, SID);
  assert.notEqual(res.isError, true, res.content?.[0]?.text);
  const call = seen.find((c) => c.url.includes("/verify-surface"));
  assert.ok(call, "verify-surface was not called");
  assert.deepEqual(call.body, { expect: { values: ["Dana"] }, roles: ["coach"] });
  assert.equal(call.actor, null, "a role view was sent as an actor");
  assert.equal(getSessionContext(SID)?.actorId ?? null, null, "roles became the session's actor");
});

test("roles [] is sent as [] (a test that named no role); roles left out, none (the Builder's owner view)", async () => {
  seen.length = 0;
  await handleToolCall("ateam_verify_surface", { solution_id: "sol", plugin_id: "mcp:coach-mcp:home", roles: [] }, SID);
  assert.deepEqual(seen.find((c) => c.url.includes("/verify-surface"))?.body, { roles: [] });

  seen.length = 0;
  await handleToolCall("ateam_verify_surface", { solution_id: "sol", plugin_id: "mcp:coach-mcp:home" }, SID);
  const call = seen.find((c) => c.url.includes("/verify-surface"));
  assert.equal("roles" in (call?.body || {}), false);
});

// Land review, 19 Dec 2026: the Builder checks a live workspace's screens in its test version unless told "live", and its
// answers say "ask again with on: \"live\"", so the tool must carry on, as ateam_conversation does.
test("on: \"live\" reaches the Builder's verify-surface; the default (test version) sends nothing", async () => {
  const props = tools.find((t) => t.name === "ateam_verify_surface")?.inputSchema?.properties || {};
  assert.deepEqual(props.on?.enum, ["test_version", "live"]);

  seen.length = 0;
  await handleToolCall("ateam_verify_surface", { solution_id: "sol", plugin_id: "mcp:coach-mcp:home", actor_id: "usr_1", on: "live" }, SID);
  assert.equal(seen.find((c) => c.url.includes("/verify-surface"))?.body?.on, "live");

  for (const on of ["test_version", undefined]) {
    seen.length = 0;
    await handleToolCall("ateam_verify_surface", { solution_id: "sol", plugin_id: "mcp:coach-mcp:home", ...(on ? { on } : {}) }, SID);
    assert.equal("on" in (seen.find((c) => c.url.includes("/verify-surface"))?.body || {}), false, String(on));
  }
});

// Final review round 1, 19 Dec 2026: a role view must not carry the session's remembered actor. A call that only named an
// actor (here one refused locally for a missing plugin_id) leaves it bound to the session, and every later call sent it as
// X-ADAS-ACTOR-ID, so a roles call could still render as, or be refused for, that actor.
test("a roles call never sends the session's remembered actor; a call without roles still does", async () => {
  const bad = await handleToolCall("ateam_verify_surface", { solution_id: "sol", actor_id: "usr_stale" }, SID);
  assert.match(JSON.stringify(bad), /plugin_id required/);
  assert.equal(getSessionContext(SID)?.actorId, "usr_stale", "the scenario: the actor is remembered");

  seen.length = 0;
  await handleToolCall("ateam_verify_surface", { solution_id: "sol", plugin_id: "mcp:coach-mcp:home", roles: ["coach"] }, SID);
  const roleCall = seen.find((c) => c.url.includes("/verify-surface"));
  assert.deepEqual(roleCall?.body, { roles: ["coach"] });
  assert.equal(roleCall?.actor, null, "a role view sent the remembered actor");

  seen.length = 0;
  await handleToolCall("ateam_verify_surface", { solution_id: "sol", plugin_id: "mcp:coach-mcp:home" }, SID);
  assert.equal(seen.find((c) => c.url.includes("/verify-surface"))?.actor, "usr_stale", "other calls keep the session's actor");
});

test("roles and actor_id together are refused before any call: one render identity", async () => {
  seen.length = 0;
  const r = await handleToolCall("ateam_verify_surface", { solution_id: "sol", plugin_id: "mcp:coach-mcp:home", roles: ["coach"], actor_id: "usr_1" }, SID);
  assert.match(JSON.stringify(r), /Name roles[\s\S]*or actor_id[\s\S]*not both/);
  assert.equal(seen.filter((c) => c.url.includes("/verify-surface")).length, 0);
});

// Final review round 2, 19 Dec 2026: the refused roles + actor_id call still bound actor_id to the session first (handleToolCall
// binds every args.actor_id), and roles with on: "live" went out with no person at all.
test("a roles call never binds its actor_id to the session, and roles with on: \"live\" is refused before any call", async () => {
  const SID2 = "sess-verify-surface-roles-2";
  setSessionCredentials(SID2, { apiKey: "adas_tenanta_00000000000000000000000000000000", apiUrl: `http://127.0.0.1:${server.address().port}`, explicit: true });
  const refused = await handleToolCall("ateam_verify_surface", { solution_id: "sol", plugin_id: "mcp:coach-mcp:home", roles: ["coach"], actor_id: "coach" }, SID2);
  assert.match(JSON.stringify(refused), /not both/);
  assert.equal(getSessionContext(SID2)?.actorId ?? null, null, "the refused call left the session acting as its actor_id");

  seen.length = 0;
  const live = await handleToolCall("ateam_verify_surface", { solution_id: "sol", plugin_id: "mcp:coach-mcp:home", roles: ["coach"], on: "live" }, SID2);
  assert.match(JSON.stringify(live), /roles choose a test person of the test version[\s\S]*Leave roles out with on:/);
  assert.equal(seen.filter((c) => c.url.includes("/verify-surface")).length, 0);
});
