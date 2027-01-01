// Runs A-Team MCP tools on DEV as the my-secretary workspace, the way any builder's agent does (stdio ateam-mcp, signed in with the workspace key).
// usage: node my-secretary-build/run.mjs <calls.json>   (from the ateam-mcp repo root, after npm ci)
// calls.json: [{ "name": "<label>", "tool": "ateam_x", "args": {...}, "argsFile": "path relative to my-secretary-build (JSON merged into args)" }]
// Each answer goes to my-secretary-build/out/<calls-name>/<n>-<label>.json. The key is read from KEY_FILE and never written anywhere.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import fs from "node:fs"; import path from "node:path";
const HERE = path.dirname(new URL(import.meta.url).pathname);
const KEY_FILE = process.env.KEY_FILE || `${process.env.HOME}/Projects/A-Team Core/.my-secretary-dev/key`;
const callsPath = path.resolve(process.argv[2]);
const calls = JSON.parse(fs.readFileSync(callsPath, "utf8"));
const outDir = path.join(process.env.OUT_DIR || path.join(HERE, "out"), path.basename(callsPath, ".json")); fs.mkdirSync(outDir, { recursive: true });
const key = fs.readFileSync(KEY_FILE, "utf8").trim();
const env = { ...process.env }; delete env.ADAS_API_KEY;
const transport = new StdioClientTransport({ command: process.execPath, args: [process.env.MCP_INDEX || path.join(HERE, "..", "src", "index.js")], env, stderr: "ignore" });
const client = new Client({ name: "my-secretary-build", version: "1.0.0" });
await client.connect(transport);
const text = (r) => (r.content || []).map((c) => c.text || "").join("\n");
const scrub = (s) => s.split(key).join("<key>");
const auth = await client.callTool({ name: "ateam_auth", arguments: { api_key: key, ...(process.env.AUTH_TENANT ? { tenant: process.env.AUTH_TENANT } : {}), ...(process.env.AUTH_URL ? { url: process.env.AUTH_URL } : {}) } }, undefined, { timeout: 120000 });
fs.writeFileSync(path.join(outDir, "00-auth.json"), scrub(text(auth)));
console.log("auth:", scrub(text(auth)).slice(0, 300));
let n = 1;
for (const c of calls) {
  let args = c.args || {};
  if (c.argsFile) args = { ...JSON.parse(fs.readFileSync(path.join(HERE, c.argsFile), "utf8")), ...args };
  const t = Date.now(); let out;
  try {
    for (let tries = 0; ; tries++) {
      const r = await client.callTool({ name: c.tool, arguments: args }, undefined, { timeout: 1_200_000, resetTimeoutOnProgress: true });
      out = (r.isError ? "ERROR\n" : "") + text(r);
      const m = /"status"\s*:\s*"running"[\s\S]*?"request_id"\s*:\s*"([^"]+)"|"request_id"\s*:\s*"([^"]+)"[\s\S]*?"status"\s*:\s*"running"/.exec(out);
      if (!m || tries > 20) break;
      args = { ...args, request_id: m[1] || m[2] }; await new Promise((ok) => setTimeout(ok, 5000));
    }
    // A chat answers a chain_id at once: wait for the chain, then read it whole.
    const cm = c.tool === "ateam_conversation" && /"chain_id"\s*:\s*"([^"]+)"/.exec(out);
    if (cm) {
      const chain_id = cm[1]; let st = "";
      for (let i = 0; i < 120; i++) {
        await new Promise((ok) => setTimeout(ok, 3000));
        st = text(await client.callTool({ name: "ateam_chain_status", arguments: { chain_id } }, undefined, { timeout: 120000 }));
        if (/"chain_done"\s*:\s*true/.test(st)) break;
      }
      const full = text(await client.callTool({ name: "ateam_get_chain", arguments: { chain_id } }, undefined, { timeout: 120000 }));
      out = out + "\n=== STATUS ===\n" + st + "\n=== CHAIN ===\n" + full;
    }
  }
  catch (e) { out = "THROWN " + e.message; }
  out = scrub(out);
  const f = path.join(outDir, `${String(n++).padStart(2, "0")}-${c.name || c.tool}.json`);
  fs.writeFileSync(f, out);
  console.log(`${path.basename(f)}: ${Math.round((Date.now() - t) / 1000)}s ${out.length} chars: ${out.slice(0, 200).replace(/\s+/g, " ")}`);
}
await client.close();
