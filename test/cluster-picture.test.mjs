// THE CLUSTER PICTURE (src/clusterPicture.js, tools.js clusterOfSession): a builder works in one workspace, and a cluster is
// ONE solution across several. On prod a builder in a cluster's master, which had one agent, said "a single generalist, not
// yet a team" while the rest of the team ran in the cluster's other workspace (Arie, 2026-12-20).
//
// What must hold:
//   - the list of the person's workspaces shows the hierarchy: each row says its cluster, and each cluster is drawn once;
//   - in a workspace of a cluster, ateam_bootstrap, a switch's answer and ateam_list_solutions carry the whole cluster as
//     that workspace may see it, with each member's kind (a copy of the master's code, or its own code);
//   - a member never learns the cluster's other members, and is told there may be some;
//   - a workspace in no cluster gets nothing added;
//   - a read that failed says "unknown", never nothing (nothing reads as "in no cluster"), and never fails the answer;
//   - both sign-ins say it the same way: the person's own list (personal sign-in) and the workspace's own view (a key).
//
// Run: node --test test/cluster-picture.test.mjs
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createServer as createHttpServer } from "node:http";
import { fromList, fromMap, clusterBlock, listPicture, clusterUnknown, KIND_TEXT, CODE_MEANS, CLUSTER_READ_FIRST } from "../src/clusterPicture.js";
import { _setCoreFetch, deriveServiceSecret } from "../src/grantAuth.js";
import { seedGrantSession } from "../src/grantSession.js";
import { setSessionCredentials, clearSession, getCredentials } from "../src/api.js";
import { handleToolCall, tools } from "../src/tools.js";

process.env.CORE_MCP_SECRET = "test-master";
process.env.ADAS_CORE_URL = "http://core.test:4000";
after(() => _setCoreFetch(null));
beforeEach(() => _setCoreFetch(null));

// ── Core's two answers, as Core sends them ──────────────────────────────────

const HQ_TEAM = { solution: "Token HQ", about: "Head office: monthly statement, second-key decisions.", agents: ["HQ assistant"] };
const DESK_TEAM = { solution: "Token desk", about: "The trading desk.", agents: ["Desk trader", "Risk officer", "Settlement clerk"] };

/** The person's list (cp.agent_auth_api listWorkspaces): owner of a cluster's master and of one of its two members. */
const OWNER_LIST = [
  { tenant: "solo", name: "Solo", role: "owner" },
  {
    tenant: "ti-hq", name: "Token Israel HQ", role: "owner", team: HQ_TEAM,
    clusters: [{
      id: "cl_ti", name: "Token Israel", role: "master",
      members: [{ tenant: "ti-desk", name: "Token desk", copy: false, yours: true }, { tenant: "ti-branch", name: "Branch 7", copy: true, yours: false }],
    }],
  },
  {
    tenant: "ti-desk", name: "Token desk", role: "admin", team: DESK_TEAM,
    clusters: [{ id: "cl_ti", name: "Token Israel", role: "member", copy: false, master: { tenant: "ti-hq", name: "Token Israel HQ", yours: true } }],
  },
];

/** The same cluster for a person who administers only the member. */
const MEMBER_ONLY_LIST = [
  {
    tenant: "ti-desk", name: "Token desk", role: "admin", team: DESK_TEAM,
    clusters: [{ id: "cl_ti", name: "Token Israel", role: "member", copy: false, master: { tenant: "ti-hq", name: "Token Israel HQ", yours: false } }],
  },
];

// ── The composer (pure) ─────────────────────────────────────────────────────

