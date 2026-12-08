// tests/comfy-free-before-gen.test.js — clear XPU cache before each generation
const assert = require("node:assert/strict");
const http = require("node:http");

async function main() {
  const calls = [];
  let successMode = false;   // stub a completed generation with one output image
  const server = http.createServer((req, res) => {
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/system_stats") return res.end("{}");
    if (req.url === "/free") {
      let body = "";
      req.on("data", (d) => { body += d; });
      return req.on("end", () => {
        calls.push({ path: "/free", body: JSON.parse(body || "{}") });
        res.end("{}");
      });
    }
    if (req.url === "/prompt") { calls.push({ path: "/prompt" }); return res.end(JSON.stringify({ prompt_id: "p1" })); }
    if (req.url === "/history/p1") {
      if (successMode) {
        return res.end(JSON.stringify({ p1: { status: { status_str: "success" }, outputs: { x: { images: [{ filename: "a.png", subfolder: "", type: "output" }] } } } }));
      }
      return res.end("{}");
    }
    if (req.url.startsWith("/view")) { res.setHeader("Content-Type", "image/png"); return res.end(Buffer.from("x")); }
    if (req.url === "/interrupt") return res.end("{}");
    res.statusCode = 404; res.end("{}");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  process.env.COMFY_URL = `http://127.0.0.1:${server.address().port}`;
  const comfy = require("../comfy");
  const preset = { workflow: { 1: { class_type: "SaveImage", inputs: { images: [] } } } };

  delete process.env.COMFY_FREE_BEFORE_GEN;
  calls.length = 0;
  await comfy.generate(preset, { steps: 8, timeoutMs: 800 }).catch(() => {});
  const freeIndex = calls.findIndex((c) => c.path === "/free");
  const promptIndex = calls.findIndex((c) => c.path === "/prompt");
  assert.ok(freeIndex >= 0 && freeIndex < promptIndex,
    "must clear XPU cache before submitting a prompt");
  const free = calls[freeIndex];
  assert.equal(free.body.unload_models, false, "pre-gen free must keep loaded models");
  assert.equal(free.body.free_memory, true);

  process.env.COMFY_FREE_BEFORE_GEN = "0";
  calls.length = 0;
  await comfy.generate(preset, { steps: 8, timeoutMs: 800 }).catch(() => {});
  const promptIndex2 = calls.findIndex((c) => c.path === "/prompt");
  assert.ok(!calls.some((c, i) => c.path === "/free" && i < promptIndex2),
    "COMFY_FREE_BEFORE_GEN=0 must skip the pre-gen free (post-timeout free is expected)");

  // ---- Multi-image batch perf: keep models resident between consecutive same-preset jobs
  delete process.env.COMFY_FREE_BEFORE_GEN;
  successMode = true;

  async function reset() { await comfy.stopGeneration().catch(() => {}); await comfy.freeMemory().catch(() => {}); calls.length = 0; }

  // (a) two consecutive generates with SAME preset -> /free called at most once (first job); second none
  await reset();
  const presetA = { id: "pA", workflow: { 1: { class_type: "SaveImage", inputs: { images: [] } } } };
  await comfy.generate(presetA, { timeoutMs: 3000 });
  await comfy.generate(presetA, { timeoutMs: 3000 });
  const freeA = calls.filter((c) => c.path === "/free").length;
  assert.ok(freeA <= 1, `same-preset consecutive: /free at most once, got ${freeA}`);
  assert.equal(freeA, 1, `same-preset consecutive: /free exactly once (first), got ${freeA}`);
  // existing body assertion when the call happens
  const fA = calls.find((c) => c.path === "/free");
  assert.equal(fA.body.unload_models, false, "unload_models false when /free happens");
  assert.equal(fA.body.free_memory, true);
  // order: first job had /free before /prompt
  const orderA = calls.findIndex((c) => c.path === "/free");
  const orderAP = calls.findIndex((c) => c.path === "/prompt");
  assert.ok(orderA >= 0 && orderA < orderAP);

  // (b) different preset next -> /free called again
  calls.length = 0;
  const presetB = { id: "pB", workflow: { 1: { class_type: "SaveImage", inputs: { images: [] } } } };
  await comfy.generate(presetB, { timeoutMs: 3000 });
  const freeB = calls.filter((c) => c.path === "/free").length;
  assert.equal(freeB, 1, `preset switch: /free called; got ${freeB}`);
  // back to A after B -> free again
  calls.length = 0;
  await comfy.generate(presetA, { timeoutMs: 3000 });
  assert.equal(calls.filter((c) => c.path === "/free").length, 1, "returning to A re-frees (resident=B)");

  // (c1) after stopGeneration(), next same-preset job frees again
  await reset();
  calls.length = 0;
  await comfy.generate(presetA, { timeoutMs: 3000 });
  calls.length = 0;
  await comfy.stopGeneration().catch(() => {});   // invalidate
  calls.length = 0;
  await comfy.generate(presetA, { timeoutMs: 3000 });
  assert.equal(calls.filter((c) => c.path === "/free").length, 1, `after stopGeneration, next same-preset frees; got ${calls.filter((c) => c.path === "/free").length}`);

  // (c2) after a thrown generate, next same-preset job frees again
  await reset();
  calls.length = 0;
  await comfy.generate(presetA, { timeoutMs: 3000 });
  // force a thrown generate: disable success so it times out (stopGeneration inside timeout will /free too; reset calls...)
  calls.length = 0;
  let threw = false;
  successMode = false;
  await comfy.generate(presetA, { timeoutMs: 400 }).catch(() => { threw = true; });
  assert.ok(threw, "a generate throws");
  successMode = true;
  calls.length = 0;
  await comfy.generate(presetA, { timeoutMs: 3000 });
  assert.equal(calls.filter((c) => c.path === "/free").length, 1, `after thrown generate, next same-preset frees; got ${calls.filter((c) => c.path === "/free").length}`);

  // ================= Idle VRAM release =================
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const savedIdle = process.env.COMFY_IDLE_FREE_MS;
  const idleFrees = () => calls.filter((c) => c.path === "/free" && c.body.unload_models === true).length;

  // (a) after a generate completes, wait past interval -> exactly one idle free; wait again -> no second
  await reset();
  process.env.COMFY_IDLE_FREE_MS = "60";
  calls.length = 0;
  await comfy.generate(presetA, { timeoutMs: 3000 });
  calls.length = 0;   // ignore pre-gen + post-timeout etc; count only idle
  await sleep(120);
  assert.equal(idleFrees(), 1, `idle free after interval; got ${idleFrees()}`);
  const idleFreeBody = calls.find((c) => c.path === "/free" && c.body.unload_models === true);
  assert.equal(idleFreeBody.body.unload_models, true, "idle free sends unload_models:true");
  await sleep(120);
  assert.equal(idleFrees(), 1, `idle free fires once per idle stretch; got ${idleFrees()}`);

  // (b) a generate starting before the interval fires cancels it; re-armed by next completion
  await reset();
  process.env.COMFY_IDLE_FREE_MS = "120";
  calls.length = 0;
  await comfy.generate(presetA, { timeoutMs: 3000 });
  calls.length = 0;
  await sleep(50);                                  // before 120ms idle
  await comfy.generate(presetA, { timeoutMs: 3000 });   // starting cancels; completion re-arms
  calls.length = 0;                                  // job2 pre-gen may /free? same-preset skipped; count idle only
  await sleep(70);                                   // past original 120ms but before re-armed interval from job2? 50+... 
  assert.equal(idleFrees(), 0, `no idle free while/after active; got ${idleFrees()}`);
  await sleep(120);
  assert.equal(idleFrees(), 1, `idle free after job2 completion + interval; got ${idleFrees()}`);

  // (c) env 0 disables idle release entirely
  await reset();
  process.env.COMFY_IDLE_FREE_MS = "0";
  calls.length = 0;
  await comfy.generate(presetA, { timeoutMs: 3000 });
  calls.length = 0;
  await sleep(150);
  assert.equal(idleFrees(), 0, `COMFY_IDLE_FREE_MS=0 no idle free; got ${idleFrees()}`);

  // (d) back-to-back same-preset jobs skip pre-gen /free; idle free invalidates; next same-preset frees again
  await reset();
  process.env.COMFY_IDLE_FREE_MS = "60";
  calls.length = 0;
  await comfy.generate(presetA, { timeoutMs: 3000 });
  await comfy.generate(presetA, { timeoutMs: 3000 });   // back-to-back; skip pre-gen free on job2
  const preGenFrees = calls.filter((c) => c.path === "/free" && c.body.unload_models === false).length;
  assert.equal(preGenFrees, 1, `back-to-back same-preset: only first pre-gen /free; got ${preGenFrees}`);
  // wait for idle release
  calls.length = 0;   // hmm reset count; idle from job2 +60; no reset stopGeneration which would cancel... just clear calls
  await sleep(120);
  assert.equal(idleFrees(), 1, `idle release after idle; got ${idleFrees()}`);
  // next same-preset job after idle free: pre-gen frees again (resident invalidated)
  calls.length = 0;
  await comfy.generate(presetA, { timeoutMs: 3000 });
  const reFrees = calls.filter((c) => c.path === "/free" && c.body.unload_models === false).length;
  assert.equal(reFrees, 1, `after idle release, next same-preset frees; got ${reFrees}`);

  if (savedIdle === undefined) delete process.env.COMFY_IDLE_FREE_MS; else process.env.COMFY_IDLE_FREE_MS = savedIdle;

  await new Promise((r) => server.close(r));
  console.log("figurine-comfy-free-before-gen tests PASS");
}
main().catch((e) => { console.error(e); process.exit(1); });
