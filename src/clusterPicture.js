/**
 * THE CLUSTER PICTURE — what a builder is told about the cluster a workspace is in (Arie, 2026-12-20).
 *
 * WHY. A builder works in one workspace at a time. A workspace may be one part of a CLUSTER: a master workspace and its
 * members, which together are one solution. Told nothing about that, a builder judged one workspace as if it were the whole
 * solution: on prod, in a cluster's master with one agent, it said "a single generalist, not yet a team" and offered to split
 * it, while the rest of the team ran in the cluster's other workspace. Arie's rule:
 *   1. a builder sees every workspace it can reach WITH the cluster picture: the flat list plus the hierarchy;
 *   2. in a workspace of a cluster it always gets the whole cluster, as what it must treat as the full solution;
 *   3. it can tell which kind each member is: a COPY of the master's code (one code, the master's releases), or a workspace
 *      with ITS OWN code that changes on its own and works with the others through calls and what is shared.
 *
 * WHERE THE FACTS COME FROM. Core decides who sees whom (its storage/workspaceClusters.js viewFor), which member is a copy
 * (the cluster record's own mark) and the shape (its utils/personWorkspaces.js clusterTag). This file decides nothing: it
 * turns Core's rows into one view and writes the words.
 *   - A PERSONAL SIGN-IN has the person's own list (Core cp.agent_auth_api listWorkspaces: each workspace with its `clusters`
 *     as that workspace may see them and, in a cluster, a `team` line).
 *   - A session with NO person-level list (a workspace key, the app's own builder) has the workspace's own picture (the
 *     Builder engine's GET /deploy/cluster, Core's getClusterMap `picture`): the same `clusters`, for that one workspace.
 * Both are rows of ONE shape, read by ONE reader (fromList; a key's picture is a list of one row) and written by ONE composer
 * (clusterBlock), so the two doors cannot say different things.
 *
 * THE WALL STAYS WHERE CORE PUT IT. A member's view names its master and never the other members; a workspace the person does
 * not own or administer comes by name and kind only. Nothing here asks for more.
 *
 * SIZE. The picture rides on other answers, and the first briefing alone is about 46,000 of the 50,000 characters an answer
 * may have (tools.js MAX_RESPONSE_CHARS; over it an answer used to be cut in the middle of a word, and was no JSON any more).
 * So the picture has a size of its own (BLOCK_MAX_CHARS, LIST_CLUSTERS_MAX_CHARS), counted as JSON without indentation,
 * which is how an answer that does not fit with its indentation is sent (tools.js formatResult). What does not fit goes in
 * a fixed order (plans): a member with no team to show becomes a few words, then team lines go, the least important
 * first, then members are counted instead of named. The master and the workspace the session is in are always named, and
 * whatever was left out is said in words, never dropped. test/cluster-picture.test.mjs holds the most Core can send
 * against the real briefing.
 *
 * Pure: no call, no state. tools.js fetches and attaches.
 */

/** The most the `cluster` block takes of an answer, and the list's `clusters` drawing (characters of JSON, no indentation). */
export const BLOCK_MAX_CHARS = 6_000;
export const LIST_CLUSTERS_MAX_CHARS = 12_000;
// A workspace's or a cluster's name as the picture writes it. Core bounds ids (30 characters) and a cluster's name, but
// not a workspace's name, and the smallest block must fit whatever the names are.
const NAME_MAX = 60;
const size = (v) => JSON.stringify(v).length;

/** The advisor's capability that says how a cluster works and what a solution can do across one. */
export const CLUSTER_CAPABILITY = "workspace_clusters";

export const CLUSTER_READ_FIRST =
  "THIS WORKSPACE IS PART OF A CLUSTER. A cluster is several workspaces that form ONE solution: a master workspace and its " +
  "members. Treat the whole cluster as the solution, not this workspace alone. Before you judge this workspace's team (for " +
  "example \"one generalist, not a team yet\" or \"a role is missing\") or design a change, read what the cluster's other " +
  "workspaces already do, then decide which workspace the change belongs in. Tell the user which cluster this is and which " +
  "of its workspaces they are in.";