test("the master's block holds the whole cluster: every member, its kind, and the teams the person may read", () => {
  const block = clusterBlock(fromList(OWNER_LIST), "ti-hq");
  assert.equal(block.read_first, CLUSTER_READ_FIRST);
  assert.match(block.team_means, /LIVE in it now/);
  assert.equal(block.clusters.length, 1);
  const c = block.clusters[0];
  assert.equal(c.cluster, "Token Israel");
  assert.equal(c.this_workspace, "the master");
  assert.deepEqual(c.workspaces.map((w) => [w.tenant, w.part, !!w.here, !!w.yours]), [
    ["ti-hq", "master", true, true], ["ti-desk", "member", false, true], ["ti-branch", "member", false, false],
  ]);
  // The team that was "missing" on prod: it is in the member, and the block says so.
  assert.deepEqual(c.workspaces[1].team.agents, ["Desk trader", "Risk officer", "Settlement clerk"]);
  assert.equal(c.workspaces[1].code, "its own code");
  assert.equal(c.workspaces[2].code, "a copy of the master's code");
  assert.equal("code" in c.workspaces[0], false, "the master is no member: it has no kind");
  // What each kind means is said once for the block, however many members there are.
  assert.deepEqual(Object.keys(block.code_means), ["a copy of the master's code", "its own code"]);
  assert.match(block.code_means["a copy of the master's code"], /overwritten by the next release/);
  assert.match(block.code_means["its own code"], /sys\.cluster\.callTool/);
  assert.equal(block.code_means["its own code"], CODE_MEANS["its own code"]);
  // A workspace that is not the person's comes by name and kind only.
  assert.equal("team" in c.workspaces[2], false);
  assert.equal(c.kind, KIND_TEXT.mixed);
  assert.equal("other_members" in c, false, "a master sees every member");
  assert.match(block.looking_at_the_others, /ateam_switch_workspace/);
  assert.match(block.looking_at_the_others, /name and kind only/);
  assert.match(block.looking_at_the_others, /workspace_clusters/);
});

test("a member's block names its master and itself, never another member, and says there may be others", () => {
  const block = clusterBlock(fromList(MEMBER_ONLY_LIST), "ti-desk");
  const c = block.clusters[0];
  assert.equal(c.this_workspace, "a member (its own code)");
  assert.deepEqual(c.workspaces.map((w) => [w.tenant, w.part]), [["ti-hq", "master"], ["ti-desk", "member"]]);
  assert.match(c.other_members, /not shown to a member/);
  assert.doesNotMatch(JSON.stringify(block), /ti-branch|Branch 7/);
  assert.equal(c.workspaces[0].yours, undefined);
  assert.equal("team" in c.workspaces[0], false, "the master is not this person's: no team line");
});

test("the kind of a cluster: one code, own code, mixed", () => {
  const cluster = (copies) => [{
    tenant: "m", name: "M", role: "owner", team: null,
    clusters: [{ id: "c", name: "C", role: "master", members: copies.map((copy, i) => ({ tenant: `w${i}`, name: `W${i}`, copy, yours: false })) }],
  }];
  assert.equal(clusterBlock(fromList(cluster([true, true])), "m").clusters[0].kind, KIND_TEXT.one_code);
  assert.deepEqual(Object.keys(clusterBlock(fromList(cluster([true, true])), "m").code_means), ["a copy of the master's code"], "only the kinds this block holds are explained");
  assert.equal("code_means" in clusterBlock(fromList(cluster([])), "m"), false);
  assert.equal(clusterBlock(fromList(cluster([false, false])), "m").clusters[0].kind, KIND_TEXT.own_code);
  assert.equal(clusterBlock(fromList(cluster([true, false])), "m").clusters[0].kind, KIND_TEXT.mixed);
  assert.equal("kind" in clusterBlock(fromList(cluster([])), "m").clusters[0], false, "a master with no member yet has no kind to state");
  assert.match(KIND_TEXT.one_code, /designed and changed in the MASTER/);
  assert.match(KIND_TEXT.own_code, /master's agents PLUS each member's own/);
});

test("a workspace in no cluster has no block; a cluster of other workspaces is not this one's", () => {
  assert.equal(clusterBlock(fromList(OWNER_LIST), "solo"), null);
  assert.equal(clusterBlock(fromList([{ tenant: "solo", name: "Solo", role: "owner" }]), "solo"), null);
  assert.equal(clusterBlock(fromList([]), "solo"), null);
  assert.equal(clusterBlock(fromMap({ workspace: "solo", clusters: [] }), "solo"), null);
});

test("what Core could not read is said, not left out: a team, more members, a master that is gone", () => {
  const list = [{
    tenant: "m", name: "M", role: "owner", team_unreadable: true,
    clusters: [{ id: "c", name: "C", role: "master", more_members: 12, members: [{ tenant: "w", name: "W", copy: true, yours: true }] }],
  }, {
    tenant: "w", name: "W", role: "owner", team: null,
    clusters: [{ id: "c", name: "C", role: "member", copy: true, master: { tenant: "m", name: "M", yours: true } }],
  }, {
    tenant: "orphan", name: "Orphan", role: "owner", team: null,
    clusters: [{ id: "c2", name: "C2", role: "member", copy: false, master: { tenant: "gone-hq", name: "Old HQ", yours: false, gone: true } }],
  }];
  const c = clusterBlock(fromList(list), "m").clusters[0];
  assert.match(c.workspaces[0].team, /could not be read/);
  assert.match(c.workspaces[1].team, /no live solution in this workspace yet/, "Core's null is said in words");
  assert.match(c.more_members, /12 more members/);
  const orphan = clusterBlock(fromList(list), "orphan").clusters[0];
  assert.match(orphan.workspaces[0].gone, /no longer exists/);
});

