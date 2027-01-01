// A stand-in for Google on a borrowed test box: the sign-in page, the token address and the part of Gmail's REST API that Core's look
// (services/ownInboxGmail.js) and the REAL mail connector (connectors/gmail-mcp) call. No package, everything in memory.
// It answers as accounts.google.com, oauth2.googleapis.com, gmail.googleapis.com and www.googleapis.com on the box's own docker network
// (world.mjs, up.sh), so every line of ours up to Google's door is the real one. FAKED: Google itself. A green run here is not real Gmail.
// The server around it, and the doors the test uses: world.mjs.
import crypto from "node:crypto";

const b64url = (s) => Buffer.from(s).toString("base64url");
const lower = (s) => String(s || "").toLowerCase();

export function createGoogle({ accounts, now = Date.now }) {
  const boxes = new Map(accounts.map((a) => [a, { account: a, seq: Math.floor(now() / 1000), messages: [], history: [], cut: false }]));
  const outbox = [], calls = {};
  let n = 0;
  const newId = () => crypto.randomBytes(8).toString("hex"); // Gmail's ids look like this

  function add(box, { headers, body, thread, labels, at = now() }) {
    const id = newId(), m = { id, threadId: thread || id, headers, body: String(body || ""), labels: [...labels], at };
    box.seq += 1; m.historyId = String(box.seq);
    box.messages.push(m); box.history.push({ id: String(box.seq), message: m });
    return m;
  }
  const header = (m, name) => m.headers.find((h) => lower(h.name) === lower(name))?.value || "";
  const shown = (m, format, only) => ({
    id: m.id, threadId: m.threadId, labelIds: m.labels, snippet: m.body.replace(/\s+/g, " ").slice(0, 180), historyId: m.historyId, internalDate: String(m.at),
    ...(format === "minimal" ? {} : { payload: {
      mimeType: "text/plain", filename: "",
      headers: format === "metadata" && only.length ? m.headers.filter((h) => only.some((o) => lower(o) === lower(h.name))) : m.headers,
      ...(format === "metadata" ? {} : { body: { size: Buffer.byteLength(m.body), data: b64url(m.body) } }) } }),
  });
  // The search words this test needs: in:, is:, label:, from:, to:, subject:, after: (seconds), and plain words, all of which must be there.
  function matches(m, q) {
    for (const part of String(q || "").match(/\S*"[^"]*"|\S+/g) || []) {
      const [, key, raw] = part.match(/^(?:(-?[a-z_]+):)?(.*)$/i), v = lower(raw.replace(/["(){}]/g, ""));
      if (!v || v === "or" || v === "and") continue;
      const labels = m.labels.map(lower);
      const ok = !key ? lower(`${header(m, "Subject")} ${m.body} ${header(m, "From")}`).includes(v)
        : key === "from" || key === "to" || key === "subject" ? lower(header(m, key)).includes(v)
        : key === "in" || key === "label" || key === "is" ? v === "anywhere" || labels.includes(v) || (v === "read" && !labels.includes("unread"))
        : key === "after" ? m.at / 1000 >= (/^\d{9,}$/.test(v) ? Number(v) : Date.parse(v.replaceAll("/", "-")) / 1000 || 0)
        : true;
      if (!ok) return false;
    }
    return true;
  }
  const holds = new Map();
  const json = (status, body) => ({ status, type: "application/json", body: JSON.stringify(body) });
  const refused = (status, message) => json(status, { error: { code: status, message, status } });

  function send(box, raw, thread) {
    const text = Buffer.from(String(raw || ""), "base64url").toString("utf8");
    const [head, ...rest] = text.split(/\r?\n\r?\n/);
    const headers = head.replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/).map((l) => ({ name: l.slice(0, l.indexOf(":")), value: l.slice(l.indexOf(":") + 1).trim() }));
    let body = rest.join("\n\n");
    if (/base64/i.test(headers.find((h) => lower(h.name) === "content-transfer-encoding")?.value || "")) body = Buffer.from(body, "base64").toString("utf8");
    // Like Gmail: a sent message always carries a Date.
    const dated = headers.some((h) => /^date$/i.test(h.name)) ? headers : [...headers, { name: "Date", value: new Date(now()).toUTCString() }];
    const m = add(box, { headers: [...dated, { name: "Message-ID", value: `<${crypto.randomUUID()}@mail.test>` }], body, thread, labels: ["SENT"] });
    outbox.push({ at: new Date(now()).toISOString(), account: box.account, id: m.id, threadId: m.threadId, to: header(m, "To"), cc: header(m, "Cc"), bcc: header(m, "Bcc"), subject: header(m, "Subject"), body });
    return json(200, { id: m.id, threadId: m.threadId, labelIds: m.labels });
  }

  function gmail(method, path, q, body, bearer) {
    const box = boxes.get(Buffer.from(String(bearer || "").replace(/^Bearer at\./, "").split(".")[0], "base64url").toString());
    if (!box || box.cut) return refused(401, "Request had invalid authentication credentials.");
    const p = path.replace(/^\/(upload\/)?gmail\/v1\/users\/me/, "");
    const message = (id) => box.messages.find((m) => m.id === decodeURIComponent(id));
    const relabel = (ids, add, remove) => { for (const m of box.messages) if (ids.includes(m.id)) m.labels = [...new Set([...m.labels.filter((l) => !(remove || []).includes(l)), ...(add || [])])]; };
    if (p === "/profile") return json(200, { emailAddress: box.account, messagesTotal: box.messages.length, historyId: String(box.seq) });
    if (p === "/history") {
      const from = Number(q.get("startHistoryId"));
      if (!(from >= 1_000_000)) return refused(404, "Requested entity was not found.");
      const label = q.get("labelId");
      const history = box.history.filter((h) => Number(h.id) > from && (!label || h.message.labels.includes(label)))
        .map((h) => ({ id: h.id, messagesAdded: [{ message: { id: h.message.id, threadId: h.message.threadId, labelIds: h.message.labels } }] }));
      return json(200, { ...(history.length ? { history } : {}), historyId: String(box.seq) });
    }
    if (p === "/messages") {
      const label = q.getAll("labelIds");
      const found = box.messages.filter((m) => label.every((l) => m.labels.includes(l)) && matches(m, q.get("q"))).reverse();
      const max = Number(q.get("maxResults")) || 100, at = Number(q.get("pageToken")) || 0, page = found.slice(at, at + max);
      return json(200, { ...(page.length ? { messages: page.map((m) => ({ id: m.id, threadId: m.threadId })) } : {}), resultSizeEstimate: found.length, ...(found.length > at + max ? { nextPageToken: String(at + max) } : {}) });
    }
    if (p === "/messages/send" && method === "POST") {
      // A test can hold one account's sends: they answer only after ms, and with drop they never go out (a send cut off on the way).
      const h = holds.get(box.account); if (!h) return send(box, body.raw, body.threadId);
      holds.delete(box.account);
      return new Promise((ok) => setTimeout(() => ok(h.drop ? refused(503, "Backend Error") : send(box, body.raw, body.threadId)), h.ms));
    }
    if (p === "/messages/batchModify") { relabel(body.ids || [], body.addLabelIds, body.removeLabelIds); return { status: 204, type: "application/json", body: "" }; }
    if (p === "/labels") return json(200, { labels: ["INBOX", "SENT", "UNREAD", "SPAM", "TRASH"].map((id) => ({ id, name: id, type: "system" })) });
    if (p === "/settings/sendAs") return json(200, { sendAs: [{ sendAsEmail: box.account, isPrimary: true, isDefault: true, displayName: "" }] });
    if (p === "/drafts" && method === "POST") return json(200, { id: `d${++n}`, message: { id: newId(), threadId: body.message?.threadId || newId() } });
    let r = p.match(/^\/messages\/([^/]+)\/(modify|trash)$/);
    if (r) { relabel([r[1]], r[2] === "trash" ? ["TRASH"] : body.addLabelIds, r[2] === "trash" ? ["INBOX"] : body.removeLabelIds); return json(200, { id: r[1] }); }
    r = p.match(/^\/messages\/([^/]+)$/);
    if (r) { const m = message(r[1]); return m ? json(200, shown(m, q.get("format") || "full", q.getAll("metadataHeaders"))) : refused(404, "Requested entity was not found."); }
    r = p.match(/^\/threads\/([^/]+)$/);
    if (r) {
      const list = box.messages.filter((m) => m.threadId === decodeURIComponent(r[1]));
      return list.length ? json(200, { id: r[1], messages: list.map((m) => shown(m, q.get("format") || "full", q.getAll("metadataHeaders"))) }) : refused(404, "Requested entity was not found.");
    }
    return refused(501, `the stand-in does not know ${method} ${p}`);
  }

  function signIn(q) {
    const back = new URL(q.get("redirect_uri"));
    const go = (email) => { const u = new URL(back); u.searchParams.set("code", `code.${b64url(email)}.${b64url(q.get("scope") || "")}`); u.searchParams.set("state", q.get("state") || ""); u.searchParams.set("scope", q.get("scope") || ""); return u.toString().replaceAll("&", "&amp;"); };
    return { status: 200, type: "text/html", body: `<!doctype html><title>Sign in (test)</title><body style="font:18px system-ui;padding:32px"><h2>Choose an account</h2><p>A stand-in for Google's page, on a test server.</p>${
      [...boxes.keys()].map((a) => `<p><a data-account="${a}" href="${go(a)}">${a}</a></p>`).join("")}</body>` };
  }

  function token(form) {
    const kind = form.get("grant_type"), [, who, scope] = String(form.get(kind === "refresh_token" ? "refresh_token" : "code") || "").split(".");
    const email = Buffer.from(who || "", "base64url").toString();
    if (!boxes.has(email)) return json(400, { error: "invalid_grant", error_description: "Bad Request" });
    if (boxes.get(email).cut) return json(400, { error: "invalid_grant", error_description: "Token has been expired or revoked." });
    return json(200, { access_token: `at.${who}.${++n}`, expires_in: 3599, token_type: "Bearer", scope: Buffer.from(scope || "", "base64url").toString(),
      ...(kind === "refresh_token" ? {} : { refresh_token: `rt.${who}.${scope}.${++n}` }) });
  }

  return {
    /** One request to Google. `text` is its body as it came. */
    answer({ host, method = "GET", url, text = "", authorization = "" }) {
      const u = new URL(url, `https://${host}`), h = host.split(":")[0];
      const key = `${method} ${h}${u.pathname.replace(/\/(messages|threads)\/[0-9a-f]{16}/, "/$1/<id>")}`; calls[key] = (calls[key] || 0) + 1;
      if (h === "accounts.google.com") return signIn(u.searchParams);
      if (h === "oauth2.googleapis.com") return token(text.trim().startsWith("{") ? new URLSearchParams(JSON.parse(text)) : new URLSearchParams(text));
      if (/userinfo$/.test(u.pathname)) {
        const email = Buffer.from(authorization.replace(/^Bearer at\./, "").split(".")[0], "base64url").toString();
        return boxes.has(email) ? json(200, { id: `g-${email}`, sub: `g-${email}`, email, verified_email: true, email_verified: true, name: email.split("@")[0] }) : refused(401, "invalid");
      }
      return gmail(method, u.pathname, u.searchParams, text ? JSON.parse(text) : {}, authorization);
    },
    deliver({ to, from, subject, body, headers = [], thread, labels = ["INBOX", "UNREAD"], at }) {
      const box = boxes.get(to); if (!box) throw new Error(`no mailbox ${to}`);
      const m = add(box, { body, thread, labels, at, headers: [{ name: "From", value: from }, { name: "To", value: to }, { name: "Subject", value: subject }, { name: "Date", value: new Date(at || now()).toUTCString() },
        { name: "Message-ID", value: `<${crypto.randomUUID()}@${from.split("@").pop().replace(/[^a-z0-9.-]/gi, "")}>` }, ...headers] });
      return { id: m.id, threadId: m.threadId };
    },
    cut(account) { boxes.get(account).cut = true; },
    hold(account, ms, drop) { holds.set(account, { ms: Number(ms) || 60000, drop: !!drop }); },
    outbox: (account) => outbox.filter((o) => !account || o.account === account),
    calls: () => calls,
  };
}
