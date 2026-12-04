// tests/comfy-free-before-gen.test.js — clear XPU cache before each generation
const assert = require("node:assert/strict");
const http = require("node:http");

async function main() {
  const calls = [];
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
    if (req.url === "/history/p1") return res.end("{}");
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

  await new Promise((r) => server.close(r));
  console.log("figurine-comfy-free-before-gen tests PASS");
}
main().catch((e) => { console.error(e); process.exit(1); });
