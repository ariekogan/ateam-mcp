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
//     "no block" is said only on proof: Core's own `clusters_read`, never a Core that did not send the picture at all;
//   - every arrival carries it: the briefing, the solution list, a sign-in with a key, a switch ("already on it" and into
//     DEV too);
//   - both sign-ins say it the same way: the person's own list (personal sign-in) and the workspace's own picture (a key).
//
// Run: node --test test/cluster-picture.test.mjs
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createServer as createHttpServer } from "node:http";
import { fromList, clusterBlock, listPicture, clusterUnknown, KIND_TEXT, CODE_MEANS, CLUSTER_READ_FIRST } from "../src/clusterPicture.js";
import { _setCoreFetch, deriveServiceSecret } from "../src/grantAuth.js";
import { seedGrantSession } from "../src/grantSession.js";
import { setSessionCredentials, clearSession, getCredentials, bindSessionPlatform } from "../src/api.js";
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
  assert.equal(clusterBlock(fromList([{ tenant: "solo", name: "Solo", clusters: [] }]), "solo"), null);
  // A tag that is not in Core's shape places nothing (the caller then says "unknown"): never a guessed master or kind.
  for (const odd of [{ name: "C", role: "master", members: [] }, { id: "c", name: "C", role: "master" }, { id: "c", name: "C", role: "member", copy: true }, { id: "c", name: "C", role: "member", master: { id: "hq" } }, { id: "c", name: "C", role: "owner", members: [] }]) {
    assert.equal(clusterBlock(fromList([{ tenant: "w", name: "W", clusters: [odd] }]), "w"), null, JSON.stringify(odd));
  }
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
  const long = clusterBlock(fromList([list[0], { ...list[1], team: undefined, team_skipped: true }].map(({ team, ...w }) => (team === undefined ? w : { ...w, team }))), "m").clusters[0];
  assert.match(long.workspaces[1].team, /not read for this list.*not the same as no team/, "a team line Core left out of a long list is said, not shown as no team");
  assert.match(c.workspaces[1].team, /no live solution in this workspace yet/, "Core's null is said in words");
  assert.match(c.more_members, /12 more members/);
  const orphan = clusterBlock(fromList(list), "orphan").clusters[0];
  assert.match(orphan.workspaces[0].gone, /no longer exists/);
});

// The workspace's own picture, as the Builder engine's GET /deploy/cluster gives it: `clusters` in the shape one row of a
// person's list has.
const HQ_PICTURE = {
  ok: true, workspace: "ti-hq", workspace_name: "Token Israel HQ",
  clusters: [{ id: "cl_ti", name: "Token Israel", role: "master", members: [{ tenant: "ti-desk", name: "Token desk", copy: false }, { tenant: "ti-branch", name: "Branch 7", copy: true }] }],
};
const BRANCH_PICTURE = {
  ok: true, workspace: "ti-branch", workspace_name: "Branch 7",
  clusters: [{ id: "cl_ti", name: "Token Israel", role: "member", copy: true, master: { tenant: "ti-hq", name: "Token Israel HQ" } }],
};
const rowOf = (p) => [{ tenant: p.workspace, name: p.workspace_name, clusters: p.clusters }];

test("the workspace's own picture (a key) is said the same way as the person's list", () => {
  const c = clusterBlock(fromList(rowOf(HQ_PICTURE)), "ti-hq").clusters[0];
  assert.equal(c.this_workspace, "the master");
  assert.deepEqual(c.workspaces.map((w) => [w.tenant, w.name, w.part, !!w.here]), [
    ["ti-hq", "Token Israel HQ", "master", true], ["ti-desk", "Token desk", "member", false], ["ti-branch", "Branch 7", "member", false],
  ]);
  assert.equal(c.kind, KIND_TEXT.mixed);

  const block = clusterBlock(fromList(rowOf(BRANCH_PICTURE)), "ti-branch");
  const m = block.clusters[0];
  assert.equal(m.this_workspace, "a member (a copy of the master's code)");
  assert.equal(m.kind, KIND_TEXT.one_code);
  assert.match(m.other_members, /not shown to a member/);
  assert.equal("team_means" in block, false, "a key's picture carries no team line, so nothing is said about them");
  // No other workspace is "yours" on a key: each comes by name and kind, and the block says to ask.
  assert.match(block.looking_at_the_others, /name and kind only/);
  assert.doesNotMatch(block.looking_at_the_others, /ateam_switch_workspace/);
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
      out = listAnswer || { ok: true, env, current: lastTenant, workspaces: list, clusters_read: true };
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
  const { s } = await grantSession({ listAnswer: { ok: true, env: "dev", current: "ti-hq", workspaces: plain, clusters_read: false } });
  const list = await call("ateam_switch_workspace", {}, s);
  assert.equal(list.ok, true);
  assert.match(list.clusters_unknown, /could NOT be read/);
  const boot = await call("ateam_bootstrap", {}, s);
  assert.match(boot.cluster.unknown, /could NOT be read/);
  assert.doesNotMatch(boot.cluster.unknown, /does not answer that yet/, "Core answers it; it could not read it just now");
  assert.ok(boot.session, "the briefing itself is intact");
  clearSession(s);
});

