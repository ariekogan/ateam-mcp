// The widget check judges each widget on ITS OWN page (src/tools.js _widgetPages), never on
// every page of its connector: AGL 2026-12-11, a message sent by one page was blamed on two
// other pages of the same connector, and the page that sent it was left out.
import { test } from "node:test";
import assert from "node:assert/strict";
import { _widgetPages, _widgetProtocolProblems } from "../src/tools.js";

const page = (path, content = "") => ({ path, content });
const bad = `<script>parent.postMessage({ source: "adas-plugin", message: { type: "no-such-type", payload: {} } }, "*")</script>`;
const good = `<script>parent.postMessage({ source: "adas-plugin", message: { type: "open-side-chat", payload: { title: "x" } } }, "*")</script>`;
const files = [
  page("connectors/lab-mcp/ui-dist/today/index.html", good),
  page("connectors/lab-mcp/ui-dist/setup/index.html", ""),
  page("connectors/lab-mcp/ui-dist/findings/index.html", bad),
  page("connectors/lab-mcp/server.js", bad),
];

test("each widget gets its own folder's page", () => {
  const w = ["today", "setup", "findings"].map((f) => ({ id: `mcp:lab-mcp:${f}` }));
  const m = _widgetPages(w, files);
  const flagged = w.filter((x) => _widgetProtocolProblems(m.get(x.id).map((f) => f.content).join("\n")).length).map((x) => x.id);
  assert.deepEqual(flagged, ["mcp:lab-mcp:findings"]);
});

test("the render block's page wins over the folder", () => {
  const w = [{ id: "mcp:lab-mcp:today", render: { mode: "iframe", iframeUrl: "/ui/findings/index.html?x=1" } }];
  assert.deepEqual(_widgetPages(w, files).get("mcp:lab-mcp:today").map((f) => f.path), ["connectors/lab-mcp/ui-dist/findings/index.html"]);
  const nested = [{ id: "mcp:lab-mcp:x", render: { iframe: { iframeUrl: "/setup/index.html" } } }];
  assert.deepEqual(_widgetPages(nested, files).get("mcp:lab-mcp:x").map((f) => f.path), ["connectors/lab-mcp/ui-dist/setup/index.html"]);
});

test("a widget whose page is not found is not blamed for other pages", () => {
  const w = [{ id: "mcp:lab-mcp:today" }, { id: "mcp:lab-mcp:rn", render: { reactNative: { component: "X" } } },
    { id: "mcp:lab-mcp:ext", render: { iframeUrl: "https://example.com/p.html" } }];
  const m = _widgetPages(w, files);
  assert.deepEqual(m.get("mcp:lab-mcp:today").map((f) => f.path), ["connectors/lab-mcp/ui-dist/today/index.html"]);
  assert.deepEqual(m.get("mcp:lab-mcp:rn"), []);
  assert.deepEqual(m.get("mcp:lab-mcp:ext"), []);
});

test("a widget that names a page owns only that page, never its folder's", () => {
  const w = [{ id: "mcp:lab-mcp:findings", render: { iframeUrl: "https://example.com/p.html" } },
    { id: "mcp:lab-mcp:setup", render: { iframeUrl: "/ui/setup/missing.html" } }, { id: "mcp:lab-mcp:today", render: { iframeUrl: "//cdn.example.com/x.html" } }];
  const m = _widgetPages(w, files);
  for (const x of w) assert.deepEqual(m.get(x.id), [], x.id);
  assert.equal(m.unowned.length, 3, "their folders' pages are judged as pages");
});

test("open-side-chat is a message the host acts on", () => {
  assert.deepEqual(_widgetProtocolProblems(good), []);
});

test("a page no declared widget owns is still handed back to be judged", () => {
  const m = _widgetPages([{ id: "mcp:lab-mcp:today" }, { id: "mcp:lab-mcp:gone" }], files);
  assert.deepEqual(m.unowned.map((f) => f.path).sort(),
    ["connectors/lab-mcp/ui-dist/findings/index.html", "connectors/lab-mcp/ui-dist/setup/index.html"]);
});

test("a phone-only widget owns no page, even an old page left in its folder", () => {
  for (const render of [{ mode: "react-native", reactNative: { component: "Findings" } }, { reactNative: { component: "Findings" } }]) {
    const m = _widgetPages([{ id: "mcp:lab-mcp:findings", render }], files);
    assert.deepEqual(m.get("mcp:lab-mcp:findings"), []);
    assert.ok(m.unowned.some((f) => f.path.endsWith("findings/index.html")), "the old page is judged as a page");
  }
  // A widget with both renders still owns the page it names.
  const both = [{ id: "mcp:lab-mcp:findings", render: { mode: "iframe", iframeUrl: "/ui/findings/index.html", reactNative: { component: "F" } } }];
  assert.equal(_widgetPages(both, files).get("mcp:lab-mcp:findings").length, 1);
});

test("the address Core serves, /mcp-ui/<connector>/<path>?signature, is the widget's page; another connector's is not", () => {
  const w = [{ id: "mcp:lab-mcp:a", render: { mode: "iframe", iframeUrl: "/mcp-ui/lab-mcp/findings/index.html?t=x&sig=y" } },
    { id: "mcp:lab-mcp:b", render: { mode: "iframe", iframeUrl: "/mcp-ui/other-mcp/today/index.html?sig=y" } }];
  const m = _widgetPages(w, files);
  assert.deepEqual(m.get("mcp:lab-mcp:a").map((f) => f.path), ["connectors/lab-mcp/ui-dist/findings/index.html"]);
  assert.deepEqual(m.get("mcp:lab-mcp:b"), []);
});
