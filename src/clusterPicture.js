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
 * WHERE THE FACTS COME FROM. Core decides who sees whom (its storage/workspaceClusters.js viewFor) and which member is a copy
 * (the cluster record's own mark). This file decides nothing: it turns Core's two answers into one shape and writes the words.
 *   - A PERSONAL SIGN-IN has the person's own list (Core cp.agent_auth_api listWorkspaces: each workspace with its `clusters`
 *     as that workspace may see them and, in a cluster, a `team` line). fromList reads it.
 *   - A session with NO person-level list (a workspace key, the app's own builder) has the workspace's own view (the Builder
 *     engine's GET /deploy/cluster, Core's getClusterMap). fromMap reads it.
 * Both end in the same `view`, and ONE composer (clusterBlock) writes the block, so the two doors cannot say different things.
 *
 * THE WALL STAYS WHERE CORE PUT IT. A member's view names its master and never the other members; a workspace the person does
 * not own or administer comes by name and kind only. Nothing here asks for more.
 *
 * Pure: no call, no state. tools.js fetches and attaches.
 */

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
      tenant, name: str(w?.name) || str(name) || tenant, yours: !!w,
      ...(w && "team" in w ? { team: w.team ?? null } : {}),
      ...(w?.team_unreadable ? { team_unreadable: true } : {}),
    };
  };
  const byId = new Map();
  const slot = (c) => {
    if (!byId.has(c.id)) byId.set(c.id, { id: c.id, name: str(c.name) || c.id, master: null, members: new Map(), complete: false });
    return byId.get(c.id);
  };
  for (const w of list) {
    for (const c of Array.isArray(w.clusters) ? w.clusters : []) {
      if (!c || !c.id) continue;
      const s = slot(c);
      if (c.role === "master") {
        s.master = person(w.tenant, w.name);
        s.complete = true;
        if (Number.isInteger(c.more_members) && c.more_members > 0) s.more_members = c.more_members;
        for (const m of Array.isArray(c.members) ? c.members : []) s.members.set(m.tenant, { ...person(m.tenant, m.name), copy: m.copy === true });
      } else {
        if (!s.master && c.master?.tenant) s.master = { ...person(c.master.tenant, c.master.name), ...(c.master.gone ? { gone: true } : {}) };
        if (!s.members.has(w.tenant)) s.members.set(w.tenant, { ...person(w.tenant, w.name), copy: c.copy === true });
      }
    }
  }
  return [...byId.values()].map((s) => ({ ...s, members: [...s.members.values()] }));
}

/**
 * The clusters of ONE workspace, from its own view (the Builder engine's GET /deploy/cluster) (pure).
 * @param {{ workspace?: string, workspace_name?: string|null, clusters?: object[] }} map
 */
export function fromMap(map) {
  const self = map?.workspace;
  const out = [];
  for (const c of Array.isArray(map?.clusters) ? map.clusters : []) {
    if (!c || !c.id) continue;
    const isMaster = c.role === "master";
    const members = (Array.isArray(c.blocks) ? c.blocks : []).map((b) => ({
      tenant: b.id, name: str(b.name) || b.id, copy: b.copy === true,
      ...(b.copy === true && str(b.state) ? { release: str(b.version) ? `${b.state} (${b.version})` : b.state } : {}),
    }));
    out.push({
      id: c.id, name: str(c.name) || c.id,
      master: isMaster
        ? { tenant: self, name: str(map.workspace_name) || self }
        : { tenant: c.master?.id, name: str(c.master?.name) || c.master?.id, ...(c.master?.gone ? { gone: true } : {}) },
      members, complete: isMaster,
    });
  }
  return out;
}

function kindOf(members) {
  if (!members.length) return null;
  const copies = members.filter((m) => m.copy).length;
  return copies === members.length ? "one_code" : copies === 0 ? "own_code" : "mixed";
}

// `team` is what is LIVE in that workspace (Core reads its live solution): a build still waiting to go live is not in it.
const personFields = (p) => ({
  ...(p.yours ? { yours: true } : {}),
  ...("team" in p ? { team: p.team || NO_LIVE_TEAM } : {}),
  ...(p.team_unreadable ? { team: "could not be read just now (not the same as no team)" } : {}),
});
const NO_LIVE_TEAM = "no live solution in this workspace yet (a build that waits to go live is not shown here)";

