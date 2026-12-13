// src/jobRecord.js
//
// ONE JOB'S WHOLE RECORD, IN PIECES THAT FIT.
//
// ateam_get_execution_logs with a job_id returns Core's job detail: the job,
// and per planner turn the planner's prompt and answer, plus job-level views
// (the job's whole tool history, its scratchpads, …) that Core repeats inside
// every turn. One planner prompt is often 40 000+ characters, so a real run's
// detail is far over this server's 50 000-character answer cap, and
// formatResult cut it: "Response truncated from 57,027 chars" (prod, AGL,
// job_6q3mu7rw, 2026-12-12). Nobody could read a run whole.
//
// So a detail that does not fit is answered with an INDEX of its parts, each
// with its size and SHA-256; and any part (or the whole detail, part "all") is
// read in pieces by `offset`. Concatenate the pieces' `text`, check the
// SHA-256, JSON.parse: that is the part, exactly as Core sent it. Read-only;
// the same request as before (same person and workspace checks), cut here
// instead of losing the end.

import { createHash } from "node:crypto";

/** A piece's text stays well under the 50 000 cap after JSON escaping. */
const PIECE_BUDGET = 40_000;
/** The answer for a detail that fits is the detail itself (as before). */
export const FITS = 45_000;

/** The job-level views Core repeats inside every turn: one part each, sent once. */
const JOB_LEVEL = ["execution", "scratchpads", "contextBlocks", "finalization", "logs"];

const sha256 = (text) => createHash("sha256").update(text, "utf8").digest("hex");

/**
 * The views that are the same in every turn of this answer: each is sent once,
 * as its own part. A view that differs between turns (Core sends each turn its
 * own tool calls in "execution") stays inside each turn.
 */
export function sharedViews(detail) {
  const its = detail?.data?.iterations || [];
  if (its.length === 0) return [];
  return JOB_LEVEL.filter((k) => k in (its[0] || {}) && its.every((it) => JSON.stringify(it?.[k]) === JSON.stringify(its[0][k])));
}

/** The detail's parts, in reading order: name -> value. */
export function jobRecordParts(detail) {
  const data = detail?.data || {};
  const iterations = Array.isArray(data.iterations) ? data.iterations : [];
  const shared = sharedViews(detail);
  const parts = new Map();
  parts.set("job", data.job ?? null);
  for (const it of iterations) {
    const turn = {};
    for (const [k, v] of Object.entries(it || {})) if (!shared.includes(k)) turn[k] = v;
    parts.set(`turn:${it?.index}`, turn);
  }
  const first = iterations[0] || {};
  for (const k of shared) parts.set(k, first[k]);
  // The coding agent's runs (asked with include_agent): one part per run, "agent:1" first.
  const runs = Array.isArray(data.agentRuns) ? data.agentRuns : [];
  runs.forEach((run, i) => parts.set(`agent:${i + 1}`, run));
  return parts;
}

/** A line per agent run: what it was and whether its record is whole (the run itself is part "agent:N"). */
function agentSummary(detail) {
  const runs = detail?.data?.agentRuns;
  if (runs === null) return { unread: AGENT_UNREAD };
  if (!Array.isArray(runs)) return null;
  return runs.map((r, i) => {
    const missing = Array.isArray(r?.missing) ? r.missing : [];
    return { part: `agent:${i + 1}`, engine: r?.engine ?? null, model: r?.model ?? null, outcome: r?.outcome ?? null,
      complete: r?.complete ?? null, rows: Array.isArray(r?.rows) ? r.rows.length : null,
      missing: missing.slice(0, 5), ...(missing.length > 5 ? { missing_more: missing.length - 5 } : {}) };
  });
}

/** Whole numbers as their runs, in order: [1,2,3,5] -> ["1-3", "5"]. */
export function numberRanges(nums) {
  const sorted = [...new Set(nums.filter(Number.isInteger))].sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i < sorted.length; i++) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++;
    out.push(i === j ? String(sorted[i]) : `${sorted[i]}-${sorted[j]}`);
    i = j;
  }
  return out;
}

