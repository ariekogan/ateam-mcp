// THE BUILD A CALL BELONGS TO reaches the Builder as x-adas-build, and only when Core itself named it.
// Core names the build of its own job's A-Team tool call (`_adas_build`, ai-dev-assistant apps/backend/utils/callerContext.js
// BUILD_ARG); without it the builder's tool calls held the test version as "direct" and the same build's next save was refused.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bindSessionPlatform, bindSessionBearer, setSessionCredentials, runToolCall, takeBuildArg, get } from "../src/api.js";

const KEY = "adas_acme_77777777777777777777777777777777";
const seen = [];
globalThis.fetch = async (url, init = {}) => {
  seen.push(Object.fromEntries(Object.entries(init.headers || {}).map(([k, v]) => [k.toLowerCase(), v])));
  return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
};
const sent = async (sid, args) => {
  const { build } = takeBuildArg(args);
  seen.length = 0;
  await runToolCall(sid, () => get("/api/health", sid), { transport: "http", build });
  return seen.at(-1)?.["x-adas-build"] ?? null;
};

test("takeBuildArg: takes the argument out, keeps the rest", () => {
  assert.deepEqual(takeBuildArg({ a: 1, _adas_build: "build:x" }), { args: { a: 1 }, build: "build:x" });
  assert.deepEqual(takeBuildArg({ a: 1 }), { args: { a: 1 }, build: null });
  assert.deepEqual(takeBuildArg(undefined), { args: undefined, build: null });
});

test("Core's own session (the platform principal): the build goes to the Builder", async () => {
  bindSessionPlatform("plat-1");
  setSessionCredentials("plat-1", { tenant: "acme", apiKey: KEY });
  assert.equal(await sent("plat-1", { _adas_build: "build:job_abc" }), "build:job_abc");
  assert.equal(await sent("plat-1", {}), null, "no build named, none sent");
  assert.equal(await sent("plat-1", { _adas_build: "admin:x" }), null, "only a build: name");
  assert.equal(await sent("plat-1", { _adas_build: "build:a b" }), null);
});

test("Core's own session signed in with a master key: the build goes too", async () => {
  bindSessionPlatform("plat-m");
  setSessionCredentials("plat-m", { tenant: "acme", masterKey: "made-up-master" });
  assert.equal(await sent("plat-m", { _adas_build: "build:job_m" }), "build:job_m");
  assert.equal(await sent("plat-m", {}), null);
});

test("anyone else's session: a build it names is ignored", async () => {
  bindSessionBearer("user-1", "some-bearer");
  setSessionCredentials("user-1", { tenant: "acme", apiKey: KEY });
  assert.equal(await sent("user-1", { _adas_build: "build:job_abc" }), null);
  setSessionCredentials("anon-1", { tenant: "acme", apiKey: KEY });
  assert.equal(await sent("anon-1", { _adas_build: "build:job_abc" }), null);
});

test("outside a tool call nothing is sent", async () => {
  seen.length = 0;
  await get("/api/health", "plat-1");
  assert.equal(seen.at(-1)?.["x-adas-build"], undefined);
});
