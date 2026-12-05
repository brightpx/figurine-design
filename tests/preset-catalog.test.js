// tests/preset-catalog.test.js — presets expose their own settings in the API
const assert = require("node:assert/strict");
const os = require("node:os");
const path = require("node:path");

process.env.DATA_DIR = path.join(os.tmpdir(), "figurine-presets-test-" + process.pid);

const ROOT = path.join(__dirname, "..");

async function main() {
  const server = require("../server");
  const listener = server.start(0);
  await new Promise((resolve) => listener.once("listening", resolve));
  const base = `http://127.0.0.1:${listener.address().port}`;

  const res = await fetch(base + "/api/presets");
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.ok(Array.isArray(data.presets) && data.presets.length > 0);

  const p3d = data.presets.find((p) => p.name === "Image To 3D Model");
  assert.ok(p3d, "3D preset must exist");
  const chunks = p3d.settings.find((s) => s.label === "Number of Chunks");
  assert.ok(chunks, "3D preset must carry its own chunk setting");
  assert.equal(chunks.min, 1000);
  assert.equal(chunks.max, 12000);
  assert.equal(chunks.defaultValue, 8000);

  const upscale = data.presets.find((p) => p.name === "Upscale");
  assert.ok(upscale.settings.some((s) => s.label === "Upscale Factor"),
    "Upscale preset must expose a different setting");

  const realvis = data.presets.find((p) => p.name === "RealVisXL V5.0");
  assert.ok(realvis, "RealVisXL V5.0 preset must exist");
  assert.equal(realvis.requiredModels.length, 1);
  const models = await (await fetch(base + "/api/models")).json();
  const ckpt = models.models.find((m) => m.name.includes("RealVisXL_V5.0_fp16.safetensors"));
  assert.ok(ckpt && Math.abs(ckpt.gb - 6.94) < 0.1, "RealVisXL checkpoint must show ~6.94GB");

  const bad = await fetch(base + "/api/presets/not-real");
  assert.equal(bad.status, 404);

  await new Promise((resolve) => listener.close(resolve));
  listener.stopRunner();
  console.log("figurine-preset-catalog tests PASS");
}

main().catch((err) => { console.error(err); process.exit(1); });