test("the workspace's own view (a key) is said the same way as the person's list", () => {
  const master = fromMap({
    workspace: "ti-hq", workspace_name: "Token Israel HQ",
    clusters: [{
      id: "cl_ti", name: "Token Israel", role: "master", master: { id: "ti-hq", name: "Token Israel HQ" }, latest: "1.4.0",
      blocks: [{ id: "ti-desk", name: "Token desk", copy: false, state: null, version: null }, { id: "ti-branch", name: "Branch 7", copy: true, state: "behind", version: "1.3.0" }],
    }],
  });
  const c = clusterBlock(master, "ti-hq").clusters[0];
  assert.equal(c.this_workspace, "the master");
  assert.deepEqual(c.workspaces.map((w) => [w.tenant, w.part, !!w.here]), [["ti-hq", "master", true], ["ti-desk", "member", false], ["ti-branch", "member", false]]);
  assert.equal(c.kind, KIND_TEXT.mixed);
  assert.equal(c.workspaces[2].release, "behind (1.3.0)");
  assert.equal("release" in c.workspaces[1], false, "a member with its own code takes no release");

  const member = fromMap({
    workspace: "ti-branch", workspace_name: "Branch 7",
    clusters: [{ id: "cl_ti", name: "Token Israel", role: "member", master: { id: "ti-hq", name: "Token Israel HQ" }, blocks: [{ id: "ti-branch", name: "Branch 7", copy: true, state: "current", version: "1.4.0" }] }],
  });
  const m = clusterBlock(member, "ti-branch").clusters[0];
  assert.equal(m.this_workspace, "a member (a copy of the master's code)");
  assert.equal(m.kind, KIND_TEXT.one_code);
  assert.match(m.other_members, /not shown to a member/);
  assert.equal("team_means" in clusterBlock(member, "ti-branch"), false, "a key's view carries no team line, so nothing is said about them");
  // No workspace is "yours" on a key: every other one comes by name and kind, and the block says to ask.
  assert.match(clusterBlock(member, "ti-branch").looking_at_the_others, /name and kind only/);
  assert.doesNotMatch(clusterBlock(member, "ti-branch").looking_at_the_others, /ateam_switch_workspace/);
});

test("the list drawn as a hierarchy: a line on each of the person's workspaces, and each cluster once", () => {
  const { lines, clusters } = listPicture(OWNER_LIST);
  assert.equal(lines.get("ti-hq"), "Token Israel: master");
  assert.equal(lines.get("ti-desk"), "Token Israel: member, its own code");
  assert.equal(lines.has("solo"), false);
  assert.equal(clusters.length, 1);
  assert.deepEqual(clusters[0].workspaces.map((w) => [w.tenant, w.part, w.code]), [
    ["ti-hq", "master", undefined], ["ti-desk", "member", "its own code"], ["ti-branch", "member", "a copy of the master's code"],
  ]);
  assert.doesNotMatch(JSON.stringify(clusters), /Desk trader/, "the list is the hierarchy; the teams come with the block");
  assert.deepEqual(listPicture([{ tenant: "solo", name: "Solo", role: "owner" }]), { lines: new Map(), clusters: [] });
});

test("unknown is a statement, not a silence", () => {
  assert.match(clusterUnknown("no answer in time").unknown, /could NOT be read \(no answer in time\)/);
  assert.match(clusterUnknown().unknown, /Do not conclude it is in none/);
});

// ── A personal sign-in: the person's own list from Core ─────────────────────

const HEX = "0".repeat(32);

