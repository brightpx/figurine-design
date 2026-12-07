// tests/comfy-timeout.test.js — generation waits long enough for the requested
// steps and interrupts ComfyUI when the client gives up.
const assert = require("node:assert/strict");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

// 1. Timeout scales with steps and resolution (hand-derived: 600s cold load
//    + 60s per step at 1024x1024, 10min floor / 90min ceiling).
const preset = {
  workflow: {
    6: { class_type: "EmptyLatentImage", inputs: { width: 1024, height: 1024, batch_size: 1 } },
  },
};
const big = {
  workflow: {
    6: { class_type: "EmptyLatentImage", inputs: { width: 2048, height: 2048, batch_size: 1 } },
  },
};
const sd3 = {
  workflow: {
    6: { class_type: "EmptySD3LatentImage", inputs: { width: 512, height: 512, batch_size: 1 } },
  },
};
assert.equal(require("../comfy").generationTimeoutMs(sd3, { steps: 8 }), 720000,
  "Z-Image's EmptySD3LatentImage must scale the timeout like other latent nodes"); // 600s load + 8 steps x 60s x 0.25 (512px) = 720s
assert.equal(require("../comfy").generationTimeoutMs(preset, { steps: 8 }), 1080000); // 600s + 8 x 60s x 1 = 1080s
const preset20 = {
  workflow: {
    1: { class_type: "EmptySD3LatentImage", inputs: { width: 1024, height: 1024, batch_size: 1 } },
    2: { class_type: "KSampler", inputs: { steps: 20, cfg: 7 } },
  },
};
assert.equal(require("../comfy").generationTimeoutMs(preset20, { resolution: 1536 }), 5400000,
  "a 20-step 1536px chat job must not be timed as 8 steps at 1024px"); // 600s + 20 x 2 passes x 60s x 2.25 = 6000s, clamped to 90min ceiling
assert.equal(require("../comfy").generationTimeoutMs(preset20, {}), 3000000,
  "cfg > 1 runs two passes per step, so the timeout must double-count steps"); // 600s + 20 x 2 x 60s x 1 = 3000s
assert.equal(require("../comfy").generationTimeoutMs(preset, { steps: 8, cfg: 2.5 }), 1560000,
  "opts.cfg must be counted like workflow cfg"); // 600s + 8 x 2 x 60s x 1 = 1560s
// Regression (2026-12-05): edit-25 at 512px/cfg2.5 needs ~640s but the old
// formula allowed only the 600s floor. 600s load + 25 steps x 2 passes x
// 60s x 0.25 scale = 1350s.
const edit25 = {
  workflow: {
    7: { class_type: "KSampler", inputs: { steps: 25, cfg: 2.5 } },
  },
};
assert.equal(require("../comfy").generationTimeoutMs(edit25, { resolution: 512, steps: 25, cfg: 2.5 }), 1350000,
  "edit-25 cfg 2.5 at 512px must get the doubled sampling budget");
assert.equal(require("../comfy").generationTimeoutMs(preset, { steps: 20 }), 1800000); // 600s + 20 x 60s x 1 = 1800s
assert.equal(require("../comfy").generationTimeoutMs(big, { steps: 8 }), 2520000); // 600s + 8 x 60s x 4 (2048px) = 2520s
// BF16 edit case (2026-12-07): 25 steps, cfg1 (single pass), 1024x1024 ->
// 600s load + 25 x 60s x 1 = 2100s first-step budget (was 1680s, which timed
// out a slow-but-legit cold BF16 load); stall = clamp(2100s/3, 180s, 900s) = 700s.
assert.equal(require("../comfy").generationTimeoutMs(preset, { steps: 25, resolution: 1024, cfg: 1 }), 2100000,
  "BF16-like 25-step 1024px cfg1 budget must be 2100s");

