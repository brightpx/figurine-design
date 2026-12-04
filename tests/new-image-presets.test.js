// tests/new-image-presets.test.js — Krea 2 / FLUX.2 klein / HiDream O1 presets
const assert = require("node:assert/strict");
const os = require("node:os");
const path = require("node:path");

process.env.DATA_DIR = path.join(os.tmpdir(), "figurine-new-presets-" + process.pid);
const ROOT = path.join(__dirname, "..");
const presets = JSON.parse(require("node:fs").readFileSync(path.join(ROOT, "preset-catalog.json"), "utf8"));
const comfy = require("../comfy");

const expected = {
  "krea2-turbo": { name: "Krea 2 Turbo", nodes: 9, models: 3, gb: 18.6 },
  "flux2-klein-4b": { name: "FLUX.2 Klein 4B", nodes: 13, models: 3, gb: 8.3 },
  "hidream-o1": { name: "HiDream-O1 Image", nodes: 10, models: 1, gb: 8.1 },
};

function main() {
  for (const [id, spec] of Object.entries(expected)) {
    const p = presets.find((x) => x.id === id);
    assert.ok(p, `${spec.name} preset must exist`);
    assert.equal(p.name, spec.name);
    assert.equal(p.unsupported, false);
    assert.equal(p.requiredModels.length, spec.models);
    assert.equal(Object.keys(p.workflow).length, spec.nodes);

    const wf = comfy.buildWorkflow(p, { prompt: "a realistic photo", steps: 7, cfg: 3, seed: 42 });
    const texts = Object.values(wf).filter((n) => n.class_type === "CLIPTextEncode")
      .map((n) => n.inputs.text);
    assert.ok(texts.includes("a realistic photo"), `${id}: prompt must reach CLIPTextEncode`);
    const seedNodes = Object.values(wf).filter((n) =>
      Object.hasOwn(n.inputs || {}, "seed") || Object.hasOwn(n.inputs || {}, "noise_seed"));
    assert.ok(seedNodes.length > 0, `${id}: must expose a seed`);
    for (const n of seedNodes) {
      assert.equal(n.inputs.seed ?? n.inputs.noise_seed, 42, `${id}: seed must apply`);
    }
  }
  const qwen = presets.find((x) => x.id === "qwen-image-21");
  assert.ok(qwen && qwen.unsupported && /TextEncodeQwenImage21/.test(qwen.unsupportedReason),
    "Qwen-Image-2.1 must explain why it cannot run on the bundled ComfyUI");

  console.log("figurine-new-image-presets tests PASS");
}

async function apiTest() {
  const server = require("../server");
  const listener = server.start(0);
  await new Promise((resolve) => listener.once("listening", resolve));
  const base = `http://127.0.0.1:${listener.address().port}`;
  for (const [id, spec] of Object.entries(expected)) {
    const r = await fetch(`${base}/api/presets/${id}/requirements`);
    assert.equal(r.status, 200);
    const d = await r.json();
    assert.ok(Math.abs(d.totalGB - spec.gb) < 0.5,
      `${id}: expected ~${spec.gb}GB, got ${d.totalGB}`);
    assert.equal(d.missing.length, spec.models);
  }
  await new Promise((resolve) => listener.close(resolve));
  listener.stopRunner();
}

main();
apiTest().catch((err) => { console.error(err); process.exit(1); });