/** The part names for an error: turns as ranges, so the list stays short however many turns there are. */
function partNames(parts) {
  const names = [...parts.keys()];
  const turns = names.filter((n) => n.startsWith("turn:")).map((n) => Number(n.slice(5)));
  const agents = names.filter((n) => n.startsWith("agent:")).map((n) => Number(n.slice(6)));
  const rest = names.filter((n) => !n.startsWith("turn:") && !n.startsWith("agent:"));
  return ["all", ...rest,
    ...(turns.length ? [`turn:N for N in ${numberRanges(turns).join(", ")}`] : []),
    ...(agents.length ? [`agent:N for N in ${numberRanges(agents).join(", ")}`] : [])].join("; ");
}

/** Which model answered each planner call (Core's job.record.models, G4): the counts, and at most 10 of its notes. */
function modelsSummary(m) {
  if (!m || typeof m !== "object") return m ?? null;
  const notes = Array.isArray(m.notes) ? m.notes : [];
  return { receipts: m.receipts, servedAsAsked: m.servedAsAsked, otherModel: m.otherModel, unproven: m.unproven, fallbacks: m.fallbacks,
    notes: notes.slice(0, 10).map((n) => clip(n, 300)), ...(notes.length > 10 ? { notes_more: notes.length - 10 } : {}) };
}

const clip = (v, n) => { const t = typeof v === "string" ? v : JSON.stringify(v); return t.length > n ? `${t.slice(0, n)}…` : t; };

/** A few words about the job, never its whole record (that is part "job"). */
function jobSummary(job) {
  if (!job || typeof job !== "object") return null;
  const r = job.record && typeof job.record === "object" ? job.record : null;
  const missing = Array.isArray(r?.missing) ? r.missing : [];
  return {
    id: job.id ?? null,
    status: job.status ?? null,
    totalIterations: job.totalIterations ?? null,
    ...(r ? { record: { complete: r.complete, turns: r.turns, plannerCalls: r.plannerCalls,
      missing: missing.slice(0, 10).map((m) => clip(m, 300)), ...(missing.length > 10 ? { missing_more: missing.length - 10 } : {}),
      ...(r.models !== undefined ? { models: modelsSummary(r.models) } : {}) } } : {}),
  };
}

/**
 * The index answered for a detail too big for one answer. It always fits one
 * answer: the job's whole record is part "job", not inlined here, and when
 * the part list itself is long it drops per-part SHA-256 (each piece carries
 * its part's), then lists the turns as numbers only.
 */