// 2. Real sampler progress is parsed from ComfyUI's websocket messages.
{
  const comfy = require("../comfy");
  comfy.applyProgressMessage(JSON.stringify({
    type: "progress_state",
    data: { prompt_id: "p1", nodes: { 3: { max: 1, value: 1 }, 7: { max: 8, value: 3 } } },
  }));
  const p = comfy.progress();
  assert.equal(p.prompt_id, "p1");
  assert.equal(p.max, 8);
  assert.equal(p.value, 3);
  assert.equal(p.pct, 38);
  comfy.applyProgressMessage(JSON.stringify({
    type: "progress", data: { prompt_id: "p1", value: 8, max: 8 },
  }));
  assert.equal(comfy.progress().pct, 100);
}

// 4. Stall-based timeout state machine (pure helper).
//    stallMs = clamp(round(budget/3), 180_000, 900_000); hard cap = 5400_000ms
//    absolute from submit. First-step allowance = budgetMs from submit until
//    the first progress advance; afterwards abort only on stall or hard cap.
const HARD_CAP_MS = 5400000;
const stall = require("../comfy");
assert.equal(typeof stall.timeoutState, "function", "timeoutState must be exported");

// stallMs scaling: 900s budget -> 300s stall; floor 180s; ceiling 900s.
assert.equal(stall.timeoutState({ submittedAt: 0, budgetMs: 900000, lastAdvanceAt: 0, now: 1 }).stallMs, 300000);
assert.equal(stall.timeoutState({ submittedAt: 0, budgetMs: 600000, lastAdvanceAt: 0, now: 1 }).stallMs, 200000);
assert.equal(stall.timeoutState({ submittedAt: 0, budgetMs: 2700000, lastAdvanceAt: 0, now: 1 }).stallMs, 900000); // 2700s/3 = 900s, at ceiling
assert.equal(stall.timeoutState({ submittedAt: 0, budgetMs: 5400000, lastAdvanceAt: 0, now: 1 }).stallMs, 900000); // 5400s/3 = 1800s, clamped to 900s ceiling
assert.equal(stall.timeoutState({ submittedAt: 0, budgetMs: 1000, lastAdvanceAt: 0, now: 1 }).stallMs, 180000);
assert.equal(stall.timeoutState({ submittedAt: 0, budgetMs: 99999999, lastAdvanceAt: 0, now: 1 }).stallMs, 900000);
assert.equal(stall.timeoutState({ submittedAt: 0, budgetMs: 900000, lastAdvanceAt: 0, now: 1 }).hardCapMs, HARD_CAP_MS);

// BF16-like case: 2100s budget -> 700s stall; first-step deadline at submit+2100s.
{
  const bf16BudgetMs = 2100000; // 600s load + 25 steps x 60s x 1 (1024px, cfg1)
  const at = stall.timeoutState({ submittedAt: 0, budgetMs: bf16BudgetMs, lastAdvanceAt: 0, now: 1 });
  assert.equal(at.stallMs, 700000, "BF16 edit stall = clamp(2100s/3, 180s, 900s) = 700s");
  assert.equal(at.firstStepDeadlineAt, 2100000);
  assert.equal(stall.timeoutState({ submittedAt: 0, budgetMs: bf16BudgetMs, lastAdvanceAt: null, now: bf16BudgetMs - 1 }).abort, false);
  const firstStep = stall.timeoutState({ submittedAt: 0, budgetMs: bf16BudgetMs, lastAdvanceAt: null, now: bf16BudgetMs });
  assert.equal(firstStep.abort, true);
  assert.equal(firstStep.cause, "first-step");
}

// (a) no progress ever -> abort at first-step budget.
{
  const budgetMs = 900000;
  const before = stall.timeoutState({ submittedAt: 0, budgetMs, lastAdvanceAt: null, now: budgetMs - 1 });
  assert.equal(before.abort, false, "first-step allowance lasts until the budget expires");
  assert.equal(before.cause, null);
  assert.equal(before.elapsedMs, budgetMs - 1);
  const at = stall.timeoutState({ submittedAt: 0, budgetMs, lastAdvanceAt: null, now: budgetMs });
  assert.equal(at.abort, true, "no progress advance within budget -> first-step timeout");
  assert.equal(at.cause, "first-step");
  assert.equal(at.elapsedMs, budgetMs);
  const shifted = stall.timeoutState({ submittedAt: 1000, budgetMs, lastAdvanceAt: null, now: 1000 + budgetMs });
  assert.equal(shifted.abort, true, "first-step allowance counts from submit");
  const past = stall.timeoutState({ submittedAt: 0, budgetMs, lastAdvanceAt: null, now: budgetMs + 5000 });
  assert.equal(past.abort, true);
  assert.equal(past.cause, "first-step");
}