/** A stand-in Core for cp.agent_auth_api. `list`: what listWorkspaces answers (rows, or a whole answer). */
function fakeCore({ list = OWNER_LIST, env = "dev", lastTenant = "ti-hq", gid = "g-cl", listAnswer = null } = {}) {
  const calls = [];
  _setCoreFetch(async (url, init) => {
    assert.equal(init.headers["x-adas-token"], deriveServiceSecret("test-master"));
    const { method, params } = JSON.parse(init.body).params.arguments;
    calls.push({ method, params });
    const mine = list.map((w) => w.tenant);
    let out;
    if (method === "resolve") {
      out = { ok: true, gid, userId: "u1", email: "p@x.com", name: "P", env, exp: Math.floor(Date.now() / 1000) + 900, lastTenant };
      if (params.tenant) out.workspace = { tenant: params.tenant, allowed: mine.includes(params.tenant) };
    } else if (method === "listWorkspaces") {
      out = listAnswer || { ok: true, env, current: lastTenant, workspaces: list };
    } else if (method === "workspaceKey") {
      const w = list.find((x) => x.tenant === params.tenant);
      out = w
        ? { ok: true, tenant: w.tenant, name: w.name, env, api_key: `adas_${env}_${w.tenant}_${HEX}`, key_minted_by: "act_1", person: { email: "p@x.com" } }
        : { ok: false, status: 403, body: { code: "NOT_YOUR_WORKSPACE", error: "not yours" } };
    } else out = { ok: true };
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { structuredContent: out } }), { status: 200, headers: { "Content-Type": "application/json" } });
  });
  return calls;
}

let n = 0;
async function grantSession(opts = {}) {
  const gid = `g-cl-${++n}`;
  const calls = fakeCore({ ...opts, gid });
  const s = `cluster-grant-${n}`;
  await seedGrantSession({ auth: { token: `atg_cl_${n}`, extra: { grant: gid, env: opts.env || "dev", lastTenant: opts.lastTenant === undefined ? "ti-hq" : opts.lastTenant } } }, s);
  return { s, calls };
}
const call = async (name, args, s) => JSON.parse((await handleToolCall(name, args, s)).content[0].text);

test("personal sign-in: the list of workspaces shows the hierarchy", async () => {
  const { s } = await grantSession();
  const out = await call("ateam_switch_workspace", {}, s);
  assert.equal(out.ok, true);
  const row = (t) => out.workspaces.find((w) => w.tenant === t);
  assert.equal(row("ti-hq").cluster, "Token Israel: master");
  assert.equal(row("ti-hq").current, true);
  assert.equal(row("ti-desk").cluster, "Token Israel: member, its own code");
  assert.equal("cluster" in row("solo"), false);
  // The rows stay the flat list they were: nothing of Core's raw fields leaks into them.
  assert.deepEqual(Object.keys(row("solo")).sort(), ["current", "environment", "name", "role", "tenant"]);
  assert.equal(out.clusters.length, 1);
  assert.equal(out.clusters[0].cluster, "Token Israel");
  assert.equal(out.clusters[0].environment, "dev");
  assert.deepEqual(out.clusters[0].workspaces.map((w) => w.tenant), ["ti-hq", "ti-desk", "ti-branch"]);
  assert.match(out.clusters_note, /ONE solution/);
  clearSession(s);
});

test("personal sign-in: a list with no cluster in it is the plain list it was", async () => {
  const { s } = await grantSession({ list: [{ tenant: "solo", name: "Solo", role: "owner" }, { tenant: "duo", name: "Duo", role: "admin" }], lastTenant: "solo" });
  const out = await call("ateam_switch_workspace", {}, s);
  assert.equal("clusters" in out, false);
  assert.equal("clusters_note" in out, false);
  assert.equal("clusters_unknown" in out, false);
  assert.equal(out.workspaces.some((w) => "cluster" in w), false);
  clearSession(s);
});

test("personal sign-in: in the master, the first briefing and the solution list carry the whole cluster", async () => {
  const { s } = await grantSession();
  assert.equal(getCredentials(s).tenant, "ti-hq");
  const boot = await call("ateam_bootstrap", {}, s);
  assert.deepEqual(Object.keys(boot).slice(0, 3), ["workspace", "session", "cluster"], "the cluster comes right after where the session is");
  assert.equal(boot.cluster.read_first, CLUSTER_READ_FIRST);
  const c = boot.cluster.clusters[0];
  assert.equal(c.this_workspace, "the master");
  // The prod case: HQ has one agent, and the block shows where the rest of the team is.
  assert.deepEqual(c.workspaces[0].team.agents, ["HQ assistant"]);
  assert.deepEqual(c.workspaces[1].team.agents, ["Desk trader", "Risk officer", "Settlement clerk"]);
  assert.match(boot.what_is_a_team.core_components.cluster, /ONE solution/);
  clearSession(s);
});

