// tests/model-catalog.test.js — model catalog is available and marks installed models
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

process.env.DATA_DIR = path.join(os.tmpdir(), "figurine-models-test-" + process.pid);

const ROOT = path.join(__dirname, "..");

async function main() {
  const server = require("../server");
  const listener = server.start(0);
  await new Promise((resolve) => listener.once("listening", resolve));
  const base = `http://127.0.0.1:${listener.address().port}`;

  const res = await fetch(base + "/api/models");
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.ok(Array.isArray(data.models), "response must contain models array");

  const hy = data.models.find((m) => m.name.includes("tencent/Hunyuan3D-2/hunyuan3d-dit-v2-0"));
  assert.ok(hy, "Hunyuan3D-2 must be in the catalog from preset requiredModels");
  assert.equal(hy.installed, true, "installed Hunyuan weights must be detected");

  const flux2 = data.models.find((m) => m.name.includes("FLUX.2-klein-4b"));
  assert.ok(flux2, "Flux2 Klein must be in the catalog even if not installed");
  assert.equal(flux2.installed, false);

  const bad = await fetch(base + "/api/models/download", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: "not-a-model" }),
  });
  assert.equal(bad.status, 404, "unknown model id must be rejected");

  await new Promise((resolve) => listener.close(resolve));
  listener.stopRunner();
  console.log("figurine-model-catalog tests PASS");
}

main().catch((err) => { console.error(err); process.exit(1); });
