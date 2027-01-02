/**
 * EVERY TOOL THIS SERVER LISTS, with what a person needs to know about it. Served at GET /catalog (http.js) to the
 * platform only. Derived from the tools themselves: nothing here is written by hand, so a new tool is in it at once.
 */
import { coreTools } from "./tools.js";
import { PUBLIC_TOOLS } from "./publicTools.js";

export function toolCatalog() {
  return coreTools.map((t) => ({
    name: t.name,
    description: t.description || "",
    inputSchema: t.inputSchema || { type: "object", properties: {} },
    annotations: t.annotations || {},
    needsSignIn: !PUBLIC_TOOLS.has(t.name),
  }));
}