/**
 * One cluster as the block and the list show it: its workspaces, master first, each with its part and kind.
 * `brief` (the list): the hierarchy only, in a few words a line; the block says what each kind means and each team.
 */
function describe(view, here, { brief = false } = {}) {
  const fields = brief ? (p) => (p.yours ? { yours: true } : {}) : personFields;
  const master = view.master || { tenant: null, name: "unknown" };
  const workspaces = [
    {
      tenant: master.tenant, name: master.name, part: "master",
      ...(master.tenant === here ? { here: true } : {}),
      ...(master.gone ? { gone: "this workspace no longer exists; the cluster has no master now" } : {}),
      ...fields(master),
    },
    ...view.members.map((m) => ({
      tenant: m.tenant, name: m.name, part: "member",
      ...(m.tenant === here ? { here: true } : {}),
      code: m.copy ? CODE_COPY : CODE_OWN,
      ...(!brief && m.release ? { release: m.release } : {}),
      ...fields(m),
    })),
  ];
  const kind = kindOf(view.members);
  return {
    cluster: view.name, id: view.id,
    workspaces,
    ...(view.more_members ? { more_members: `${view.more_members} more members are not listed here` } : {}),
    ...(kind ? { kind: KIND_TEXT[kind] } : {}),
    ...(view.complete ? {} : { other_members: MEMBER_SEES }),
  };
}

/**
 * The `cluster` block for a session in workspace `here`, or null when it is in no cluster.
 * @param {object[]} views fromList's or fromMap's
 * @param {string} here the session's workspace
 */
export function clusterBlock(views, here) {
  const inIt = (Array.isArray(views) ? views : []).filter((v) => v.master?.tenant === here || v.members.some((m) => m.tenant === here));
  if (!inIt.length) return null;
  const clusters = inIt.map((v) => ({
    ...describe(v, here),
    this_workspace: v.master?.tenant === here ? "the master" : `a member (${v.members.find((m) => m.tenant === here)?.copy ? CODE_COPY : CODE_OWN})`,
  }));
  const all = clusters.flatMap((c) => c.workspaces);
  const others = all.filter((w) => !w.here);
  const kinds = [CODE_COPY, CODE_OWN].filter((k) => all.some((w) => w.code === k));
  return {
    read_first: CLUSTER_READ_FIRST,
    clusters,
    ...(kinds.length ? { code_means: Object.fromEntries(kinds.map((k) => [k, CODE_MEANS[k]])) } : {}),
    ...(all.some((w) => "team" in w) ? { team_means: TEAM_LINES } : {}),
    looking_at_the_others: [
      ...(others.some((w) => w.yours) ? [LOOK_YOURS] : []),
      ...(others.some((w) => !w.yours) ? [NOT_YOURS] : []),
      HOW,
    ].join(" "),
  };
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
 * `clusters` draws each cluster once (pure).
 * @param {object[]} workspaces Core's listWorkspaces `workspaces`
 * @returns {{ lines: Map<string, string>, clusters: object[] }}
 */
export function listPicture(workspaces) {
  const views = fromList(workspaces);
  const lines = new Map();
  for (const v of views) {
    const add = (tenant, text) => { if (tenant) lines.set(tenant, lines.has(tenant) ? `${lines.get(tenant)}; ${text}` : text); };
    if (v.master?.yours) add(v.master.tenant, `${v.name}: master`);
    for (const m of v.members) if (m.yours) add(m.tenant, `${v.name}: member, ${m.copy ? CODE_COPY : CODE_OWN}`);
  }
  return { lines, clusters: views.map((v) => describe(v, null, { brief: true })) };
}

export const LIST_CLUSTERS_NOTE =
  "`clusters` shows which of these workspaces belong together: a cluster is ONE solution across a master workspace and its " +
  "members. In a workspace of a cluster, the answers carry a `cluster` block: read it before you judge or change that workspace.";