// A member's kind, as each workspace line says it, and what each kind means for a builder (said once per block: a cluster
// may hold hundreds of members).
const CODE_COPY = "a copy of the master's code";
const CODE_OWN = "its own code";
export const CODE_MEANS = Object.freeze({
  [CODE_COPY]:
    "It follows the master's releases. Change the code in the master and send a release; a change made directly in a copy " +
    "is overwritten by the next release. What must differ in such a workspace belongs in its data, not in its code.",
  [CODE_OWN]:
    "It changes on its own, and a release of the master does not touch it. It works with the master through calls between " +
    "them (sys.cluster.callTool, sys.cluster.askSkill) and what the master shares (solution.cluster.shared_tools, " +
    "shared_skills, shared_folders).",
});

export const KIND_TEXT = Object.freeze({
  one_code:
    "ONE CODE: every member shown is a copy of the master's code. The team is designed and changed in the MASTER, and a " +
    "release brings the members to it. Do not design a separate team per member.",
  own_code:
    "OWN CODE: every member shown has its own code. The cluster's team is the master's agents PLUS each member's own " +
    "agents, each workspace doing its own part. A new role goes into the workspace whose part it is.",
  mixed:
    "MIXED: some members are copies of the master's code and some have their own. Each workspace line says which.",
});

const TEAM_LINES = "A workspace's `team` is the agents LIVE in it now. For more than their names, open that workspace.";
const HOW = `How a cluster works and what a solution can do across one: ateam_design_advisor (capability ${CLUSTER_CAPABILITY}).`;
const LOOK_YOURS = "A workspace marked yours can be opened with ateam_switch_workspace (ask the user first; it moves every chat of this connection).";
const NOT_YOURS = "A workspace not marked yours comes by name and kind only: ask the user what it does before you assume.";
const MEMBER_SEES =
  "A member sees its master and itself. The cluster's other members, if any, are not shown to a member: do not assume there are none.";

const str = (v) => (typeof v === "string" && v ? v : null);
const clip = (v) => { const t = str(v); return t && t.length > NAME_MAX ? `${t.slice(0, NAME_MAX - 1)}…` : t; };

/**
 * The clusters of a person's list, merged per cluster (pure). Each workspace of the list brings its own view; a cluster the
 * person holds the master of is complete, one they hold only members of shows those members and its master.
 * @param {object[]} workspaces Core's listWorkspaces `workspaces`
 * @returns {Array<{ id, name, master: object, members: object[], complete: boolean, more_members?: number }>}
 */
export function fromList(workspaces) {
  const list = Array.isArray(workspaces) ? workspaces : [];
  const mine = new Map(list.map((w) => [w.tenant, w]));
  const person = (tenant, name) => {
    const w = mine.get(tenant);
    return {
      tenant, name: clip(w?.name) || clip(name) || tenant, yours: !!w,
      ...(w && "team" in w ? { team: w.team ?? null } : {}),
      ...(w?.team_unreadable ? { team_unreadable: true } : {}),
      ...(w?.team_skipped ? { team_skipped: true } : {}),
    };
  };
  const byId = new Map();
  const slot = (c) => {
    if (!byId.has(c.id)) byId.set(c.id, { id: c.id, name: clip(c.name) || c.id, master: null, members: new Map(), complete: false });
    return byId.get(c.id);
  };
  for (const w of list) {
    for (const c of Array.isArray(w.clusters) ? w.clusters : []) {
      // Only a tag in Core's own shape places a workspace: a master with its members, a member with its master. Anything
      // else places nothing, and the caller then says "unknown" (never a guessed master or kind).
      if (!c || !c.id) continue;
      if (c.role === "master" ? !Array.isArray(c.members) : !(c.role === "member" && str(c.master?.tenant))) continue;
      const s = slot(c);
      if (c.role === "master") {
        s.master = person(w.tenant, w.name);
        s.complete = true;
        if (Number.isInteger(c.more_members) && c.more_members > 0) s.more_members = c.more_members;
        for (const m of c.members) s.members.set(m.tenant, { ...person(m.tenant, m.name), copy: m.copy === true });
      } else {
        if (!s.master) s.master = { ...person(c.master.tenant, c.master.name), ...(c.master.gone ? { gone: true } : {}) };
        if (!s.members.has(w.tenant)) s.members.set(w.tenant, { ...person(w.tenant, w.name), copy: c.copy === true });
      }
    }
  }
  return [...byId.values()].map((s) => ({ ...s, members: [...s.members.values()] }));
}

