// Logic test of secretary-mcp with a stand-in for the platform: one private SQLite per person (actorStore) and a
// recorded gmail.reply. Proves: each person sees only their own data; "ask first" never sends; automatic sends only
// approved kinds; send/change/drop by id; a mail handled twice is handled once.
import http from "node:http";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { createRequire } from "node:module";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const CONN = path.join(HERE, "..", "src", "secretary-mcp");
const req = createRequire(path.join(CONN, "package.json"));
const { Client } = await import(req.resolve("@modelcontextprotocol/sdk/client/index.js"));
const { StdioClientTransport } = await import(req.resolve("@modelcontextprotocol/sdk/client/stdio.js"));

const dbs = new Map(); const sent = [];
const db = (a) => { if (!dbs.has(a)) dbs.set(a, new DatabaseSync(":memory:")); return dbs.get(a); };
const gw = http.createServer((rq, rs) => { let b = ""; rq.on("data", (c) => (b += c)); rq.on("end", () => {
  const { id, params: { name, arguments: a } } = JSON.parse(b); let out;
  if (!a._adas_actor) out = { ok: false, error: "NO_INDIVIDUAL_USER" };
  else if (name === "actorStore.exec") { db(a._adas_actor).prepare(a.sql).run(...(a.params || [])); out = { ok: true }; }
  else if (name === "actorStore.query") out = { ok: true, rows: db(a._adas_actor).prepare(a.sql).all(...(a.params || [])) };
  else if (name === "gmail.reply") { sent.push({ actor: a._adas_actor, messageId: a.messageId, body: a.body }); out = { ok: true, id: "sent-" + sent.length }; }
  else out = { ok: false, error: "unknown " + name };
  rs.setHeader("content-type", "application/json");
  rs.end(JSON.stringify({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: JSON.stringify(out) }] } }));
}); });
await new Promise((ok) => gw.listen(0, "127.0.0.1", ok));
const client = new Client({ name: "t", version: "1" });
await client.connect(new StdioClientTransport({ command: "node", args: ["server.js"], cwd: CONN,
  env: { ...process.env, ADAS_SDK_URL: `http://127.0.0.1:${gw.address().port}/mcp`, ADAS_TENANT: "t" }, stderr: "ignore" }));
const call = async (actor, name, args = {}) => {
  const r = await client.request({ method: "tools/call", params: { name, arguments: { jobId: "job_x", iteration: 1, mode: "worker", ...args }, _meta: { _adas_actor: actor, _adas_skill: "mail-handler" } } },
    (await import(req.resolve("@modelcontextprotocol/sdk/types.js"))).CallToolResultSchema);
  return JSON.parse(r.content[0].text);
};
const mail = (id, from, kind) => ({ message_id: id, from_address: from, from_name: "Client", kind, summary: "asks for a date", reply_text: "Dear client, Tuesday works." });

test("ask first keeps a draft and sends nothing", async () => {
  await call("dana", "secretary.settings.save", { owner_name: "Dana", language: "he", send_mode: "ask_first" });
  await call("dana", "secretary.playbook.save", { kind: "scheduling", label: "Scheduling", action: "offer dates", approved: true });
  const r = await call("dana", "secretary.mail.handled", mail("m1", "A@x.com", "scheduling"));
  assert.equal(r.status, "waiting"); assert.match(r.draft_id, /^D-/); assert.equal(sent.length, 0);
  const again = await call("dana", "secretary.mail.handled", mail("m1", "a@x.com", "scheduling"));
  assert.equal(again.draft_id, r.draft_id);
  assert.equal((await call("dana", "secretary.drafts")).drafts.length, 1);
});
test("another person sees none of it", async () => {
  assert.equal((await call("omer", "secretary.drafts")).drafts.length, 0);
  assert.equal((await call("omer", "secretary.customers")).customers?.length ?? 0, 0);
  assert.equal((await call("omer", "secretary.mail.context", { from_address: "a@x.com" })).customer, null);
});
test("send, change, drop by id", async () => {
  const [d] = (await call("dana", "secretary.drafts")).drafts;
  const ch = await call("dana", "secretary.drafts.change", { draft_id: d.id, text: "Dear client, Wednesday works." });
  assert.notEqual(ch.draft_id, d.id); assert.equal(sent.length, 0);
  assert.equal((await call("dana", "secretary.drafts.send", { draft_id: d.id })).ok, false);
  const s = await call("dana", "secretary.drafts.send", { draft_id: ch.draft_id });
  assert.equal(s.ok, true); assert.equal(sent.length, 1); assert.equal(sent[0].actor, "dana"); assert.equal(sent[0].body, "Dear client, Wednesday works.");
  assert.equal((await call("dana", "secretary.drafts.send", { draft_id: ch.draft_id })).ok, false);
  const r2 = await call("dana", "secretary.mail.handled", mail("m2", "b@x.com", "scheduling"));
  await call("dana", "secretary.drafts.drop", { draft_id: r2.draft_id });
  assert.equal(sent.length, 1);
});
test("automatic sends only approved kinds", async () => {
  await call("dana", "secretary.settings.save", { send_mode: "automatic" });
  const a = await call("dana", "secretary.mail.handled", mail("m3", "c@x.com", "scheduling"));
  assert.equal(a.status, "sent"); assert.equal(sent.length, 2);
  const b = await call("dana", "secretary.mail.handled", mail("m4", "c@x.com", "complaint"));
  assert.equal(b.status, "waiting"); assert.equal(sent.length, 2);
});
test("no person, no store", async () => {
  const r = await client.callTool({ name: "secretary.drafts", arguments: {} });
  assert.match(r.content[0].text, /NO_INDIVIDUAL_USER|actor|person/i);
});
test.after(async () => { await client.close(); gw.close(); });
