// ateam_get_execution_logs with a job_id: a record too big for one answer is
// read WHOLE, in pieces, never cut.
//
// Before: the detail went through formatResult's 50 000-character cap and came
// back "Response truncated from 57,027 chars" (prod, AGL, job_6q3mu7rw,
// 2026-12-12); one planner prompt alone is ~42 000 characters.
// Behavioural: the real dispatcher against a local server playing the Builder.
// Run: node --test test/job-record-pieces.test.mjs
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { setSessionCredentials } from "../src/api.js";
import { handleToolCall } from "../src/tools.js";

const SID = "sess-job-record";
let reply = null;
let lastUrl = null;
let server;

before(async () => {
  server = createServer((req, res) => {
    lastUrl = req.url;
    req.on("data", () => {});
    req.on("end", () => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(reply));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  setSessionCredentials(SID, {
    apiKey: "adas_tenanta_00000000000000000000000000000000",
    apiUrl: `http://127.0.0.1:${server.address().port}`,
    explicit: true,
  });
});
after(() => server.close());

const call = async (args) => {
  const res = await handleToolCall("ateam_get_execution_logs", { solution_id: "sol", job_id: "job_big", ...args }, SID);
  const text = res.content[0].text;
  assert.doesNotMatch(text, /Response truncated/, "no answer is cut");
  assert.ok(text.length <= 50_000, `an answer fits the cap (${text.length})`);
  return JSON.parse(text);
};

// A prompt full of what escaping grows: quotes, backslashes, newlines, Hebrew, emoji.
const prompt = (n) => `# Planner turn ${n}\n` + `"quoted" \\path\\ line\nשלום 🙂 `.repeat(1400);
const shared = { execution: { toolHistory: [{ tool: "x", args: { q: "a".repeat(9000) }, result: { ok: true } }] }, scratchpads: [], contextBlocks: [], finalization: null, logs: [] };
const BIG = {
  ok: true, success: true,
  data: {
    job: { id: "job_big", totalIterations: 3, record: { complete: true, turns: 3, plannerCalls: 3, missing: [] } },
    iterations: [1, 2, 3].map((i) => ({ id: `job_big_iter_${i}`, index: i, plannerIter: i - 1, planner: { prompt: prompt(i), plan: [], reasoning: `answer ${i}` }, ...shared })),
  },
};

const readWhole = async (part) => {
  let offset = 0, text = "", sha = null, total = null, pieces = 0;
  while (offset !== null) {
    const p = await call({ part, offset });
    assert.equal(p.ok, true);
    text += p.text; sha = p.sha256; total = p.total_chars; offset = p.next_offset; pieces++;
    assert.ok(pieces < 50, "pieces end");
  }
  assert.equal(text.length, total);
  assert.equal(createHash("sha256").update(text, "utf8").digest("hex"), sha, "the SHA-256 matches");
  return { value: JSON.parse(text), pieces };
};

test("a small detail comes back as it always did", async () => {
  reply = { ok: true, success: true, data: { job: { id: "job_big", totalIterations: 1 }, iterations: [{ index: 1, planner: { prompt: "p" } }] } };
  const out = await call({});
  assert.equal(out.data.iterations[0].planner.prompt, "p");
});

test("a big detail is an index of its parts, each with size and SHA-256", async () => {
  reply = BIG;
  const out = await call({});
  assert.equal(out.scope, "job_record_index");
  assert.deepEqual(out.parts.map((p) => p.part), ["job", "turn:1", "turn:2", "turn:3", "execution", "scratchpads", "contextBlocks", "finalization", "logs"]);
  assert.equal(out.whole.part, "all");
  assert.equal(out.whole.chars, JSON.stringify(BIG).length);
  assert.match(out._note, /execution, scratchpads, contextBlocks, finalization, logs: the same in every turn/);
});

test("every turn reads back whole, exactly, in pieces under the cap", async () => {
  reply = BIG;
  for (const i of [1, 2, 3]) {
    const { value, pieces } = await readWhole(`turn:${i}`);
    assert.ok(pieces >= 2, "a 42k-char prompt with escapes takes more than one piece");
    assert.equal(value.planner.prompt, prompt(i));
    assert.equal("execution" in value, false, "job-level views are not repeated in a turn");
  }
  const { value: execution } = await readWhole("execution");
  assert.deepEqual(execution, shared.execution);
});

test("part all is Core's whole answer exactly as sent", async () => {
  reply = BIG;
  const { value } = await readWhole("all");
  assert.deepEqual(value, BIG);
});

test("an unknown part or a bad offset is named, not guessed", async () => {
  reply = BIG;
  const bad = await call({ part: "turn:9" });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /No part "turn:9".*turn:N for N in 1-3/);
  for (const offset of [10_000_000, -1, 1.5, "abc"]) {
    const off = await call({ part: "job", offset });
    assert.equal(off.ok, false, `offset ${offset} refused`);
  }
});

test("part without job_id is refused with the reason", async () => {
  const res = await handleToolCall("ateam_get_execution_logs", { solution_id: "sol", chain_id: "job_c", part: "all" }, SID);
  const out = JSON.parse(res.content[0].text);
  assert.equal(out.ok, false);
  assert.match(out.error, /pass job_id/);
});

test("a view that differs per turn stays inside each turn (Core sends each turn its own tool calls)", async () => {
  const its = BIG.data.iterations.map((it, i) => ({ ...it, execution: { steps: [{ tool: `t${i}` }] } }));
  reply = { ...BIG, data: { ...BIG.data, iterations: its } };
  const out = await call({});
  assert.equal(out.parts.some((p) => p.part === "execution"), false);
  const { value } = await readWhole("turn:2");
  assert.deepEqual(value.execution, { steps: [{ tool: "t1" }] });
});

test("the index always fits: a huge job record is part \"job\", not inlined", async () => {
  const job = { id: "job_big", status: "completed", totalIterations: 1, result: "r".repeat(60_000),
    record: { complete: false, turns: 1, plannerCalls: 1, missing: Array.from({ length: 40 }, (_, i) => `Turn ${i}: nothing logged.`) } };
  reply = { ok: true, success: true, data: { job, iterations: [{ index: 1, planner: { prompt: "p".repeat(10_000) } }] } };
  const out = await call({});
  assert.equal(out.scope, "job_record_index");
  assert.equal("result" in out.job, false);
  assert.equal(out.job.record.missing.length, 10);
  assert.equal(out.job.record.missing_more, 30);
  const { value } = await readWhole("job");
  assert.deepEqual(value, job);
});

test("the index always fits: thousands of turns are listed as numbers", async () => {
  const iterations = Array.from({ length: 3000 }, (_, i) => ({ index: i + 1, planner: { prompt: `p${i}` } }));
  reply = { ok: true, success: true, data: { job: { id: "job_big" }, iterations } };
  const out = await call({});
  assert.equal(out.turns.length, 3000);
  const { value } = await readWhole("turn:2999");
  assert.equal(value.planner.prompt, "p2998");
});

// ── The coding agent's runs (AI Genome Lab G2): asked with include_agent, one part per run ──
const RUN = {
  runId: "ar_1", engine: "anthropic_agent", model: "claude-test", outcome: "max_turns", complete: false,
  missing: ["No end row: the run is still going, or the server stopped during it."],
  head: { kind: "run", system: "S", tools: ["Read"], prompt: "build it" },
  rows: Array.from({ length: 40 }, (_, i) => ({ kind: "message", seq: i + 1, type: i % 2 ? "user" : "assistant", message: { content: prompt(i).slice(0, 4000) } })),
};
const WITH_AGENT = { ...BIG, data: { ...BIG.data, agentRuns: [RUN] } };
const includeOf = () => new URL(lastUrl, "http://x").searchParams.get("include");

test("include_agent asks for the runs; without it nothing changes; an agent part asks for them by itself", async () => {
  reply = BIG;
  await call({});
  assert.equal(includeOf(), null, "not asked unless wanted");
  reply = WITH_AGENT;
  const out = await call({ include_agent: true });
  assert.equal(includeOf(), "agent");
  assert.equal(out.scope, "job_record_index");
  assert.deepEqual(out.agent_runs, [{ part: "agent:1", engine: "anthropic_agent", model: "claude-test", outcome: "max_turns", complete: false, rows: 40, missing: RUN.missing }]);
  assert.ok(out.parts.some((p) => p.part === "agent:1"));
  assert.match(out._note, /"agent:N" is the coding agent's run N/);
  const { value } = await readWhole("agent:1");
  assert.equal(includeOf(), "agent", "reading an agent part asks Core for the runs even without include_agent");
  assert.deepEqual(value, RUN, "the run reads back whole");
});

test("a record Core could not read is said so everywhere, never shown as no runs", async () => {
  reply = { ...BIG, data: { ...BIG.data, agentRuns: null } };
  const out = await call({ include_agent: true });
  assert.match(out.agent_runs.unread, /could not read/);
  const piece = await call({ part: "agent:1" });
  assert.equal(piece.ok, false);
  assert.match(piece.error, /could not read the agent record/, "not \"No part\"");
  reply = { ok: true, success: true, data: { job: { id: "job_big" }, iterations: [{ index: 1 }], agentRuns: null } };
  const small = await call({ include_agent: true });
  assert.match(small.agent_runs_unread, /could not read/, "a small answer says it too");
  reply = { ...BIG, data: { ...BIG.data, agentRuns: null } };
  const all = await call({ part: "all", include_agent: true });
  assert.equal(all.ok, true);
  assert.match(all.agent_runs_unread, /could not read/, "part all says it too");
});

test("the index always fits: a thousand agent runs are listed as a count", async () => {
  const runs = Array.from({ length: 1000 }, (_, i) => ({ runId: `ar_${i}`, engine: "anthropic_agent", outcome: "ok", complete: true, missing: [], rows: [{ kind: "message", seq: 1 }] }));
  reply = { ...BIG, data: { ...BIG.data, agentRuns: runs } };
  const out = await call({ include_agent: true });
  assert.equal(out.agent_runs.count, 1000);
  assert.equal(out.parts.some((p) => p.part.startsWith("agent:")), false);
  const { value } = await readWhole("agent:1000");
  assert.equal(value.runId, "ar_999");
});

test("the index always fits: thousands of turns AND a thousand agent runs; a turn not logged is never offered", async () => {
  const iterations = Array.from({ length: 4940 }, (_, i) => ({ index: i + 1, planner: { prompt: `p${i}` } })).filter((it) => it.index !== 2500);
  const runs = Array.from({ length: 1000 }, (_, i) => ({ runId: `ar_${i}`, complete: true, missing: [], rows: [] }));
  reply = { ok: true, success: true, data: { job: { id: "job_big" }, iterations, agentRuns: runs } };
  const out = await call({ include_agent: true });
  assert.equal(out.agent_runs.count, 1000);
  assert.deepEqual(out.turns, { count: 4939, ranges: ["1-2499", "2501-4940"] });
  const { value } = await readWhole("turn:4940");
  assert.equal(value.planner.prompt, "p4939");
  const gone = await call({ part: "turn:2500" });
  assert.match(gone.error, /No part "turn:2500".*turn:N for N in 1-2499, 2501-4940; agent:N for N in 1-1000/);
});

test("the index says which model answered (G4): the counts and at most 10 notes", async () => {
  const notes = Array.from({ length: 12 }, (_, i) => `Turn ${i + 1}: asked a, the server says b answered.`);
  const job = { id: "job_big", totalIterations: 3, record: { complete: true, turns: 3, plannerCalls: 3, missing: [],
    models: { receipts: 12, servedAsAsked: 0, otherModel: 12, unproven: 0, fallbacks: 0, notes } } };
  reply = { ...BIG, data: { ...BIG.data, job } };
  const out = await call({});
  assert.deepEqual(out.job.record.models, { receipts: 12, servedAsAsked: 0, otherModel: 12, unproven: 0, fallbacks: 0, notes: notes.slice(0, 10), notes_more: 2 });
  assert.match(out._note, /which model answered/);
});

test("an older Core that sends no models: the note does not promise them", async () => {
  const job = { id: "job_big", totalIterations: 3, record: { complete: true, turns: 3, plannerCalls: 3, missing: [] } };
  reply = { ...BIG, data: { ...BIG.data, job } };
  const out = await call({});
  assert.equal(out.job.record.models, undefined);
  assert.doesNotMatch(out._note, /which model answered|modelCall/);
});

test("huge notes and missing items never push the index past one answer", async () => {
  const long = "x".repeat(20_000);
  const job = { id: "job_big", totalIterations: 3, record: { complete: false, turns: 3, plannerCalls: 3,
    missing: Array.from({ length: 40 }, () => long),
    models: { receipts: 12, servedAsAsked: 0, otherModel: 12, unproven: 0, fallbacks: 0, notes: Array.from({ length: 40 }, () => long) } } };
  reply = { ...BIG, data: { ...BIG.data, job } };
  const out = await call({});
  assert.equal(out.scope, "job_record_index");
  assert.ok(JSON.stringify(out, null, 2).length <= 45_000);
  assert.equal(out.job.record.models.receipts, 12, "the counts stay");
});