// (b) progress advances every stallMs/2 -> no abort until hard cap.
{
  const budgetMs = 900000;
  const stallMs = 300000; // hand-derived: clamp(round(900000/3), 180000, 900000)
  const half = stallMs / 2;
  let lastAdvanceAt = 0;
  let sawAbortBeforeCap = false;
  for (let now = 0; now < HARD_CAP_MS; now += 1000) {
    while (lastAdvanceAt + half <= now) lastAdvanceAt += half; // advance every stallMs/2
    const s = stall.timeoutState({ submittedAt: 0, budgetMs, lastAdvanceAt, now });
    if (s.abort) { sawAbortBeforeCap = true; break; }
  }
  assert.equal(sawAbortBeforeCap, false, "advancing every stallMs/2 never stalls before the hard cap");
  const cap = stall.timeoutState({ submittedAt: 0, budgetMs, lastAdvanceAt: HARD_CAP_MS - half, now: HARD_CAP_MS });
  assert.equal(cap.abort, true, "hard cap is absolute");
  assert.equal(cap.cause, "hard-cap");
}

// (c) progress advances then stops -> abort at lastAdvance + stallMs.
{
  const budgetMs = 900000;
  const stallMs = 300000;
  const lastAdvanceAt = 1000000; // progress seen, then silence
  const before = stall.timeoutState({ submittedAt: 0, budgetMs, lastAdvanceAt, now: lastAdvanceAt + stallMs - 1 });
  assert.equal(before.abort, false, "stall allowance runs from the last advance");
  const at = stall.timeoutState({ submittedAt: 0, budgetMs, lastAdvanceAt, now: lastAdvanceAt + stallMs });
  assert.equal(at.abort, true, "no advance for stallMs -> stall timeout");
  assert.equal(at.cause, "stall");
  assert.equal(at.stallMs, stallMs);
  assert.equal(at.stallElapsedMs, stallMs);
  assert.equal(at.elapsedMs, lastAdvanceAt + stallMs);
}

// (d) advances continue past the old fixed budget but below hard cap -> no abort.
{
  const budgetMs = 900000;
  const stallMs = 300000;
  const lastAdvanceAt = budgetMs + 600000; // advancing well past the old fixed deadline
  const now = lastAdvanceAt + stallMs - 1;
  assert.ok(now < HARD_CAP_MS, "scenario must stay below the hard cap");
  assert.ok(now > budgetMs, "scenario must pass the old fixed budget");
  const s = stall.timeoutState({ submittedAt: 0, budgetMs, lastAdvanceAt, now });
  assert.equal(s.abort, false, "progress past the old fixed budget must not abort");
}

// (e) hard cap aborts despite advances.
{
  const budgetMs = 900000;
  const s = stall.timeoutState({ submittedAt: 0, budgetMs, lastAdvanceAt: HARD_CAP_MS - 1000, now: HARD_CAP_MS });
  assert.equal(s.abort, true, "absolute hard cap at submit + 5400_000ms");
  assert.equal(s.cause, "hard-cap");
  assert.equal(s.elapsedMs, HARD_CAP_MS);
  // hard cap wins even over a stall in progress
  const t = stall.timeoutState({ submittedAt: 0, budgetMs, lastAdvanceAt: 0, now: HARD_CAP_MS + 1 });
  assert.equal(t.abort, true);
  assert.equal(t.cause, "hard-cap");
}

