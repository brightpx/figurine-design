// tests/comfy-timeout.test.js — generation waits long enough for the requested
// steps and interrupts ComfyUI when the client gives up.
const assert = require("node:assert/strict");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

// 1. Timeout scales with steps and resolution (hand-derived: 180s model load
//    + 60s per step at 1024x1024, 10min floor / 45min ceiling).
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
assert.equal(require("../comfy").generationTimeoutMs(sd3, { steps: 8 }), 600000,
  "Z-Image's EmptySD3LatentImage must scale the timeout like other latent nodes");
assert.equal(require("../comfy").generationTimeoutMs(preset, { steps: 8 }), 660000);
const preset20 = {
  workflow: {
    1: { class_type: "EmptySD3LatentImage", inputs: { width: 1024, height: 1024, batch_size: 1 } },
    2: { class_type: "KSampler", inputs: { steps: 20, cfg: 7 } },
  },
};
assert.equal(require("../comfy").generationTimeoutMs(preset20, { resolution: 1536 }), 2700000,
  "a 20-step 1536px chat job must not be timed as 8 steps at 1024px");
assert.equal(require("../comfy").generationTimeoutMs(preset20, {}), 2580000,
  "cfg > 1 runs two passes per step, so the timeout must double-count steps");
assert.equal(require("../comfy").generationTimeoutMs(preset, { steps: 8, cfg: 2.5 }), 1140000,
  "opts.cfg must be counted like workflow cfg");
// Regression (2026-12-05): edit-25 at 512px/cfg2.5 needs ~640s but the old
// formula allowed only the 600s floor. 180s load + 25 steps x 2 passes x
// 60s x 0.25 scale = 930s.
const edit25 = {
  workflow: {
    7: { class_type: "KSampler", inputs: { steps: 25, cfg: 2.5 } },
  },
};
assert.equal(require("../comfy").generationTimeoutMs(edit25, { resolution: 512, steps: 25, cfg: 2.5 }), 930000,
  "edit-25 cfg 2.5 at 512px must get the doubled sampling budget");
assert.equal(require("../comfy").generationTimeoutMs(preset, { steps: 20 }), 1380000);
assert.equal(require("../comfy").generationTimeoutMs(big, { steps: 8 }), 2100000);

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
  assert.match(message, /timed out/i);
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
