// verifyWidgetHealth end to end through ateam_verify (src/tools.js): each widget is judged on
// its own page, and connector-bundled widgets (none in ui_plugins[]) get the same protocol
// check (AGL 2026-12-11; final review of PR 115).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { setSessionCredentials } from "../src/api.js";
import { handleToolCall } from "../src/tools.js";

const SID = "sess-widget-health-own-page";
let routes = {};
let server;
before(async () => {
  server = createServer((req, res) => {
    const reply = routes[`${req.method} ${req.url.split("?")[0]}`];
    res.writeHead(reply?.status || (reply ? 200 : 404), { "Content-Type": "application/json" });
    res.end(JSON.stringify(reply ? reply.body : { error: "no route" }));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  setSessionCredentials(SID, { apiKey: "adas_tenanta_00000000000000000000000000000000", apiUrl: `http://127.0.0.1:${server.address().port}`, explicit: true });
});
after(() => server.close());

const bad = `<script>parent.postMessage({ source: "adas-plugin", message: { type: "no-such-type", payload: {} } }, "*")</script>`;
const good = `<script>parent.postMessage({ source: "adas-plugin", message: { type: "open-side-chat", payload: { title: "x" } } }, "*")</script>`;
// The live catalog gives the address Core serves: /mcp-ui/<connector>/<path>?<signature> (cp.getContextPlugin.js).
const render = (f) => ({ mode: "iframe", iframeUrl: `/mcp-ui/lab-mcp/${f}/index.html?t=tenanta&exp=1797000000&sig=abc` });
const live = ["today", "setup", "findings"].map((f) => ({ id: `mcp:lab-mcp:${f}`, render: render(f) }));
const base = (declared) => ({
  "GET /deploy/solutions/sol/connectors/health": { body: { connectors: [] } },
  "GET /deploy/solutions/sol/definition": { body: { solution: { ui_plugins: declared } } },
  "GET /deploy/solutions/sol/ui-plugins": { body: { plugins: live } },
  "GET /deploy/solutions/sol/health": { body: { skills: [] } },
  "GET /deploy/solutions/sol/connectors/lab-mcp/source": { body: { files: [
    { path: "ui-dist/today/index.html", content: good },
    { path: "ui-dist/setup/index.html", content: "<p>no messages</p>" },
    { path: "ui-dist/findings/index.html", content: bad },
  ] } },
});

async function verify(r) {
  routes = r;
  const res = await handleToolCall("ateam_verify", { solution_id: "sol" }, SID);
  return JSON.parse(res.content[0].text);
}

for (const [name, declared] of [["declared", live.map((p) => p.id)], ["connector-bundled", []]]) {
  test(`${name} widgets: only the page that sends the bad message is blamed`, async () => {
    const out = await verify(base(declared));
    const flagged = out.widgets.plugins.filter((p) => p.problems.length).map((p) => p.id);
    assert.deepEqual(flagged, ["mcp:lab-mcp:findings"]);
    assert.equal(out.widgets.ok, false);
    assert.match(out.widgets.plugins.find((p) => p.id === "mcp:lab-mcp:findings").fix_with, /ui-dist\/findings\/index\.html/);
    assert.ok(out.widgets.plugins.every((p) => !("render" in p)), "render blocks stay out of the answer");
  });
}

for (const [name, declared] of [["declared", live.map((p) => p.id)], ["connector-bundled", []]]) {
  test(`${name} widgets: a source that cannot be read is never reported as passed`, async () => {
    const r = base(declared);
    r["GET /deploy/solutions/sol/connectors/lab-mcp/source"] = { status: 500, body: { error: "busy" } };
    const out = await verify(r);
    assert.equal(out.widgets.ok, false);
    assert.equal(out.widgets.plugins.filter((p) => p.problems.some((x) => /protocol check could not run/.test(x))).length, 3);
  });
}

for (const [name, declared] of [["declared", live.map((p) => p.id)], ["connector-bundled", []]]) {
  test(`${name} widgets: no authored source -> judged on the copy Core runs, and said so`, async () => {
    const r = base(declared);
    r["GET /deploy/solutions/sol/connectors/lab-mcp/deployed-source"] = r["GET /deploy/solutions/sol/connectors/lab-mcp/source"];
    r["GET /deploy/solutions/sol/connectors/lab-mcp/source"] = { status: 404, body: { ok: false, code: "AUTHORED_SOURCE_MISSING" } };
    const out = await verify(r);
    assert.equal(out.widgets.ok, false);
    assert.deepEqual(out.widgets.plugins.filter((p) => p.problems.length).map((p) => p.id), ["mcp:lab-mcp:findings"]);
    assert.match(out.widgets.plugins.find((p) => p.id === "mcp:lab-mcp:findings").fix_with, /ateam_recover_connector_source/);
    assert.match(out.widgets.judged_on_deployed_copy.join(" "), /lab-mcp/);
  });
  test(`${name} widgets: no authored source and no readable deployed copy -> could not run`, async () => {
    const r = base(declared);
    r["GET /deploy/solutions/sol/connectors/lab-mcp/source"] = { status: 404, body: { ok: false, code: "AUTHORED_SOURCE_MISSING" } };
    const out = await verify(r);
    assert.equal(out.widgets.ok, false);
    assert.equal(out.widgets.plugins.filter((p) => p.problems.some((x) => /could not run/.test(x))).length, 3);
  });
}

test("a platform connector's widget is not read at all", async () => {
  const r = base([]);
  r["GET /deploy/solutions/sol/ui-plugins"] = { body: { plugins: live.map((p) => ({ ...p, _owner: "platform" })) } };
  r["GET /deploy/solutions/sol/connectors/lab-mcp/source"] = { status: 500, body: { error: "must not be read" } };
  const out = await verify(r);
  assert.equal(out.widgets.ok, true);
  assert.ok(out.widgets.protocol_not_checked);
});
