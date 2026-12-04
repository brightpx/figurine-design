// tests/metrics.test.js — fixed-header metrics endpoint reports real CPU/RAM/GPU usage
const assert = require("node:assert/strict");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

process.env.DATA_DIR = path.join(os.tmpdir(), "fig-metrics-" + process.pid);
const fake = http.createServer((req, res) => {
  res.setHeader("Content-Type", "application/json");
  if (req.url === "/system_stats") {
    return res.end(JSON.stringify({
      system: { ram_total: 1000, ram_free: 250 },
      devices: [{ name: "xpu:0", torch_vram_total: 100, torch_vram_free: 25 }],
    }));
  }
  res.statusCode = 404;
  res.end("{}");
});

async function main() {
  await new Promise((resolve) => fake.listen(0, "127.0.0.1", resolve));
  process.env.COMFY_URL = `http://127.0.0.1:${fake.address().port}`;
  const app = require("../server");
  const listener = app.start(0);
  await new Promise((resolve) => listener.once("listening", resolve));

  const m = await (await fetch(`http://127.0.0.1:${listener.address().port}/api/metrics`)).json();
  assert.ok(m.cpu >= 0 && m.cpu <= 100, "cpu must be a percentage");
  assert.equal(m.mem.total, os.totalmem());
  const expected = Math.round(((m.mem.total - m.mem.free) * 1000) / m.mem.total) / 10;
  assert.equal(m.mem.usedPct, expected, "usedPct must be derived from the reported totals");
  assert.ok(Math.abs(m.mem.usedPct - Math.round((1 - os.freemem() / os.totalmem()) * 1000) / 10) < 2,
    "reported RAM must track the current machine value");
  assert.equal(m.gpu.usedPct, 75, "GPU usage comes from ComfyUI's torch VRAM stats");
  assert.equal(m.gpu.total, 100);

  await new Promise((resolve) => listener.close(resolve));
  listener.stopRunner();
  await new Promise((resolve) => fake.close(resolve));
  console.log("figurine-metrics tests PASS");
}

main().catch((err) => { console.error(err); process.exit(1); });
