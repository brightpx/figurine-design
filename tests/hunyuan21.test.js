// tests/hunyuan21.test.js — Hunyuan3D 2.1 preset downloads and runs locally on XPU
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const presets = JSON.parse(fs.readFileSync(path.join(ROOT, "preset-catalog.json"), "utf8"));
const models = JSON.parse(fs.readFileSync(path.join(ROOT, "model-catalog.json"), "utf8"));
const html = fs.readFileSync(path.join(ROOT, "public", "index.html"), "utf8");

const p = presets.find((x) => x.id === "hunyuan3d-21");
assert.ok(p, "Hunyuan3D 2.1 preset must exist");
assert.equal(p.mediaType, "model3d");
assert.equal(p.requiredModels.length, 2, "weights + config must be downloadable on demand");
assert.ok(p.requiredModels.some((m) => m.model.endsWith("model.fp16.ckpt")));
assert.ok(p.requiredModels.some((m) => m.model.endsWith("config.yaml")));

const ckpt = models.find((m) => m.name === p.requiredModels[0].model);
assert.ok(ckpt && ckpt.gb > 7 && ckpt.gb < 8, "checkpoint size must show ~7.4 GB");
assert.ok(models.some((m) => m.name === p.requiredModels[1].model), "config must be in catalog");

const { commandFor } = require("../runner");
const cmd = commandFor({
  id: "test-hy21", engine: "hunyuan21-xpu", heightCm: 10,
  steps: 20, octree: 256, cfg: 8, numChunks: 8000,
  fullBodyPath: "photo.png",
});
assert.ok(cmd.args.includes("--xpu"), "must run on Intel Arc");
assert.ok(cmd.args.includes("--subfolder") && cmd.args.includes("hunyuan3d-dit-v2-1"));
assert.ok(cmd.args.includes("--no-safetensors"), "2.1 ships .ckpt weights");
assert.ok(cmd.args.some((a) => String(a).includes("tencent---Hunyuan3D-2.1")));

assert.ok(html.includes('value="hunyuan21-xpu"'), "engine dropdown must expose Hunyuan3D 2.1");
assert.ok(html.includes('preset.id === "hunyuan3d-21"'), "preset must default to the 2.1 engine");
assert.ok(fs.readFileSync(path.join(ROOT, "worker", "hunyuan_spike.py"), "utf8")
  .includes("--no-safetensors"));

console.log("figurine-hunyuan21 tests PASS");
