/**
 * Shared MCP server factory — used by both stdio and HTTP transports.
 *
 * Each server instance is bound to a sessionId so that tool handlers
 * can resolve per-session credentials (set via the ateam_auth tool).
 */

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { tools, listedTools, handleToolCall, MCP_VERSION, openingFor } from "./tools.js";
import { runToolCall, takeBuildArg, watchWorkspace } from "./api.js";

/**
 * The MCP `instructions` for a session, built when its server is created: on
 * HTTP after the bearer or the platform secret seeded the session (http.js
 * seedCredentials runs before createServer), so a browser-authorized session
 * is told its workspace at connect. It OPENS with where the session is and how
 * to move, for the transport this server is built for (tools.js openingFor —
 * the same text ateam_bootstrap opens with); ateam_bootstrap restates it for
 * the moment it is called.
 */
function serverInstructions(sessionId, transport) {
  return [
    openingFor(sessionId, { transport }),
    [
      "You are connected to A-Team MCP — an AI Team Solution Platform.",
      "IMPORTANT: On first user message, ALWAYS call the ateam_bootstrap tool before responding.",
      "Use its structured output to introduce the platform, explain core concepts, and ask discovery questions.",
      "Do NOT improvise an introduction from tool names. The bootstrap tool contains the canonical onboarding narrative.",
    ].join(" "),
  ].join("\n\n");
}

/**
 * @param {string} sessionId — identifier for credential isolation.
 *   HTTP transport passes the MCP session UUID; stdio uses "stdio".
 * @param {{ transport?: "stdio" | "http" }} [opts] — the transport this server
 *   is connected to, stated by its caller (src/index.js, src/http.js). Every
 *   tool call carries it (api.js callTransport). Not derived from sessionId: an
 *   HTTP client chooses its own session id, "stdio" included.
 */
export function createServer(sessionId = "stdio", { transport = null } = {}) {
  const server = new Server(
    // Read the REAL version from package.json. This was hardcoded "0.3.0" while
    // the package shipped 0.4.x — so the MCP handshake advertised a version that
    // had been wrong for dozens of releases, and "which build am I talking to?"
    // could not be answered from the protocol at all.
    {
      name: "ateam-mcp",
      version: MCP_VERSION,
      title: "A-Team",
      // The A-Team logo, the same file the registry listing (server.json) uses. Clients that show a server icon read it here.
      icons: [{ src: "https://raw.githubusercontent.com/ariekogan/ateam-mcp/main/assets/icon.png", mimeType: "image/png", sizes: ["256x256"] }],
    },
    {
      capabilities: { tools: { listChanged: true } },
      instructions: serverInstructions(sessionId, transport),
    }
  );

  // Only advertise core tools — advanced tools are still callable but not listed.
  // This reduces cognitive load from 23+ tools to ~11 in the tool surface.
  //
  // While this session has a workspace open, the tools that write `dev` by the
  // old route are left out (listedTools), and a client that honours
  // notifications/tools/list_changed is told when that changes. One that does
  // not is still refused in the call itself (handleToolCall).
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: await listedTools(sessionId) }));
  const unwatch = watchWorkspace(sessionId, () => {
    // Before a transport is connected there is nobody to tell.
    Promise.resolve(server.sendToolListChanged()).catch(() => {});
  });
  const onclose = server.onclose;
  server.onclose = () => { unwatch(); onclose?.(); };

  // Every call runs as its session was when the call ARRIVED: a sign-in by
  // another call on the same session (ateam-proxy-mcp shares one session among
  // tenants) must not reach the requests this call has yet to make. See
  // runToolCall in api.js.
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name } = request.params;
    const { args, build } = takeBuildArg(request.params.arguments);
    return runToolCall(sessionId, () => handleToolCall(name, args, sessionId), { transport, build });
  });

  return server;
}
