// GET /catalog: EVERY listed tool, for the platform only. SysAdmin's A-Team MCP screen draws it, so a tool added here shows
// there with nothing to keep by hand (that screen had its own list: 12 tools while this server had 75).
//
// Boots the real HTTP transport. Run: node --test test/catalog.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";

process.env.CORE_MCP_SECRET = "catalog-test-secret";
const port = await new Promise((resolve, reject) => {
  const srv = net.createServer();
  srv.on("error", reject);
  srv.listen(0, "127.0.0.1", () => { const p = srv.address().port; srv.close(() => resolve(p)); });
});
const { startHttpServer } = await import("../src/http.js");
const { coreTools, MCP_VERSION } = await import("../src/tools.js");
const { PUBLIC_TOOLS } = await import("../src/publicTools.js");
startHttpServer(port);
await new Promise((r) => setTimeout(r, 300));
const get = (headers) => fetch(`http://127.0.0.1:${port}/catalog`, { headers });

test("the platform gets every listed tool, the workspace tools too", async () => {
  const r = await get({ "x-adas-token": "catalog-test-secret" });
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.equal(body.version, MCP_VERSION);
  assert.deepEqual(body.tools.map((t) => t.name), coreTools.map((t) => t.name));
  assert.ok(body.tools.some((t) => t.name === "ateam_workspace_open"), "tools/list hides it from a platform session");
  for (const t of body.tools) {
    assert.ok(t.description && t.inputSchema && Object.keys(t.annotations).length, t.name);
    assert.equal(t.needsSignIn, !PUBLIC_TOOLS.has(t.name), t.name);
  }
});

test("nobody else does", async () => {
  assert.equal((await get({})).status, 401);
  assert.equal((await get({ "x-adas-token": "wrong" })).status, 401);
  assert.equal((await get({ authorization: "Bearer anything" })).status, 401);
});

test.after(() => setTimeout(() => process.exit(process.exitCode || 0), 50));