// Regression (self-check 2026-12-20): a Core without this change sends the plain list. The connector read "no cluster on
// any row" as "in no cluster" and said nothing, while its own briefing promises a `cluster` block for a cluster workspace:
// the builder then judged a cluster's master as "a single generalist", as before, now with a false assurance.
test("personal sign-in: a Core that never sends the picture is 'unknown' everywhere, never 'in no cluster'", async () => {
  const plain = OWNER_LIST.map(({ clusters: _c, team: _t, ...w }) => w);
  const { s } = await grantSession({ listAnswer: { ok: true, env: "dev", current: "ti-hq", workspaces: plain } });
  const list = await call("ateam_switch_workspace", {}, s);
  assert.equal(list.ok, true);
  assert.match(list.clusters_unknown, /could NOT be read/);
  const boot = await call("ateam_bootstrap", {}, s);
  assert.match(boot.cluster.unknown, /could NOT be read \(this server does not answer that yet\)/);
  const same = await call("ateam_switch_workspace", { tenant: "ti-hq" }, s);
  assert.match(same.message, /Already on/);
  assert.match(same.cluster.unknown, /does not answer that yet/);
  const moved = await call("ateam_switch_workspace", { tenant: "ti-desk" }, s);
  assert.equal(moved.ok, true);
  assert.match(moved.cluster.unknown, /does not answer that yet/);
  clearSession(s);
});

