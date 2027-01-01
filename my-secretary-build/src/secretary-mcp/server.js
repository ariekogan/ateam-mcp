// My Secretary: each user's own settings, playbook, customers and waiting replies.
// Everything is kept in that user's own store (actorStore, scope actor): one private database per user, so no user ever
// reaches another user's clients. Replies go out only through gmail.reply, as the user, by this connector's own code:
// automatic when the user chose "send without asking me", else kept until the user sends them (page or chat).
import { defineConnector } from "@ateam-ai/sdk/serve";
import { mcpCall } from "@ateam-ai/sdk";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const HERE = dirname(fileURLToPath(import.meta.url));
const now = () => new Date().toISOString();

async function store(tool, ctx, call) {
  if (!ctx.skill) throw new Error("no ctx.skill: Core sends this connector's own id on every call");
  if (!ctx.actorId) throw new Error("no ctx.actorId: refused, never defaulted");
  if (String(ctx.actorId).startsWith("cluster_")) throw new Error("a call from another workspace: no personal store here");
  const r = await mcpCall(tool, { ...call, _adas_actor: ctx.actorId, _adas_skill: ctx.skill });
  if (r?.ok === false) throw new Error(tool + " failed: " + r.error);
  return r;
}
const exec = (ctx, sql, params = []) => store("actorStore.exec", ctx, { sql, params });
const query = async (ctx, sql, params = []) => (await store("actorStore.query", ctx, { sql, params })).rows || [];

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT)`,
  `CREATE TABLE IF NOT EXISTS playbook (kind TEXT PRIMARY KEY, label TEXT NOT NULL, action TEXT NOT NULL, example TEXT DEFAULT '', approved INTEGER NOT NULL DEFAULT 0, count INTEGER DEFAULT 0, updated_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS customers (email TEXT PRIMARY KEY, name TEXT, organization TEXT, place TEXT, phone TEXT, notes TEXT DEFAULT '', open_item TEXT DEFAULT '', last_mail_at TEXT, docs INTEGER DEFAULT 0, updated_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, email TEXT, at TEXT, kind TEXT, what TEXT, link TEXT)`,
  `CREATE TABLE IF NOT EXISTS drafts (id TEXT PRIMARY KEY, message_id TEXT, email TEXT, name TEXT, subject TEXT, kind TEXT, summary TEXT, text TEXT, status TEXT, reason TEXT, created_at TEXT, done_at TEXT)`,
  // The mails a mail run asked about (secretary.mail.context) since its last hand-over. A person's mail runs go one at a time, so a
  // second id here means this run read another client's mail: its reply then never goes out by itself.
  `CREATE TABLE IF NOT EXISTS asked (message_id TEXT PRIMARY KEY, at TEXT)`,
];
const TABLES = ["settings", "playbook", "customers", "events", "drafts", "asked"];
const ready = new Set();
// One trip when the tables are there (every open after the first): ask which exist, create only the missing ones.
async function ensure(ctx) {
  if (ready.has(ctx.actorId)) return;
  let have = [];
  try { have = (await query(ctx, "SELECT name FROM sqlite_master WHERE type='table'")).map((r) => r.name); } catch { have = []; }
  for (let i = 0; i < SCHEMA.length; i++) if (!have.includes(TABLES[i])) await exec(ctx, SCHEMA[i]);
  ready.add(ctx.actorId);
}

const DEFAULTS = { assistant_name: "Maya", language: "en", send_mode: "ask_first", signature: "", owner_name: "", business: "", setup_done: "no" };
async function settings(ctx) {
  await ensure(ctx);
  const rows = await query(ctx, "SELECT key, value FROM settings");
  const out = { ...DEFAULTS };
  for (const r of rows) out[r.key] = r.value;
  return out;
}
// The page's first read, in ONE trip: the settings rows and the three counts together.
const OVERVIEW_SQL = `SELECT 's' AS t, key AS a, value AS b FROM settings
  UNION ALL SELECT 'w', COUNT(*), NULL FROM drafts WHERE status='waiting'
  UNION ALL SELECT 'c', COUNT(*), NULL FROM customers
  UNION ALL SELECT 'p', COUNT(*), SUM(approved) FROM playbook`;
async function overview(ctx) {
  let rows;
  try { rows = await query(ctx, OVERVIEW_SQL); }
  catch (e) { if (!/no such table/i.test(e.message)) throw e; ready.delete(ctx.actorId); await ensure(ctx); rows = await query(ctx, OVERVIEW_SQL); }
  const s = { ...DEFAULTS }, counts = { waiting_replies: 0, customers: 0, playbook_kinds: 0, playbook_approved: 0 };
  for (const r of rows) {
    if (r.t === "s") s[r.a] = r.b;
    else if (r.t === "w") counts.waiting_replies = Number(r.a) || 0;
    else if (r.t === "c") counts.customers = Number(r.a) || 0;
    else if (r.t === "p") { counts.playbook_kinds = Number(r.a) || 0; counts.playbook_approved = Number(r.b) || 0; }
  }
  return { settings: s, counts };
}
const lower = (s) => String(s || "").trim().toLowerCase();
const shortId = () => "D-" + randomUUID().slice(0, 4).toUpperCase();

async function addEvent(ctx, email, kind, what, link = "") {
  await exec(ctx, "INSERT INTO events(id, email, at, kind, what, link) VALUES(?,?,?,?,?,?)", [randomUUID(), lower(email), now(), kind, what, link]);
}

// gmail.reply as this user. A refusal says why in its first word (OWNER_OK_NEEDED, TURNED_OFF, ALREADY_ANSWERED, ...).
// The one clear mailbox of a From header, or '' (the same reading as the platform's mail connector: an address inside the display
// name or a comment is text the sender wrote; two addresses, or one with text around it, are not one clear mailbox).
const ADDR = /^[^@\s<>",;()[\]:]+@[^@\s<>",;()[\]:]+$/;
function singleMailbox(value) {
  let s = String(value || "").trim();
  if (!s) return "";
  s = s.replace(/"(?:[^"\\]|\\.)*"/g, '""').replace(/\([^)]*\)/g, "");
  const angles = s.match(/<[^<>]*>/g) || [];
  if (angles.length > 1) return "";
  if (angles.length === 1) {
    const before = s.slice(0, s.indexOf("<")).trim(), after = s.slice(s.indexOf("<") + angles[0].length).trim();
    if (after || /[,;:]/.test(before.replace(/""/g, ""))) return "";
    const a = angles[0].slice(1, -1).trim();
    return ADDR.test(a) ? a.toLowerCase() : "";
  }
  return ADDR.test(s) ? s.toLowerCase() : "";
}

// Who wrote one mail, read from the mail itself: { address, name, subject }, { unclear: true } when its From is not one clear mailbox,
// or null when it cannot be read.
async function readMail(ctx, messageId) {
  try {
    const r = await mcpCall("gmail.read", { id: messageId, _adas_actor: ctx.actorId });
    if (!r || r.ok === false || r.error || !r.from) return null;
    const from = String(r.from), address = singleMailbox(from);
    if (!address) return { unclear: true, from, subject: String(r.subject || "") };
    const m = from.match(/^\s*"((?:[^"\\]|\\.)*)"/) || from.match(/^\s*([^<"]+?)\s*</);
    // A display name that holds an address is not shown: the card names only the one address the reply goes to.
    const name = m ? m[1].replace(/\\(.)/g, "$1").trim() : "";
    return { address, name: name.includes("@") ? "" : name, subject: String(r.subject || "") };
  } catch { return null; }
}

async function replyAsUser(ctx, messageId, body, to) {
  try {
    const r = await mcpCall("gmail.reply", { messageId, body, ...(to ? { to } : {}), _adas_actor: ctx.actorId });
    if (r?.ok === false || r?.error) return { sent: false, reason: String(r.error || r.reason || "refused") };
    return { sent: true };
  } catch (e) {
    return { sent: false, reason: e.message };
  }
}

// Did THIS reply go out after `sinceMs`? true / false, or null when Gmail cannot be read now. It looks in the conversation of the mail
// for a sent message that starts with the reply's own text (another reply in the same conversation is not this one).
const flat = (t) => String(t || "").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim().toLowerCase();
async function wentOut(ctx, d, sinceMs) {
  try {
    const m = await mcpCall("gmail.read", { id: d.message_id, _adas_actor: ctx.actorId });
    if (!m || !m.threadId) return null;
    const t = await mcpCall("gmail.thread", { thread_id: m.threadId, _adas_actor: ctx.actorId });
    if (!Array.isArray(t?.messages)) return null;
    const head = flat(d.text).slice(0, 120), to = String(d.email || "").toLowerCase();
    if (!head || !to) return null;
    // Sent messages with this reply's own text, to its own address.
    const mine = t.messages.filter((x) => {
      const sn = flat(x.snippet);
      return (x.labelIds || []).includes("SENT") && sn.length >= Math.min(40, head.length)
        && head.startsWith(sn.slice(0, head.length)) && sn.startsWith(head.slice(0, sn.length)) && String(x.to || "").toLowerCase().includes(to);
    });
    if (mine.some((x) => Date.parse(x.date) >= sinceMs - 120e3)) return true;
    if (mine.some((x) => Number.isNaN(Date.parse(x.date)))) return null; // cannot tell: never send blind
    return false;
  } catch { return null; }
}
const CUT_OFF_MS = 10 * 60e3; // longer than any send takes, retries included
// A send that never finished (Maya's part restarted in the middle) does not vanish: after a while it is checked in Gmail. It went out:
// it is marked sent. It did not, or Gmail cannot tell now: it waits again, and its card says the last send was cut off.
async function reviveCutOff(ctx) {
  const rows = await query(ctx, "SELECT * FROM drafts WHERE status LIKE 'sending:%'");
  for (const d of rows) {
    const at = Number(d.status.split(":")[1]);
    if (Date.now() - at < CUT_OFF_MS) continue;
    if (await wentOut(ctx, d, at)) await exec(ctx, "UPDATE drafts SET status='sent', done_at=?, reason='' WHERE id=? AND status=?", [now(), d.id, d.status]);
    else await exec(ctx, "UPDATE drafts SET status='waiting', reason=? WHERE id=? AND status=?", [`cut off @${at}`, d.id, d.status]);
  }
  // A cut-off reply that Gmail now shows as sent leaves the list by itself.
  for (const d of await query(ctx, "SELECT * FROM drafts WHERE status='waiting' AND reason LIKE 'cut off @%'")) {
    const at = Number(d.reason.slice(9));
    if (Date.now() - at > 60e3 && await wentOut(ctx, d, at)) await exec(ctx, "UPDATE drafts SET status='sent', done_at=?, reason='' WHERE id=? AND status='waiting'", [now(), d.id]);
  }
}
// Before a new send or change of a reply whose last send was cut off: it must be known that it did not go out.
async function checkCutOff(ctx, d) {
  const cut = /^cut off @(\d+)/.exec(d.reason || "");
  if (!cut) return null;
  const w = await wentOut(ctx, d, Number(cut[1]));
  if (w === true) {
    await exec(ctx, "UPDATE drafts SET status='sent', done_at=?, reason='' WHERE id=? AND status='waiting'", [now(), d.id]);
    return { ok: true, sent: d.id, to: d.email, note: "it had already gone out the first time" };
  }
  if (w === null) return { ok: false, error: "the send was cut off and Gmail cannot be checked right now; look in Gmail's Sent before you send again" };
  return null;
}

const SETTING_KEYS = ["assistant_name", "language", "send_mode", "signature", "owner_name", "business", "setup_done"];

const tools = {
  "secretary.settings": {
    description: "This user's own secretary settings: assistant_name, language (en or he), send_mode (ask_first or automatic), signature, owner_name, business, setup_done. Also counts: waiting replies, customers, playbook kinds.",
    async handler(_a, ctx) {
      try { await reviveCutOff(ctx); } catch {} // a send cut off minutes ago counts again as waiting
      const { settings: s, counts } = await overview(ctx);
      return { ok: true, settings: s, counts };
    },
  },
  "secretary.settings.save": {
    description: "Change this user's settings. Only the fields given change. send_mode: ask_first (every reply waits for the user) or automatic (simple replies go out by themselves; the user is told). language: en or he.",
    input: {
      assistant_name: z.string().max(40).optional(), language: z.enum(["en", "he"]).optional(), send_mode: z.enum(["ask_first", "automatic"]).optional(),
      signature: z.string().max(400).optional(), owner_name: z.string().max(80).optional(), business: z.string().max(200).optional(), setup_done: z.enum(["yes", "no"]).optional(),
    },
    async handler(args, ctx) {
      await ensure(ctx);
      for (const k of SETTING_KEYS) if (args[k] !== undefined) await exec(ctx, "INSERT OR REPLACE INTO settings(key, value) VALUES(?,?)", [k, String(args[k])]);
      return { ok: true, settings: await settings(ctx) };
    },
  },
  "secretary.playbook": {
    description: "This user's playbook: the kinds of mail they get and what to do with each (kind, label, action, example, approved). Only approved kinds are followed without asking.",
    async handler(_a, ctx) {
      await ensure(ctx);
      return { ok: true, kinds: await query(ctx, "SELECT kind, label, action, example, approved, count FROM playbook ORDER BY count DESC, label") };
    },
  },
  "secretary.playbook.save": {
    description: "Add or change one kind of mail in this user's playbook. kind: a short id like inspection_request. label: the name the user sees. action: what to do with such mail, in the user's words. example: one typical line. count: how many were found in past mail. approved: true only after the user said OK to this exact action.",
    input: { kind: z.string().min(2).max(40), label: z.string().min(1).max(80), action: z.string().min(3).max(1000), example: z.string().max(400).optional(), count: z.number().int().min(0).optional(), approved: z.boolean().optional() },
    async handler(a, ctx) {
      await ensure(ctx);
      await exec(ctx, "INSERT OR REPLACE INTO playbook(kind, label, action, example, approved, count, updated_at) VALUES(?,?,?,?,?,?,?)",
        [lower(a.kind).replace(/[^a-z0-9_]+/g, "_"), a.label, a.action, a.example || "", a.approved ? 1 : 0, a.count || 0, now()]);
      return { ok: true };
    },
  },
  "secretary.playbook.remove": {
    description: "Remove one kind from this user's playbook.",
    input: { kind: z.string() },
    async handler({ kind }, ctx) { await ensure(ctx); await exec(ctx, "DELETE FROM playbook WHERE kind=?", [kind]); return { ok: true }; },
  },
  "secretary.customers": {
    description: "This user's customers, newest mail first, with what is open. search matches name, email, organization or place.",
    input: { search: z.string().max(80).optional() },
    async handler({ search }, ctx) {
      await ensure(ctx);
      const q = "%" + lower(search) + "%";
      const rows = search
        ? await query(ctx, "SELECT * FROM customers WHERE lower(name) LIKE ? OR email LIKE ? OR lower(organization) LIKE ? OR lower(place) LIKE ? ORDER BY last_mail_at DESC LIMIT 200", [q, q, q, q])
        : await query(ctx, "SELECT * FROM customers ORDER BY last_mail_at DESC LIMIT 200");
      return { ok: true, customers: rows };
    },
  },
  "secretary.customer": {
    description: "One customer of this user, by email, with their history (mail, replies, documents).",
    input: { email: z.string() },
    async handler({ email }, ctx) {
      await ensure(ctx);
      const [c] = await query(ctx, "SELECT * FROM customers WHERE email=?", [lower(email)]);
      const history = await query(ctx, "SELECT at, kind, what, link FROM events WHERE email=? ORDER BY at DESC LIMIT 50", [lower(email)]);
      return c ? { ok: true, customer: c, history } : { ok: false, error: "no customer " + email };
    },
  },
  "secretary.customer.save": {
    description: "Correct a customer's details when the user asks (name, organization, place, phone, notes, open_item).",
    input: { email: z.string(), name: z.string().optional(), organization: z.string().optional(), place: z.string().optional(), phone: z.string().optional(), notes: z.string().optional(), open_item: z.string().optional() },
    async handler(a, ctx) {
      await ensure(ctx);
      const e = lower(a.email);
      await exec(ctx, "INSERT OR IGNORE INTO customers(email, updated_at) VALUES(?,?)", [e, now()]);
      for (const k of ["name", "organization", "place", "phone", "notes", "open_item"]) if (a[k] !== undefined) await exec(ctx, `UPDATE customers SET ${k}=?, updated_at=? WHERE email=?`, [a[k], now(), e]);
      return { ok: true };
    },
  },
  "secretary.mail.context": {
    description: "Everything needed to answer one new mail, for THIS writer only: the user's settings (name, language, signature, send_mode), the playbook, and the writer's own customer record and recent history. Never other customers.",
    input: { message_id: z.string() },
    async handler({ message_id }, ctx) {
      const s = await settings(ctx);
      // The writer comes from the mail, never from the model: this run may see only its own client.
      const mail = await readMail(ctx, message_id);
      if (!mail) return { ok: false, error: "could not read that mail" };
      if (mail.unclear) return { ok: false, error: "this mail has no single clear sender address; it is left for the user" };
      const e = mail.address;
      await exec(ctx, "INSERT OR REPLACE INTO asked(message_id, at) VALUES(?,?)", [message_id, now()]);
      const [c] = await query(ctx, "SELECT * FROM customers WHERE email=?", [e]);
      const history = c ? await query(ctx, "SELECT at, kind, what FROM events WHERE email=? ORDER BY at DESC LIMIT 10", [e]) : [];
      const kinds = await query(ctx, "SELECT kind, label, action, example, approved FROM playbook");
      return { ok: true, owner_actor_id: ctx.actorId, writer: { address: e, name: mail.name }, settings: { assistant_name: s.assistant_name, language: s.language, send_mode: s.send_mode, signature: s.signature, owner_name: s.owner_name, business: s.business }, playbook: kinds, customer: c || null, history };
    },
  },
  "secretary.mail.handled": {
    description: "Hand over the prepared answer to one new client mail. This tool keeps the customer card up to date and then EITHER sends the reply from the user's Gmail (when the user chose automatic and the kind is approved in the playbook) OR keeps it as a waiting draft for the user. It answers status sent or waiting, the draft id, and the reason. Call it once per mail, with the reply text exactly as the client should read it.",
    input: {
      message_id: z.string(), from_address: z.string().optional(), from_name: z.string().optional(), organization: z.string().optional(), place: z.string().optional(),
      subject: z.string().optional(), kind: z.string(), summary: z.string().max(300), reply_text: z.string().min(1).max(8000), open_item: z.string().optional(),
    },
    async handler(a, ctx) {
      const s = await settings(ctx);
      // Who wrote, and the subject, come from the mail itself, never from the model's arguments: the card the user approves must name
      // the person the reply really goes to.
      const mail = await readMail(ctx, a.message_id);
      if (!mail) return { ok: false, error: "could not read that mail; nothing was saved or sent" };
      if (mail.unclear) {
        await addEvent(ctx, "", "mail", `Not answered: a mail with no single clear sender (${mail.from.slice(0, 120)}), subject "${mail.subject.slice(0, 80)}". Look at it in Gmail.`);
        return { ok: false, error: "this mail has no single clear sender address; nothing was saved or sent, the user is told" };
      }
      a = { ...a, from_address: mail.address, from_name: mail.name, subject: mail.subject || a.subject };
      const e = lower(a.from_address);
      const [done] = await query(ctx, "SELECT id, status FROM drafts WHERE message_id=?", [a.message_id]);
      if (done) return { ok: true, status: done.status, draft_id: done.id, note: "this mail was already handled" };
      await exec(ctx, "INSERT OR IGNORE INTO customers(email, updated_at) VALUES(?,?)", [e, now()]);
      await exec(ctx, "UPDATE customers SET name=COALESCE(NULLIF(?,''), name), organization=COALESCE(NULLIF(?,''), organization), place=COALESCE(NULLIF(?,''), place), open_item=COALESCE(NULLIF(?,''), open_item), last_mail_at=?, updated_at=? WHERE email=?",
        [a.from_name || "", a.organization || "", a.place || "", a.open_item || "", now(), now(), e]);
      await exec(ctx, "UPDATE playbook SET count=count+1 WHERE kind=?", [a.kind]);
      await addEvent(ctx, e, "mail", a.summary);
      const id = shortId();
      // Mail that needs no answer is recorded, never a card and never sent.
      if (a.kind === "no_reply" || a.reply_text.trim() === "-") {
        await exec(ctx, "DELETE FROM asked WHERE message_id=?", [a.message_id]);
        await exec(ctx, "INSERT INTO drafts(id, message_id, email, name, subject, kind, summary, text, status, reason, created_at, done_at) VALUES(?,?,?,?,?,?,?,?,'no_reply','',?,?)",
          [id, a.message_id, e, a.from_name || "", a.subject || "", a.kind, a.summary, "", now(), now()]);
        return { ok: true, status: "no_reply", draft_id: id, language: s.language, assistant_name: s.assistant_name };
      }
      const [kind] = await query(ctx, "SELECT approved FROM playbook WHERE kind=?", [a.kind]);
      // Another mail asked about in the last 3 minutes (this run's, as a person's mail runs go one at a time and each takes less). Only this mail's own
      // row is cleared, so handing over some other mail first cannot wipe the trace.
      const recent = new Date(Date.now() - 3 * 60e3).toISOString();
      await exec(ctx, "DELETE FROM asked WHERE at<?", [recent]);
      const others = (await query(ctx, "SELECT message_id FROM asked WHERE message_id<>?", [a.message_id])).length;
      await exec(ctx, "DELETE FROM asked WHERE message_id=?", [a.message_id]);
      let status = "waiting", reason = others ? "this run also read another client's mail: read the reply before you send it"
        : s.send_mode === "automatic" ? (kind?.approved ? "" : "this kind of mail is not approved in the playbook yet") : "ask first";
      if (!others && s.send_mode === "automatic" && kind?.approved) {
        const r = await replyAsUser(ctx, a.message_id, a.reply_text);
        if (r.sent) { status = "sent"; reason = ""; await addEvent(ctx, e, "reply", "Reply sent: " + a.reply_text.slice(0, 120)); }
        else reason = r.reason;
      }
      await exec(ctx, "INSERT INTO drafts(id, message_id, email, name, subject, kind, summary, text, status, reason, created_at, done_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
        [id, a.message_id, e, a.from_name || "", a.subject || "", a.kind, a.summary, a.reply_text, status, reason, now(), status === "sent" ? now() : null]);
      return { ok: true, status, draft_id: id, reason, language: s.language, assistant_name: s.assistant_name };
    },
  },
  "secretary.drafts": {
    description: "This user's replies waiting for their OK (status waiting), newest first; with all: true also the last sent and dropped ones.",
    input: { all: z.boolean().optional() },
    async handler({ all }, ctx) {
      await ensure(ctx); await reviveCutOff(ctx);
      const rows = all ? await query(ctx, "SELECT * FROM drafts ORDER BY created_at DESC LIMIT 50") : await query(ctx, "SELECT * FROM drafts WHERE status='waiting' ORDER BY created_at DESC");
      return { ok: true, drafts: rows };
    },
  },
  "secretary.drafts.send": {
    description: "Send ONE waiting reply exactly as it is, from the user's Gmail, by its draft id (like D-3F2A). Only when the user said to send that draft.",
    input: { draft_id: z.string() },
    async handler({ draft_id }, ctx) {
      await ensure(ctx); await reviveCutOff(ctx);
      const [d] = await query(ctx, "SELECT * FROM drafts WHERE id=?", [draft_id.toUpperCase()]);
      if (!d) return { ok: false, error: "no draft " + draft_id };
      if (d.status !== "waiting") return { ok: false, error: `draft ${d.id} is ${d.status}, not waiting` };
      const done = await checkCutOff(ctx, d); if (done) return done;
      // One send per draft, also for two presses at the same moment: only the call that moves it from waiting to its own mark sends.
      const mark = `sending:${Date.now()}:${randomUUID()}`;
      await exec(ctx, "UPDATE drafts SET status=? WHERE id=? AND status='waiting'", [mark, d.id]);
      const [mine] = await query(ctx, "SELECT status FROM drafts WHERE id=?", [d.id]);
      if (!mine || mine.status !== mark) return { ok: false, error: `draft ${d.id} is already being sent` };
      const r = await replyAsUser(ctx, d.message_id, d.text, d.email); // exactly the address the card showed
      if (!r.sent) {
        // No clear answer (a time-out, a lost connection) may still have gone out: it waits as cut off, checked in Gmail before a new send.
        const unsure = /time|abort|network|socket|econn|no_answer|reset|503|502/i.test(r.reason);
        const why = unsure ? `cut off @${mark.split(":")[1]}` : r.reason;
        await exec(ctx, "UPDATE drafts SET status='waiting', reason=? WHERE id=?", [why, d.id]);
        return { ok: false, error: unsure ? "the send was cut off; look in Gmail's Sent before you send again" : "not sent: " + r.reason };
      }
      await exec(ctx, "UPDATE drafts SET status='sent', done_at=?, reason='' WHERE id=?", [now(), d.id]);
      await addEvent(ctx, d.email, "reply", "Reply sent: " + d.text.slice(0, 120));
      return { ok: true, sent: d.id, to: d.email };
    },
  },
  "secretary.drafts.change": {
    description: "Replace the text of one waiting reply with the user's corrected text. It gets a new draft id (an approval is for one exact text); the old one is dropped. It is NOT sent.",
    input: { draft_id: z.string(), text: z.string().min(1).max(8000) },
    async handler({ draft_id, text }, ctx) {
      await ensure(ctx);
      const [d] = await query(ctx, "SELECT * FROM drafts WHERE id=?", [draft_id.toUpperCase()]);
      if (!d || d.status !== "waiting") return { ok: false, error: "no waiting draft " + draft_id };
      const done = await checkCutOff(ctx, d); if (done) return done.ok ? { ok: false, error: "this reply already went out, so it was not changed" } : done;
      const id = shortId();
      await exec(ctx, "UPDATE drafts SET status='replaced', done_at=? WHERE id=?", [now(), d.id]);
      await exec(ctx, "INSERT INTO drafts(id, message_id, email, name, subject, kind, summary, text, status, reason, created_at) VALUES(?,?,?,?,?,?,?,?,'waiting','changed by the user',?)",
        [id, d.message_id, d.email, d.name, d.subject, d.kind, d.summary, text, now()]);
      return { ok: true, draft_id: id, text };
    },
  },
  "secretary.drafts.drop": {
    description: "Drop one waiting reply: nothing is sent.",
    input: { draft_id: z.string() },
    async handler({ draft_id }, ctx) {
      await ensure(ctx);
      await exec(ctx, "UPDATE drafts SET status='dropped', done_at=? WHERE id=? AND status='waiting'", [now(), draft_id.toUpperCase()]);
      return { ok: true };
    },
  },
  "secretary.document.filed": {
    description: "Record that a document from a customer's mail was saved in the user's Drive (file name and link), on that customer's card.",
    input: { message_id: z.string(), file_name: z.string(), link: z.string().optional() },
    async handler(a, ctx) {
      await ensure(ctx);
      // Only the mail this run works on: the one it asked about, or the newest one handed over (a person's mail runs go one at a time).
      const [d] = await query(ctx, "SELECT message_id FROM drafts ORDER BY created_at DESC LIMIT 1");
      const [q] = await query(ctx, "SELECT message_id FROM asked WHERE message_id=?", [a.message_id]);
      if (!(d && d.message_id === a.message_id) && !q) return { ok: false, error: "record a document only for the mail you are working on" };
      const mail = await readMail(ctx, a.message_id);
      if (!mail || mail.unclear) return { ok: false, error: "could not read who sent that mail; nothing was recorded" };
      const e = mail.address;
      if (a.link && !/^https:\/\/(drive|docs)\.google\.com\//.test(a.link)) a.link = "";
      await exec(ctx, "INSERT OR IGNORE INTO customers(email, updated_at) VALUES(?,?)", [e, now()]);
      await exec(ctx, "UPDATE customers SET docs=COALESCE(docs,0)+1, updated_at=? WHERE email=?", [now(), e]);
      await addEvent(ctx, e, "document", "Saved in Drive: " + a.file_name, a.link || "");
      return { ok: true };
    },
  },
  "secretary.today": {
    description: "What happened today and what is open for this user: mail handled, replies waiting, replies sent, documents saved.",
    async handler(_a, ctx) {
      await ensure(ctx); await reviveCutOff(ctx);
      const since = new Date(Date.now() - 24 * 3600e3).toISOString();
      const events = await query(ctx, "SELECT e.at, e.kind, e.what, e.link, e.email, c.name FROM events e LEFT JOIN customers c ON c.email=e.email WHERE e.at>=? ORDER BY e.at DESC LIMIT 100", [since]);
      const waiting = await query(ctx, "SELECT id, email, name, summary, text FROM drafts WHERE status='waiting' ORDER BY created_at DESC");
      return { ok: true, events, waiting };
    },
  },
};

// The solution's screen (one page): listed and served from ui-dist/<name>/manifest.json.
const UI = join(HERE, "ui-dist");
const manifests = () => (existsSync(UI) ? readdirSync(UI).filter((d) => existsSync(join(UI, d, "manifest.json"))).map((d) => JSON.parse(readFileSync(join(UI, d, "manifest.json"), "utf8"))) : []);
tools["ui.listPlugins"] = { description: "List this connector's screens.", actor: "optional", async handler() { return { plugins: manifests().map(({ id, name, version, description }) => ({ id, name, version, description })) }; } };
tools["ui.getPlugin"] = {
  description: "One screen's manifest, by id.", actor: "optional", input: { id: z.string() },
  async handler({ id }) { const m = manifests().find((x) => x.id === id || id.endsWith(":" + x.id)); if (!m) throw new Error("no plugin " + id); return m; },
};

await defineConnector({ name: "secretary-mcp", version: "0.1.0", tools }).start();