test("personal sign-in: switching into a member answers with its cluster; a workspace in none answers as before", async () => {
  const { s, calls } = await grantSession();
  const into = await call("ateam_switch_workspace", { tenant: "ti-desk" }, s);
  assert.equal(into.ok, true, JSON.stringify(into));
  assert.equal(getCredentials(s).tenant, "ti-desk");
  assert.equal(into.cluster.clusters[0].this_workspace, "a member (its own code)");
  // This person also owns the master, so from the member they still get the WHOLE cluster: the picture is the person's.
  assert.deepEqual(into.cluster.clusters[0].workspaces.map((w) => [w.tenant, !!w.here]), [["ti-hq", false], ["ti-desk", true], ["ti-branch", false]]);
  assert.equal("other_members" in into.cluster.clusters[0], false);
  assert.equal(calls.filter((c) => c.method === "listWorkspaces").length, 1, "the switch reads the list once, and the block comes from it");
  assert.doesNotMatch(JSON.stringify(into), /adas_dev_/, "a workspace key reached the answer");

  const again = await call("ateam_switch_workspace", { tenant: "ti-desk" }, s);
  assert.match(again.message, /Already on workspace/);
  assert.equal(again.cluster.clusters[0].this_workspace, "a member (its own code)");

  const out = await call("ateam_switch_workspace", { tenant: "solo" }, s);
  assert.equal(out.ok, true);
  assert.equal("cluster" in out, false);
  const boot = await call("ateam_bootstrap", {}, s);
  assert.equal("cluster" in boot, false, "a workspace in no cluster gets nothing added");
  clearSession(s);
});

test("personal sign-in: a person who holds only a member gets its master and itself, never the other members", async () => {
  const { s } = await grantSession({ list: MEMBER_ONLY_LIST, lastTenant: "ti-desk" });
  const boot = await call("ateam_bootstrap", {}, s);
  const c = boot.cluster.clusters[0];
  assert.deepEqual(c.workspaces.map((w) => [w.tenant, w.part, !!w.yours]), [["ti-hq", "master", false], ["ti-desk", "member", true]]);
  assert.match(c.other_members, /not shown to a member/);
  assert.doesNotMatch(JSON.stringify(boot.cluster), /ti-branch|Branch 7/);
  const list = await call("ateam_switch_workspace", {}, s);
  assert.equal(list.workspaces[0].cluster, "Token Israel: member, its own code");
  assert.deepEqual(list.clusters[0].workspaces.map((w) => w.tenant), ["ti-hq", "ti-desk"]);
  assert.match(list.clusters[0].other_members, /not shown to a member/);
  clearSession(s);
});

test("personal sign-in: clusters Core could not read are 'unknown' in the list and in the block, and the answers still come", async () => {
  const plain = OWNER_LIST.map(({ clusters: _c, team: _t, ...w }) => w);
  const { s } = await grantSession({ listAnswer: { ok: true, env: "dev", current: "ti-hq", workspaces: plain, clusters_unreadable: true } });
  const list = await call("ateam_switch_workspace", {}, s);
  assert.equal(list.ok, true);
  assert.match(list.clusters_unknown, /could NOT be read/);
  const boot = await call("ateam_bootstrap", {}, s);
  assert.match(boot.cluster.unknown, /could NOT be read/);
  assert.ok(boot.session, "the briefing itself is intact");
  clearSession(s);
});

test("personal sign-in: Core refusing the list is 'unknown' with its reason, never a failed briefing", async () => {
  const { s } = await grantSession();
  fakeCore({ listAnswer: { ok: false, status: 503, body: { code: "unavailable", error: "Core is restarting" } } });
  const boot = await call("ateam_bootstrap", {}, s);
  assert.match(boot.cluster.unknown, /could NOT be read/);
  assert.ok(boot.platform_positioning);
  clearSession(s);
});

// ── A workspace key: the workspace's own view from the Builder engine ───────

const KEY = `adas_ti-hq_${HEX}`;
let api, origin;
let clusterAnswer;
const seen = [];