export function jobRecordIndex(detail, jobId) {
  const whole = JSON.stringify(detail);
  const parts = jobRecordParts(detail);
  const shared = sharedViews(detail);
  const listed = [...parts].map(([part, value]) => {
    const text = JSON.stringify(value);
    return { part, chars: text.length, sha256: sha256(text) };
  });
  const index = {
    ok: true,
    scope: "job_record_index",
    job_id: jobId,
    job: jobSummary(detail?.data?.job),
    whole: { part: "all", chars: whole.length, sha256: sha256(whole) },
    ...(agentSummary(detail) ? { agent_runs: agentSummary(detail) } : {}),
    parts: listed,
    _note:
      `This job's record is ${whole.length.toLocaleString()} characters, more than one answer holds, so it comes in parts. ` +
      `Read a part with part:"<name>" (and offset from the previous piece's next_offset until it is null); concatenate the pieces' text, ` +
      `check sha256 (each piece carries its part's), then JSON.parse. part:"all" is Core's whole answer exactly as sent; part:"job" is the job's ` +
      `whole record (job.record says whether the planner record is whole and what is missing` +
      (detail?.data?.job?.record?.models !== undefined
        ? `; job.record.models which model answered each planner call: each turn's modelCall is that call's receipt: its id, the model asked, ` +
          `the server's own answer id and model, and any fallback`
        : "") +
      `). "turn:N" is planner turn N (its prompt and answer; ` +
      `plannerCalls when a turn asked the planner more than once). ` +
      (Array.isArray(detail?.data?.agentRuns) && detail.data.agentRuns.length
        ? `"agent:N" is the coding agent's run N, recorded whole: its first row (system prompt, tools, task), then each model call (input as sent, ` +
          `"delta" = only the items added since the previous call's input, from item "from"; output; usage) or each SDK message in order, ` +
          `tool results included, and how it ended (agent_runs says whether each run's record is whole and what is missing; ` +
          `part:"all" holds the runs only when include_agent:true is passed with it again). `
        : "") +
      (shared.length ? `${shared.join(", ")}: the same in every turn of Core's answer, so here each is one part, not repeated in the turns. ` : "") +
      `A job still running can change between two pieces: if the SHA-256 does not match, read the part again from offset 0.`,
  };
  const fits = () => JSON.stringify(index, null, 2).length <= FITS;
  if (!fits()) index.parts = listed.map(({ part, chars }) => ({ part, chars }));
  if (!fits()) {
    const turns = listed.filter((p) => p.part.startsWith("turn:")).map((p) => Number(p.part.slice(5)));
    index.parts = listed.filter((p) => !p.part.startsWith("turn:")).map(({ part, chars }) => ({ part, chars }));
    index.turns = turns;
    index._note += ` The turns are many, so they are listed as numbers in "turns": read turn N as part:"turn:N".`;
  }
  if (!fits() && Array.isArray(index.agent_runs)) {
    // Many agent runs: their parts are listed as a count too (read run N as part "agent:N").
    index.parts = index.parts.filter((p) => !p.part.startsWith("agent:"));
    index.agent_runs = { count: index.agent_runs.length, note: "Many agent runs: read run N (1 to count) as part:\"agent:N\"; each says whether its record is whole." };
  }
  if (!fits() && Array.isArray(index.turns)) {
    // Still too long: the turn numbers become their runs ("1-2499", "2501-4940"): exact, so a turn not logged is never offered.
    index.turns = { count: index.turns.length, ranges: numberRanges(index.turns) };
    index._note += ` Too many for a list: "turns" gives them as ranges; every N in a range is a part.`;
  }
  if (!fits() && index.job?.record?.models?.notes) {
    // Long notes: the counts stay, the notes are in part "job".
    const { notes, notes_more, ...counts } = index.job.record.models;
    index.job.record.models = { ...counts, notes: 'in part "job" (job.record.models.notes)' };
  }
  if (!fits() && index.job?.record) {
    const { missing, missing_more, ...rest } = index.job.record;
    index.job.record = { ...rest, missing: `${(missing?.length || 0) + (missing_more || 0)} items, in part "job" (job.record.missing)` };
  }
  return index;
}

/**
 * One piece of one part. Returns { ok:false, error } for an unknown part or a
 * bad offset; never a piece that would be cut by the answer cap.
 */
export const AGENT_UNREAD = "Core could not read the agent record just now: try again.";

export function jobRecordPiece(detail, jobId, part, offset = 0) {
  const agentUnread = detail?.data?.agentRuns === null;
  if (part.startsWith("agent:") && agentUnread) return { ok: false, error: AGENT_UNREAD };
  let value;
  if (part === "all") value = detail;
  else {
    const parts = jobRecordParts(detail);
    if (!parts.has(part)) {
      return { ok: false, error: `No part "${part}" in job ${jobId}. Parts: ${partNames(parts)}.` };
    }
    value = parts.get(part);
  }
  const text = JSON.stringify(value);
  const start = offset == null || offset === "" ? 0 : Number(offset);
  if (!Number.isInteger(start) || start < 0 || start > text.length) {
    return { ok: false, error: `offset must be a whole number from 0 to ${text.length} for part "${part}".` };
  }
  let end = Math.min(text.length, start + PIECE_BUDGET);
  // Escaping (quotes, backslashes, newlines, control characters) can grow a
  // piece in the answer: shrink until its escaped form fits the budget.
  while (end > start && JSON.stringify(text.slice(start, end)).length > PIECE_BUDGET) {
    end = start + Math.floor((end - start) * 0.8);
  }
  // Never end between the two halves of a surrogate pair.
  if (end < text.length && end > start) {
    const c = text.charCodeAt(end - 1);
    if (c >= 0xd800 && c <= 0xdbff) end -= 1;
  }
  return {
    ok: true,
    scope: "job_record_piece",
    job_id: jobId,
    part,
    total_chars: text.length,
    sha256: sha256(text),
    offset: start,
    next_offset: end < text.length ? end : null,
    // The agent runs were asked for and Core could not read them: said on every piece, whatever the part.
    ...(agentUnread ? { agent_runs_unread: AGENT_UNREAD } : {}),
    text: text.slice(start, end),
  };
}