// Advance detection: value/max/prompt_id change via progress(); ts/pct don't count.
assert.equal(typeof stall.progressAdvanced, "function", "progressAdvanced must be exported");
{
  const base = { prompt_id: "p1", value: 3, max: 8, ts: 1, pct: 38 };
  assert.equal(stall.progressAdvanced(null, base), true, "first observed progress is an advance");
  assert.equal(stall.progressAdvanced(base, { ...base, ts: 999 }), false, "ts-only change is not an advance");
  assert.equal(stall.progressAdvanced(base, { ...base, pct: 50 }), false, "pct-only change is not an advance");
  assert.equal(stall.progressAdvanced(base, { ...base, value: 4 }), true, "value change advances");
  assert.equal(stall.progressAdvanced(base, { ...base, max: 4 }), true, "max change advances");
  assert.equal(stall.progressAdvanced(base, { ...base, prompt_id: "p2" }), true, "prompt_id change advances");
  assert.equal(stall.progressAdvanced(base, base), false, "identical sample is not an advance");
  assert.equal(stall.progressAdvanced(base, null), false, "no current progress is not an advance");
}

// 3. A timed-out client stops the GPU work instead of leaving it running.
async function main() {
  let interrupted = 0;
  let freed = 0;
  let promptSeq = 0;
  const server = http.createServer((req, res) => {
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/system_stats" && req.method === "GET") return res.end("{}");
    if (req.url === "/prompt" && req.method === "POST") return res.end(JSON.stringify({ prompt_id: "p" + (++promptSeq) }));
    if (req.url === "/queue" && req.method === "GET") return res.end(JSON.stringify({ queue_running: [], queue_pending: [] }));
    if (req.url === "/history/p2" && req.method === "GET") return res.end(JSON.stringify({ p2: { status: { status_str: "success" }, outputs: { 9: { images: [{ filename: "x.png", subfolder: "", type: "output" }] } } } }));
    if (req.url.startsWith("/history/") && req.method === "GET") return res.end("{}");
    if (req.url.startsWith("/view?") && req.method === "GET") return res.end(Buffer.from([137, 80, 78, 71]));
    if (req.url === "/interrupt" && req.method === "POST") { interrupted++; return res.end("{}"); }
    if (req.url === "/free" && req.method === "POST") { freed++; return res.end("{}"); }
    res.statusCode = 404;
    res.end("{}");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  process.env.COMFY_URL = `http://127.0.0.1:${server.address().port}`;
  delete require.cache[require.resolve("../comfy")]; // BASE is read at module load
  const comfy = require("../comfy");

  // Auto-retry: a crashed ComfyUI (connection lost mid-poll) restarts and the
  // workflow is resubmitted once; timeouts and execution errors never retry.
  {
    let calls = 0;
    let retries = 0;
    const val = await comfy.withComfyRetry(async () => {
      calls++;
      if (calls === 1) throw new TypeError("fetch failed");
      return "ok";
    }, async () => { retries++; });
    assert.equal(val, "ok");
    assert.equal(calls, 2, "connection failure must retry once");
    assert.equal(retries, 1);

    let timeoutCalls = 0;
    await assert.rejects(
      comfy.withComfyRetry(async () => { timeoutCalls++; throw new Error("ComfyUI generation timed out after 600s"); }, async () => {}),
      /timed out/);
    assert.equal(timeoutCalls, 1, "timeouts must not retry");

    let deadCalls = 0;
    await assert.rejects(
      comfy.withComfyRetry(async () => { deadCalls++; throw new TypeError("fetch failed"); }, async () => {}),
      /fetch failed/);
    assert.equal(deadCalls, 2, "second connection failure must propagate");
  }

  let message = "";
  try {
    await comfy.generate(preset, { steps: 8, timeoutMs: 1000 });
  } catch (err) {
    message = String(err && err.message ? err.message : err);
  }
  assert.match(message, /timed out/i, "timeout phrasing must stay recognizable");
  assert.match(message, /first-step timeout/i, "no progress ever -> first-step timeout cause");
  assert.equal(interrupted, 1, "timeout must interrupt the running ComfyUI prompt");
  assert.equal(freed, 2, "pre-gen cache clear plus timeout free must both reach ComfyUI");

  const stopped = await comfy.stopGeneration();
  assert.deepEqual(stopped, { interrupted: true, freed: true });
  assert.equal(interrupted, 2);
  assert.equal(freed, 3);

  // The UI's stop button reaches the same behavior through the HTTP endpoint.
  process.env.DATA_DIR = path.join(os.tmpdir(), "fig-comfy-stop-" + process.pid);
  const app = require("../server");
  const listener = app.start(0);
  await new Promise((resolve) => listener.once("listening", resolve));
  const res = await fetch(`http://127.0.0.1:${listener.address().port}/api/comfy/stop`, { method: "POST" });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { interrupted: true, freed: true });
  assert.equal(interrupted, 3);
  assert.equal(freed, 4);
  await new Promise((resolve) => listener.close(resolve));
  listener.stopRunner();

  // Wait-loop wiring: advancing progress resets the stall clock inside the real
  // wait loop; an advancing generation is not aborted at the first-step budget.
  {
    let complete = false;
    const server2 = http.createServer((req, res) => {
      res.setHeader("Content-Type", "application/json");
      if (req.url === "/system_stats" && req.method === "GET") return res.end("{}");
      if (req.url === "/prompt" && req.method === "POST") return res.end(JSON.stringify({ prompt_id: "stall-wire" }));
      if (req.url === "/queue" && req.method === "GET") return res.end(JSON.stringify({ queue_running: [], queue_pending: [] }));
      if (req.url === "/history/stall-wire" && req.method === "GET") {
        if (complete) return res.end(JSON.stringify({ "stall-wire": { status: { status_str: "success" }, outputs: { 9: { images: [{ filename: "x.png", subfolder: "", type: "output" }] } } } }));
        return res.end("{}");
      }
      if (req.url.startsWith("/view?") && req.method === "GET") return res.end(Buffer.from([137, 80, 78, 71]));
      if (req.url === "/interrupt" && req.method === "POST") return res.end("{}");
      if (req.url === "/free" && req.method === "POST") return res.end("{}");
      res.statusCode = 404;
      res.end("{}");
    });
    await new Promise((resolve) => server2.listen(0, "127.0.0.1", resolve));
    process.env.COMFY_URL = `http://127.0.0.1:${server2.address().port}`;
    delete require.cache[require.resolve("../comfy")]; // BASE is read at module load
    const comfy2 = require("../comfy");
    let settled = false;
    let value = 0;
    const g = comfy2.generate(preset, { steps: 8, timeoutMs: 1000 }) // 1s first-step budget
      .then(() => { settled = true; return { ok: true }; }, () => { settled = true; return { ok: false }; });
    const inject = setInterval(() => {
      value = (value % 8) + 1; // every injection changes value -> advance
      comfy2.applyProgressMessage(JSON.stringify({ type: "progress", data: { prompt_id: "stall-wire", value, max: 8 } }));
    }, 100);
    await new Promise((r) => setTimeout(r, 3000)); // ~3x the first-step budget
    assert.equal(settled, false, "advancing progress must cancel first-step timeout and no stall while advancing");
    clearInterval(inject);
    complete = true;
    const result = await g;
    assert.equal(result.ok, true, "advancing generation completes; no timeout");
    await new Promise((resolve) => server2.close(resolve));
  }

  // Lost prompt: ComfyUI restarted underneath us (history stays empty and the
  // prompt is absent from /queue) must be treated as a crash and resubmitted.
  promptSeq = 0;
  const recovered = await comfy.generate(preset, { steps: 4, timeoutMs: 60000 });
  assert.equal(recovered.filename, "x.png");
  assert.equal(promptSeq, 2, "lost prompt must be resubmitted exactly once");

  await new Promise((resolve) => server.close(resolve));
  console.log("figurine-comfy-timeout tests PASS");
}

main().catch((err) => { console.error(err); process.exit(1); });