function kindOf(members) {
  if (!members.length) return null;
  const copies = members.filter((m) => m.copy).length;
  return copies === members.length ? "one_code" : copies === 0 ? "own_code" : "mixed";
}

// `team` is what is LIVE in that workspace (Core reads its live solution): a build still waiting to go live is not in it.
const NO_LIVE_TEAM = "no live solution in this workspace yet (a build that waits to go live is not shown here)";
const TEAM_UNREADABLE = "could not be read just now (not the same as no team)";
const TEAM_SKIPPED = "not read for this list, which is long (not the same as no team): open that workspace to see it";
/** Core said something about this workspace's team: its line, or that it has none live, or that it did not read it. */
const saysTeam = (w) => "team" in w || !!w.team_unreadable || !!w.team_skipped;
const teamOf = (w) => (w.team_skipped ? TEAM_SKIPPED : w.team_unreadable ? TEAM_UNREADABLE : w.team || NO_LIVE_TEAM);

/** A cluster's workspaces as the picture writes them, master first: who each is, its part and, for a member, its kind. */
function workspacesOf(view, here) {
  const master = view.master || { tenant: null, name: "unknown" };
  return [
    { ...master, part: "master", here: master.tenant === here },
    ...view.members.map((m) => ({ ...m, part: "member", here: m.tenant === here, code: m.copy ? CODE_COPY : CODE_OWN })),
  ];
}

const written = (w, team) => ({
  tenant: w.tenant, name: w.name, part: w.part,
  ...(w.here ? { here: true } : {}),
  ...(w.gone ? { gone: "this workspace no longer exists; the cluster has no master now" } : {}),
  ...(w.code ? { code: w.code } : {}),
  ...(w.yours ? { yours: true } : {}),
  ...(team ? { team: teamOf(w) } : {}),
});
/** Members in short, by kind: all an object would say of each when there is no team line to show. */
const inShort = (members) => Object.fromEntries(
  [CODE_COPY, CODE_OWN].filter((k) => members.some((w) => w.code === k))
    .map((k) => [k, members.filter((w) => w.code === k).map((w) => `${w.name} (${w.tenant})${w.yours ? ", yours" : ""}`)]),
);

function notNamed(rest) {
  const copies = rest.filter((w) => w.code === CODE_COPY).length;
  const own = rest.length - copies;
  const kinds = [
    copies ? `${copies} ${copies === 1 ? "copy" : "copies"} of the master's code` : null,
    own ? `${own} with ${own === 1 ? "its" : "their"} own code` : null,
  ].filter(Boolean).join(", ");
  return `${rest.length} more ${rest.length === 1 ? "member is" : "members are"} not named here, for size: ${kinds}.`;
}

/**
 * One cluster as the block and the list draw it, under a plan (what there is room for):
 *   plan.fold    a member with no team line to show is a few words (`members_in_short`, by kind), not an object;
 *   plan.named   how many members are named; the rest are counted by kind (`not_named`);
 *   room.teams   how many team lines may still be shown (one count for the whole block; the list shows none).
 * The master and the workspace the session is in are always named, as objects. Room goes to them first, then to the
 * person's own workspaces, then to the others, each in Core's order.
 */
