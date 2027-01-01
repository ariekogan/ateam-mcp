// Inside the box's backend (real Core code, real MongoDB), piped on stdin.  MODE=seed   olga (owner), noa, omer and mia (plain members): their
// ids and sign-ins, signed by Core's own signJwt (kept on the box, never shown).   MODE=state   per person: their own-inbox row, what is in
// their own chat; and for each message id in MSGS the run it started: whose, by which skill, every tool it called and what it got.
const T = (p) => import(`/app/${p}`);
const { initSystemDb, initTenantDb, getTenantDb } = await T("storage/connection.js");
const { runWithTenant } = await T("utils/tenantContext.js");
const { COLLECTIONS } = await T("storage/collections.js");
await initSystemDb(); const tenant = process.env.TENANT; await initTenantDb(tenant);
const out = (o) => console.log("@@JSON " + JSON.stringify(o)), short = (v, n = 260) => (typeof v === "string" ? v : JSON.stringify(v) || "").slice(0, n);
await runWithTenant(tenant, async () => {
  if (process.env.MODE === "seed") {
    const { createUser, getUserByEmail, addTenantMembership } = await T("storage/users.js");
    const { createActor, findActorByIdentity } = await T("utils/actorRegistry.js");
    const { signJwt } = await T("utils/jwt.js");
    const people = {};
    for (const [who, role] of Object.entries({ olga: "owner", noa: "member", omer: "member", mia: "member" })) {
      const email = `${who}@oi.example.test`, googleId = `local:${email}`;
      const user = await getUserByEmail(email) || await createUser({ email, name: who, googleId, picture: null });
      await addTenantMembership(user.id, tenant, role);
      const actor = await findActorByIdentity({ provider: "google_oauth", externalId: googleId })
        || await createActor({ actorType: "user", displayName: who[0].toUpperCase() + who.slice(1), identities: [{ provider: "google_oauth", externalId: googleId }, { provider: "email", externalId: email }], status: "active" });
      people[who] = { actorId: actor.actorId, token: await signJwt({ sub: actor.actorId, typ: "tenant", tenant, tenantRole: role, roles: role === "owner" ? ["user", "admin"] : ["user"], email, googleId: user.googleId, userId: user.id, name: who }) };
    }
    return out(people);
  }
  const ids = JSON.parse(process.env.IDS), name = (id) => Object.keys(ids).find((k) => ids[k] === id) || id, db = getTenantDb(), people = {};
  for (const [who, id] of Object.entries(ids)) {
    const row = await db.collection("own_inboxes").findOne({ actorId: id });
    const chat = await db.collection(COLLECTIONS.MESSAGES).find({ to: `actor:${id}` }).sort({ timestamp: 1 }).toArray();
    people[who] = { inbox: row && { account: row.account, state: row.state, on: (row.on || []).map((o) => `${o.skill}/${o.trigger}`) }, chat: chat.map((m) => short((m.blocks || []).map((b) => b.content || b.text || "").join(" "), 400)) };
  }
  if (process.env.MODE === "jobs") { // every job since SINCE (ms), with each tool it called and what it got
    const since = Number(process.env.SINCE || 0), when = (j) => { const v = j.createdAt ?? j.created_at ?? j.__provenance?.created_at ?? 0; return typeof v === "number" ? v : (Date.parse(v) || 0); };
    const all = (await db.collection(COLLECTIONS.JOBS).find({}).sort({ _id: -1 }).limit(300).toArray()).filter((j) => when(j) >= since).sort((a, b) => when(a) - when(b));
    return out({ people, jobs: all.map((j) => ({ job: j._id || j.id, at: new Date(when(j)).toISOString(), as: name(j.actorId), skill: j.skillSlug || j.__skill?.slug, status: j.status, origin: j.__provenance ? `${j.__provenance.root_origin_type || j.__provenance.origin_type}/${j.__provenance.root_channel || j.__provenance.channel || "-"}` : "none",
      goal: short(j.goal || j.input?.goal, 160), steps: Object.values(j.state?.steps?.__exec || {}).flat().map((x) => ({ tool: x.tool, got: short(x.result ?? x.error ?? x.output, 300) })), error: j.error ? short(j.error, 300) : undefined })) });
  }
  const runs = {};
  for (const id of JSON.parse(process.env.MSGS || "[]")) {
    runs[id] = (await db.collection(COLLECTIONS.JOBS).find({ "triggerContext.eventData.messageId": id }).toArray()).map((j) => ({
      job: j._id || j.id, as: name(j.actorId), skill: j.skillSlug || j.__skill?.slug, status: j.status, done: !!j.done || ["done", "completed", "failed", "error"].includes(j.status), instruction: short(j.goal || j.input?.goal, 200),
      steps: Object.values(j.state?.steps?.__exec || {}).flat().map((s) => ({ tool: s.tool, got: short(s.result ?? s.error ?? s.output, 330) })), error: j.error ? short(j.error, 300) : undefined }));
  }
  out({ people, runs });
});
process.exit(0);