before(async () => {
  api = createHttpServer((req, res) => {
    const path = req.url.split("?")[0];
    seen.push({ method: req.method, path, key: req.headers["x-api-key"], actor: req.headers["x-adas-actor-id"] || null });
    const json = (o, status = 200) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
    if (path === "/deploy/cluster") return clusterAnswer.status ? json(clusterAnswer.body, clusterAnswer.status) : json(clusterAnswer);
    if (path === "/deploy/solutions") return json({ ok: true, solutions: [{ id: "token-hq", name: "Token HQ" }] });
    if (path.endsWith("/github/status")) return json({ exists: false });
    return json({ ok: true });
  });
  await new Promise((r) => api.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${api.address().port}`;
});
after(() => api.close());

const MAP = {
  ok: true, workspace: "ti-hq", workspace_name: "Token Israel HQ",
  clusters: [{ id: "cl_ti", name: "Token Israel", role: "master", master: { id: "ti-hq", name: "Token Israel HQ" }, latest: null, blocks: [{ id: "ti-desk", name: "Token desk", copy: false, state: null, version: null }] }],
};
const keySession = (s) => { seen.length = 0; setSessionCredentials(s, { tenant: "ti-hq", apiKey: KEY, apiUrl: origin, explicit: true }); };

test("a workspace key: the first briefing and the solution list carry the workspace's own view of its cluster", async () => {
  clusterAnswer = MAP;
  keySession("cl-key-1");
  const boot = await call("ateam_bootstrap", {}, "cl-key-1");
  assert.equal(boot.cluster.clusters[0].this_workspace, "the master");
  assert.deepEqual(boot.cluster.clusters[0].workspaces.map((w) => w.tenant), ["ti-hq", "ti-desk"]);
  assert.equal(boot.cluster.clusters[0].kind, KIND_TEXT.own_code);
  const list = await call("ateam_list_solutions", {}, "cl-key-1");
  assert.equal(list.solutions.length, 1);
  assert.equal(list.cluster.clusters[0].cluster, "Token Israel");
  assert.match(list.note, /exactly ONE solution/, "the one-solution note stays beside it");
  const reads = seen.filter((r) => r.path === "/deploy/cluster");
  assert.equal(reads.length, 2, "one read for the briefing (its own solution list adds none) and one for the solution list");
  assert.ok(reads.every((r) => r.method === "GET" && r.key === KEY));
  clearSession("cl-key-1");
});

test("a workspace key: in no cluster, nothing is added", async () => {
  clusterAnswer = { ok: true, workspace: "ti-hq", workspace_name: "Token Israel HQ", clusters: [] };
  keySession("cl-key-2");
  assert.equal("cluster" in await call("ateam_bootstrap", {}, "cl-key-2"), false);
  assert.equal("cluster" in await call("ateam_list_solutions", {}, "cl-key-2"), false);
  clearSession("cl-key-2");
});

test("a workspace key: a read that failed is 'unknown' with why, asked once, and the answer still comes", async () => {
  keySession("cl-key-3");
  const cases = [
    [{ status: 403, body: { ok: false, code: "KEY_HAS_NO_PERSON", error: "This key belongs to no person" } }, /belongs to no person/],
    [{ status: 404, body: { error: "not found" } }, /does not answer that yet/],
    [{ status: 502, body: { ok: false, code: "CORE_NO_RESULT", error: "Core gave no clear answer" } }, /Core gave no clear answer/],
    [{ ok: true, workspace: "ti-hq" }, /could NOT be read/],
    [{ ok: false, code: "NOT_READ" }, /could NOT be read/],
  ];
  for (const [answer, why] of cases) {
    clusterAnswer = answer;
    seen.length = 0;
    const list = await call("ateam_list_solutions", {}, "cl-key-3");
    assert.match(list.cluster.unknown, why, JSON.stringify(answer));
    assert.match(list.cluster.unknown, /Do not conclude it is in none/);
    assert.equal(list.solutions.length, 1, "the solution list is intact");
    assert.equal(seen.filter((r) => r.path === "/deploy/cluster").length, 1, "a side read is tried once, never re-sent");
  }
  clearSession("cl-key-3");
});

test("no workspace, no question: a session that is not signed in and a master key ask nothing", async () => {
  clusterAnswer = MAP;
  seen.length = 0;
  const boot = await call("ateam_bootstrap", {}, "cl-nobody");
  assert.equal("cluster" in boot, false);
  setSessionCredentials("cl-master", { tenant: "ti-hq", apiKey: null, apiUrl: origin, explicit: true, masterKey: "m" });
  assert.equal("cluster" in await call("ateam_bootstrap", {}, "cl-master"), false);
  assert.equal(seen.filter((r) => r.path === "/deploy/cluster").length, 0);
  clearSession("cl-master");
});

test("the tools say it: the list shows clusters, and the solution list points at the block", () => {
  const d = (name) => tools.find((t) => t.name === name).description;
  assert.match(d("ateam_switch_workspace"), /CLUSTER/);
  assert.match(d("ateam_list_solutions"), /`cluster` block/);
});