function draw(view, here, plan, room) {
  const all = workspacesOf(view, here);
  const fixed = (w) => w.part === "master" || w.here;
  const members = all.filter((w) => !fixed(w));
  const order = [
    ...all.filter((w) => w.part === "master"), ...all.filter((w) => w.part !== "master" && w.here),
    ...members.filter((w) => w.yours), ...members.filter((w) => !w.yours),
  ];
  const named = new Set([...order.filter(fixed), ...order.filter((w) => !fixed(w)).slice(0, plan.named)]);
  const team = new Set();
  for (const w of order) {
    if (!saysTeam(w)) continue;
    if (named.has(w) && room.teams > 0) { room.teams -= 1; room.shown += 1; team.add(w); } else room.left += 1;
  }
  const short = (w) => plan.fold && !fixed(w) && !team.has(w);
  const lines = all.filter((w) => named.has(w) && short(w));
  const rest = all.filter((w) => !named.has(w));
  const kind = kindOf(view.members);
  return {
    cluster: view.name, id: view.id,
    workspaces: all.filter((w) => named.has(w) && !short(w)).map((w) => written(w, team.has(w))),
    ...(lines.length ? { members_in_short: inShort(lines) } : {}),
    ...(rest.length ? { not_named: notNamed(rest) } : {}),
    ...(view.more_members ? { more_members: `${view.more_members} more members are not listed here` } : {}),
    ...(kind ? { kind: KIND_TEXT[kind] } : {}),
    ...(view.complete ? {} : { other_members: MEMBER_SEES }),
  };
}

/**
 * What a block may hold, from everything to the least (the master and the session's workspace, the rest counted). The
 * first one that fits is the block.
 */
function* plans({ clusters, teams, members }) {
  yield { clusters, teams, named: members, fold: false };
  yield { clusters, teams, named: members, fold: true };
  for (let t = teams - 1; t >= 0; t -= 1) yield { clusters, teams: t, named: members, fold: true };
  for (let n = members - 1; n >= 0; n -= 1) yield { clusters, teams: 0, named: n, fold: true };
  for (let c = clusters - 1; c >= 1; c -= 1) yield { clusters: c, teams: 0, named: 0, fold: true };
}

function blockUnder(inIt, here, plan) {
  const room = { teams: plan.teams, shown: 0, left: 0 };
  const shown = inIt.slice(0, plan.clusters);
  const clusters = shown.map((v) => ({
    ...draw(v, here, plan, room),
    this_workspace: v.master?.tenant === here ? "the master" : `a member (${v.members.find((m) => m.tenant === here)?.copy ? CODE_COPY : CODE_OWN})`,
  }));
  const all = shown.flatMap((v) => workspacesOf(v, here));
  const others = all.filter((w) => !w.here);
  const kinds = [CODE_COPY, CODE_OWN].filter((k) => all.some((w) => w.code === k));
  const more = inIt.length - shown.length;
  return {
    read_first: CLUSTER_READ_FIRST,
    clusters,
    ...(more ? { more_clusters: `This workspace is in ${more} more ${more === 1 ? "cluster that is" : "clusters that are"} not shown here, for size.` } : {}),
    ...(kinds.length ? { code_means: Object.fromEntries(kinds.map((k) => [k, CODE_MEANS[k]])) } : {}),
    ...(room.shown ? { team_means: TEAM_LINES } : {}),
    ...(room.left ? { teams_left_out: `For size, ${room.left} team ${room.left === 1 ? "line is" : "lines are"} not shown here (not the same as no team): open a workspace of yours to see its team.` } : {}),
    looking_at_the_others: [
      ...(others.some((w) => w.yours) ? [LOOK_YOURS] : []),
      ...(others.some((w) => !w.yours) ? [NOT_YOURS] : []),
      HOW,
    ].join(" "),
  };
}

