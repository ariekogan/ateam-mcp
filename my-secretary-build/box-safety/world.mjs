// The outside world of the own-inbox test, on a borrowed box: Google (google.mjs) and the AI maker (ai.mjs) behind one https server, and
// a plain http door on 8099 for the test itself. up.sh starts it under the outside names on the box's own docker network.
//   POST /deliver { to, from, subject, body, headers?, thread?, labels?, at? } -> { id, threadId }    GET /outbox?account=    GET /calls
//   POST /cut { account }  that account's sign-in stops working       POST /plan { id, steps: [{ tool, args }] }    GET /ai
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import { createAi } from "./ai.mjs";
import { createGoogle } from "./google.mjs";

const google = createGoogle({ accounts: String(process.env.ACCOUNTS).split(",") }), ai = createAi();
const read = async (req) => { let t = ""; for await (const c of req) t += c; return t; };
https.createServer({ key: fs.readFileSync(process.env.KEY), cert: fs.readFileSync(process.env.CERT) }, async (req, res) => {
  const ask = { host: String(req.headers.host), method: req.method, url: req.url, text: await read(req), authorization: req.headers.authorization || "" };
  let a;
  try { a = await (/(^|\.)google(apis)?\.com$/.test(ask.host.split(":")[0]) ? google : ai).answer(ask); } catch (e) { a = { status: 500, type: "text/plain", body: String(e?.stack || e) }; }
  if (a.status >= 400) console.error(ask.method, ask.host + ask.url.split("?")[0], "->", a.status, a.body.slice(0, 200));
  res.writeHead(a.status, { "content-type": a.type }); res.end(a.body);
}).listen(443);
http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://test"), b = req.method === "POST" ? JSON.parse(await read(req)) : null;
  let out;
  try {
    out = u.pathname === "/deliver" ? google.deliver(b) : u.pathname === "/outbox" ? google.outbox(u.searchParams.get("account")) : u.pathname === "/calls" ? google.calls()
      : u.pathname === "/cut" ? (google.cut(b.account), { ok: true }) : u.pathname === "/hold" ? (google.hold(b.account, b.ms, b.drop), { ok: true }) : u.pathname === "/plan" ? (ai.plan(b.id, b.steps), { ok: true }) : u.pathname === "/ai" ? ai.log() : { error: "no such door" };
  } catch (e) { out = { error: String(e?.message || e) }; }
  res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(out));
}).listen(8099, () => console.log("the outside world is up"));
