// tests/model-catalog.test.js — model catalog is available and marks installed models
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

process.env.DATA_DIR = path.join(os.tmpdir(), "figurine-models-test-" + process.pid);
// Isolate installed-model detection from whatever is on this machine.
process.env.PLAYGROUND_MODELS = path.join(os.tmpdir(), "figurine-models-root-" + process.pid);
const sdxlDir = path.join(process.env.PLAYGROUND_MODELS, "checkpoints", "RunDiffusion---Juggernaut-XL-v9");
fs.mkdirSync(sdxlDir, { recursive: true });
fs.writeFileSync(path.join(sdxlDir, "Juggernaut-XL_v9_RunDiffusionPhoto_v2.safetensors"), "fixture");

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

  const sdxl = data.models.find((m) => m.name.includes("Juggernaut-XL_v9_RunDiffusionPhoto_v2"));
  assert.ok(sdxl, "SDXL must be in the catalog from preset requiredModels");
  assert.equal(sdxl.installed, true, "installed SDXL weights must be detected");

  // ComfyUI never uses the OpenVINO repackaging; it has no filename to download.
  const hdReq = await (await fetch(base + "/api/presets/sdxl/requirements")).json();
  assert.ok(!hdReq.missing.some((m) => m.type === "openvino-image"),
    "OpenVINO entries must not be requested by the ComfyUI model popup");

  const flux2 = data.models.find((m) => m.name.includes("FLUX.2-klein-4b"));
  assert.ok(flux2, "Flux2 Klein must be in the catalog even if not installed");
  assert.equal(flux2.installed, false);

  const bad = await fetch(base + "/api/models/download", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: "not-a-model" }),
  });
  assert.equal(bad.status, 404, "unknown model id must be rejected");

  const req = await fetch(base + "/api/presets/ernie-image/requirements");
  assert.equal(req.status, 200);
  const need = await req.json();
  assert.ok(Array.isArray(need.missing), "requirements must list missing models");
  assert.ok(need.totalGB >= 0);

  // Upscale models must resolve under ComfyUI's scanned folder name
  // (`upscale_models`), not the catalog's short type (`upscale`): the
  // downloader otherwise stores the file where UpscaleModelLoader can't see it.
  const modelCatalog = require("../model-catalog");
  const upscalePath = modelCatalog.installedPath({
    name: "Comfy-Org/Real-ESRGAN_repackaged/RealESRGAN_x4plus.safetensors",
    type: "upscale",
  });
  assert.ok(upscalePath.includes("upscale_models"),
    "upscale entries must install under upscale_models, got " + upscalePath);
  assert.ok(!/[\\/]upscale[\\/]/.test(upscalePath),
    "upscale entries must not install under the unscanned upscale folder");

  await new Promise((resolve) => listener.close(resolve));
  listener.stopRunner();
  console.log("figurine-model-catalog tests PASS");
}

main().catch((err) => { console.error(err); process.exit(1); });