/**
 * The `cluster` block for a session in workspace `here`, or null when it is in no cluster. Never more than `maxChars`
 * (JSON without indentation): what does not fit is left out in the order of `plans`, and said.
 * @param {object[]} views fromList's
 * @param {string} here the session's workspace
 */
export function clusterBlock(views, here, { maxChars = BLOCK_MAX_CHARS } = {}) {
  const inIt = (Array.isArray(views) ? views : []).filter((v) => v.master?.tenant === here || v.members.some((m) => m.tenant === here));
  if (!inIt.length) return null;
  const teams = inIt.reduce((n, v) => n + workspacesOf(v, here).filter(saysTeam).length, 0);
  const members = Math.max(...inIt.map((v) => v.members.length));
  let block;
  for (const plan of plans({ clusters: inIt.length, teams, members })) {
    block = blockUnder(inIt, here, plan);
    if (size(block) <= maxChars) break;
  }
  return block;
}

/** What stands in for the block when the picture could not be read: never silence, which reads as "no cluster". */
export function clusterUnknown(why) {
  return {
    unknown: `Whether this workspace is part of a cluster (several workspaces that form one solution) could NOT be read${why ? ` (${why})` : ""}. ` +
      "Do not conclude it is in none. If the user speaks of other workspaces of the same business (a head office, branches, " +
      "departments, a cluster), ask how they belong together before you judge this workspace's team.",
  };
}

/** The same, for the list of workspaces. */
export const LIST_CLUSTERS_UNKNOWN =
  "Which of these workspaces belong to one cluster could NOT be read just now. Do not conclude that none does.";

/**
 * The person's workspaces as a hierarchy, for ateam_switch_workspace: each workspace line says its cluster in a few words, and
 * `clusters` draws each cluster once (pure). The drawing is never more than `maxChars`: members are said in short first, then
 * whole clusters are left out from the end and counted (`not_drawn`); each workspace's own line still says its cluster.
 * @param {object[]} workspaces Core's listWorkspaces `workspaces`
 * @returns {{ lines: Map<string, string>, clusters: object[], not_drawn: number }}
 */
export function listPicture(workspaces, { maxChars = LIST_CLUSTERS_MAX_CHARS } = {}) {
  const views = fromList(workspaces);
  const lines = new Map();
  for (const v of views) {
    const add = (tenant, text) => { if (tenant) lines.set(tenant, lines.has(tenant) ? `${lines.get(tenant)}; ${text}` : text); };
    if (v.master?.yours) add(v.master.tenant, `${v.name}: master`);
    for (const m of v.members) if (m.yours) add(m.tenant, `${v.name}: member, ${m.copy ? CODE_COPY : CODE_OWN}`);
  }
  // The hierarchy only: no team line (room for none), every member named.
  const drawn = (fold, n) => views.slice(0, n).map((v) => draw(v, null, { fold, named: v.members.length }, { teams: 0, shown: 0, left: 0 }));
  let clusters = drawn(false, views.length);
  if (size(clusters) > maxChars) clusters = drawn(true, views.length);
  while (clusters.length && size(clusters) > maxChars) clusters = clusters.slice(0, -1);
  return { lines, clusters, not_drawn: views.length - clusters.length };
}

/** For the list, when some clusters were left out of the drawing for size. */
export const listNotDrawn = (n) =>
  `${n} more ${n === 1 ? "cluster is" : "clusters are"} not drawn here, for size. Each workspace's own \`cluster\` line still says its cluster.`;

export const LIST_CLUSTERS_NOTE =
  "`clusters` shows which of these workspaces belong together: a cluster is ONE solution across a master workspace and its " +
  "members. In a workspace of a cluster, the answers carry a `cluster` block: read it before you judge or change that workspace.";
