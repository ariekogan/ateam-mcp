// A stand-in for the AI maker, so that a run goes through Core's whole loop with no real AI called or paid for. It answers as
// openrouter.ai on the box's own docker network. The TEST writes what "the AI" decides (POST /plan on world.mjs), step by step, for the
// run of one message: that is the point here, because what is tested is what the platform lets such a run do WHATEVER the AI decides.
// It says nothing about how a real AI behaves. Any other AI address answers 503, so nothing on the box can reach a real one.
const MODEL = "anthropic/claude-sonnet-5.5";
const FINE = JSON.stringify({ passed: true, score: 100, reasons: [], missing_fields: [], suggested_action: null }); // the finish check's own shape
const json = (status, body) => ({ status, type: "application/json", body: JSON.stringify(body) });
const textOf = (m) => (typeof m?.content === "string" ? m.content : JSON.stringify(m?.content || ""));

export function createAi() {
  const plans = new Map(), log = [];
  return {
    plan(id, steps) { plans.set(id, { steps, at: new Map() }); },
    log: () => log,
    answer({ host, method, url, text }) {
      const path = new URL(url, `https://${host}`).pathname;
      if (host.split(":")[0] !== "openrouter.ai") { log.push({ kind: "a real AI's address: refused", host, path }); return json(503, { error: { message: "no real AI on this box" } }); }
      if (path === "/api/v1/models") return json(200, { data: [{ id: MODEL, name: "Stand-in", context_length: 1000000, supported_parameters: ["tools"], pricing: { prompt: "0.000003", completion: "0.000015", input_cache_read: "0.0000003", input_cache_write: "0.00000375" } }] });
      if (path === "/api/v1/key") return json(200, { data: { label: "stand-in", usage: 0, limit: null, limit_remaining: null } });
      const claude = path === "/api/v1/messages"; // a Claude model is asked in Anthropic's own words, any other as a chat completion
      if (method !== "POST" || !(claude || path === "/api/v1/chat/completions")) return json(404, { error: { message: `the stand-in does not serve ${method} ${path}` } });
      const body = JSON.parse(text), all = [{ content: body.system }, ...(body.messages || [])].map(textOf).join("\n");
      const planner = /exactly one\*{0,2} (JSON )?Action/i.test(all), id = [...plans.keys()].filter((k) => all.includes(k)).sort((a, b) => all.indexOf(a) - all.indexOf(b))[0], plan = planner && plans.get(id);
      // Each run (job) walks the plan from its own start, so two runs of one plan (a schedule for two people) do not share steps.
      const run = (all.match(/\bjob[_-][A-Za-z0-9_-]{6,}/) || ["?"])[0], at = plan ? plan.at.get(run) || 0 : 0;
      if (plan) plan.at.set(run, at + 1);
      const step = plan ? plan.steps[at] || { tool: "sys.finalizePlan", args: { content: "Done." } } : planner ? { tool: "sys.finalizePlan", args: { content: "Nothing to do." } } : null;
      log.push({ stream: !!body.stream, kind: planner ? "planner" : "other", for: id || null, run: planner ? (all.match(/\bjob[_-][A-Za-z0-9_-]{6,}/) || ["?"])[0] : null, asked: step ? step.tool : textOf((body.messages || []).at(-1)).slice(0, 90) });
      const content = step ? JSON.stringify({ tool: step.tool, args: step.args || {}, reason: "the test's own plan", state_update: { notes: [] }, finalize: step.tool === "sys.finalizePlan" }) : FINE;
      if (claude) return json(200, { id: `standin-${log.length}`, type: "message", role: "assistant", model: body.model || MODEL, content: [{ type: "text", text: content }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1000, output_tokens: 50 } });
      return json(200, { id: `standin-${log.length}`, object: "chat.completion", created: Math.floor(Date.now() / 1000), model: body.model || MODEL, choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content } }], usage: { prompt_tokens: 1000, completion_tokens: 50, total_tokens: 1050 } });
    },
  };
}