test("personal sign-in: a row that names a cluster without placing its workspace in it is 'unknown', never 'in no cluster'", async () => {
  const odd = [{ tenant: "ti-hq", name: "Token Israel HQ", role: "owner", team: HQ_TEAM, clusters: [{ id: "cl_ti", name: "Token Israel", role: "master" }] }];
  const { s } = await grantSession({ list: odd });
  const boot = await call("ateam_bootstrap", {}, s);
  assert.match(boot.cluster.unknown, /did not place this workspace/);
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

// ── A workspace key: the workspace's own picture from the Builder engine ────

const KEY = `adas_ti-hq_${HEX}`;
const DESK_KEY = `adas_ti-desk_${HEX}`;
let api, origin;
let clusterAnswer;
const seen = [];

before(async () => {
  api = createHttpServer((req, res) => {
    const path = req.url.split("?")[0];
    const key = req.headers["x-api-key"];
    seen.push({ method: req.method, path, key, actor: req.headers["x-adas-actor-id"] || null });
    const json = (o, status = 200) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
    if (path === "/deploy/cluster") {
      const a = typeof clusterAnswer === "function" ? clusterAnswer(key) : clusterAnswer;
      return a.status ? json(a.body, a.status) : json(a);
    }
    if (path === "/deploy/solutions") return json({ ok: true, solutions: [{ id: "token-hq", name: "Token HQ" }] });
    if (path.endsWith("/github/status")) return json({ exists: false });
    // Switching workspace on a key (the Builder engine's /auth/workspaces, Core's listKeyWorkspaces).
    if (path === "/auth/workspaces/switch") {
      let body = "";
      req.on("data", (c) => { body += c; });
      req.on("end", () => {
        const { tenant } = JSON.parse(body || "{}");
        if (key === KEY && tenant === "ti-hq") return json({ ok: true, tenant, same: true });
        return json({ ok: true, tenant, name: "Token desk", api_key: DESK_KEY });
      });
      return undefined;
    }
    return json({ ok: true });
  });
  await new Promise((r) => api.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${api.address().port}`;
});
after(() => api.close());

const DESK_PICTURE = {
  ok: true, workspace: "ti-desk", workspace_name: "Token desk",
  clusters: [{ id: "cl_ti", name: "Token Israel", role: "member", copy: false, master: { tenant: "ti-hq", name: "Token Israel HQ" } }],
};
const NO_CLUSTER = { ok: true, workspace: "ti-hq", workspace_name: "Token Israel HQ", clusters: [] };
const keySession = (s) => { seen.length = 0; setSessionCredentials(s, { tenant: "ti-hq", apiKey: KEY, apiUrl: origin, explicit: true }); };
const clusterReads = () => seen.filter((r) => r.path === "/deploy/cluster");

test("a workspace key: the first briefing and the solution list carry the workspace's own picture of its cluster", async () => {
  clusterAnswer = HQ_PICTURE;
  keySession("cl-key-1");
  const boot = await call("ateam_bootstrap", {}, "cl-key-1");
  assert.equal(boot.cluster.clusters[0].this_workspace, "the master");
  assert.deepEqual(boot.cluster.clusters[0].workspaces.map((w) => w.tenant), ["ti-hq", "ti-desk", "ti-branch"]);
  assert.equal(boot.cluster.clusters[0].kind, KIND_TEXT.mixed);
  const list = await call("ateam_list_solutions", {}, "cl-key-1");
  assert.equal(list.solutions.length, 1);
  assert.equal(list.cluster.clusters[0].cluster, "Token Israel");
  assert.match(list.note, /exactly ONE solution/, "the one-solution note stays beside it");
  assert.equal(clusterReads().length, 2, "one read for the briefing (its own solution list adds none) and one for the solution list");
  assert.ok(clusterReads().every((r) => r.method === "GET" && r.key === KEY));
  clearSession("cl-key-1");
});

test("a workspace key: in no cluster, nothing is added", async () => {
  clusterAnswer = NO_CLUSTER;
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
    // Regression (self-check 2026-12-20): an answer that names a cluster but does not place this workspace in it composed
    // to no block, and no block reads as "in no cluster".
    [{ ok: true, workspace: "ti-hq", clusters: [{ name: "Token Israel", role: "master" }] }, /did not place this workspace/],
    [{ ok: true, workspace: "ti-hq", clusters: [{ id: "cl_ti", name: "Token Israel", role: "member", blocks: [], error: "release state unreadable" }] }, /did not place this workspace/],
  ];
  for (const [answer, why] of cases) {
    clusterAnswer = answer;
    seen.length = 0;
    const list = await call("ateam_list_solutions", {}, "cl-key-3");
    assert.match(list.cluster.unknown, why, JSON.stringify(answer));
    assert.match(list.cluster.unknown, /Do not conclude it is in none/);
    assert.equal(list.solutions.length, 1, "the solution list is intact");
    assert.equal(clusterReads().length, 1, "a side read is tried once, never re-sent");
  }
  clearSession("cl-key-3");
});

// Regression (self-check 2026-12-20): these three arrivals carried no block, so a builder that signed in or switched with a
// key was told nothing about the cluster of the workspace it had just entered.
test("a workspace key: signing in with a key is an arrival, and carries the block", async () => {
  clusterAnswer = HQ_PICTURE;
  seen.length = 0;
  const out = await call("ateam_auth", { api_key: KEY, url: origin }, "cl-key-auth");
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.equal(out.cluster.clusters[0].this_workspace, "the master");
  assert.equal(clusterReads().length, 1);
  clusterAnswer = NO_CLUSTER;
  const plain = await call("ateam_auth", { api_key: KEY, url: origin }, "cl-key-auth");
  assert.equal(plain.ok, true);
  assert.equal("cluster" in plain, false, "in no cluster, the sign-in answers as before");
  clearSession("cl-key-auth");
});

test("a workspace key: a switch carries the new workspace's block, read once; 'already on it' carries it too", async () => {
  clusterAnswer = (key) => (key === DESK_KEY ? DESK_PICTURE : HQ_PICTURE);
  keySession("cl-key-sw");
  const same = await call("ateam_switch_workspace", { tenant: "ti-hq" }, "cl-key-sw");
  assert.match(same.message, /Already on/);
  assert.equal(same.cluster.clusters[0].this_workspace, "the master");
  seen.length = 0;
  const moved = await call("ateam_switch_workspace", { tenant: "ti-desk" }, "cl-key-sw");
  assert.equal(moved.ok, true, JSON.stringify(moved));
  assert.equal(moved.tenant, "ti-desk");
  assert.equal(moved.cluster.clusters[0].this_workspace, "a member (its own code)");
  assert.deepEqual(moved.cluster.clusters[0].workspaces.map((w) => [w.tenant, !!w.here]), [["ti-hq", false], ["ti-desk", true]]);
  assert.deepEqual(clusterReads().map((r) => r.key), [DESK_KEY], "one read, with the new workspace's key");
  clearSession("cl-key-sw");
});

test("the platform's own session signs in before every call: its sign-in reads nothing, its briefing carries the block", async () => {
  clusterAnswer = HQ_PICTURE;
  bindSessionPlatform("cl-plat");
  seen.length = 0;
  const signedIn = await call("ateam_auth", { api_key: KEY, url: origin }, "cl-plat");
  assert.equal(signedIn.ok, true, JSON.stringify(signedIn));
  assert.equal("cluster" in signedIn, false);
  assert.equal(clusterReads().length, 0);
  assert.equal((await call("ateam_bootstrap", {}, "cl-plat")).cluster.clusters[0].this_workspace, "the master");
  clearSession("cl-plat");
});

test("no workspace, no question; a master key is told the cluster is unknown, and nothing is read for it", async () => {
  clusterAnswer = HQ_PICTURE;
  seen.length = 0;
  const boot = await call("ateam_bootstrap", {}, "cl-nobody");
  assert.equal("cluster" in boot, false);
  setSessionCredentials("cl-master", { tenant: "ti-hq", apiKey: null, apiUrl: origin, explicit: true, masterKey: "m" });
  const master = await call("ateam_bootstrap", {}, "cl-master");
  assert.match(master.cluster.unknown, /could NOT be read \(a master key is no person's sign-in/);
  assert.equal(clusterReads().length, 0);
  clearSession("cl-master");
});

test("the tools say it: the list shows clusters, and the solution list points at the block", () => {
  const d = (name) => tools.find((t) => t.name === name).description;
  assert.match(d("ateam_switch_workspace"), /CLUSTER/);
  assert.match(d("ateam_list_solutions"), /`cluster` block/);
});
