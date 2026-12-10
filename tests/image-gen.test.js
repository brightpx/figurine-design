// tests/image-gen.test.js — image generation endpoint reports missing backend clearly
const assert = require("node:assert/strict");
const os = require("node:os");
const path = require("node:path");

process.env.DATA_DIR = path.join(os.tmpdir(), "figurine-imagegen-test-" + process.pid);

const ROOT = path.join(__dirname, "..");

async function main() {
  const comfyPath = require.resolve("../comfy");
require.cache[comfyPath] = {
  id: comfyPath, filename: comfyPath, loaded: true,
  exports: { ensure: async () => false, generate: async () => { throw new Error("should not run"); } },
  children: [], paths: [],
};

const server = require("../server");
  const listener = server.start(0);
  await new Promise((resolve) => listener.once("listening", resolve));
  const base = `http://127.0.0.1:${listener.address().port}`;

  const res = await fetch(base + "/api/generate-image", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ presetId: "sdxl", prompt: "a cat" }),
  });
  // sdxl has missing files in this environment: the missing-models gate
  // (same as /api/generate-edit) rejects before ComfyUI is even touched.
  assert.equal(res.status, 409);
  const body = await res.json();
  assert.equal(body.error, "missing models");
  assert.ok(Array.isArray(body.missing) && body.missing.length > 0);

  // A fully-downloaded preset reaches the backend check (mocked down here).
  const down = await fetch(base + "/api/generate-image", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ presetId: "qwen-image-21-edit-bf16", prompt: "a cat" }),
  });
  assert.equal(down.status, 503);
  const downBody = await down.json();
  assert.match(downBody.error, /ComfyUI/);

  const bad = await fetch(base + "/api/generate-image", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ presetId: "not-real", prompt: "x" }),
  });
  assert.equal(bad.status, 404);

  await new Promise((resolve) => listener.close(resolve));
  listener.stopRunner();
  console.log("figurine-image-gen tests PASS");
}

main().catch((err) => { console.error(err); process.exit(1); });
