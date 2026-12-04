// tests/workflow.test.js — image workflows keep a UNET dtype ComfyUI accepts
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const presets = JSON.parse(fs.readFileSync(path.join(ROOT, "preset-catalog.json"), "utf8"));
const comfy = require("../comfy");

const noiseWf = comfy.buildWorkflow(
  { workflow: { n: { class_type: "RandomNoise", inputs: { noise_seed: -1 } } } },
  { seed: 123 },
);
assert.equal(noiseWf.n.inputs.noise_seed, 123,
  "seed setting must apply to SamplerCustom/RandomNoise workflows too");

const imgWf = comfy.buildWorkflow(
  { workflow: { n: { class_type: "LoadImage", inputs: { image: "" } } } },
  { inputImage: "edit-source.png" },
);
assert.equal(imgWf.n.inputs.image, "edit-source.png",
  "edit workflows must receive the uploaded image filename");

const stepsWf = comfy.buildWorkflow(
  { workflow: { n: { class_type: "Flux2Scheduler", inputs: { steps: 4, width: 1024, height: 1024 } } } },
  { steps: 9 },
);
assert.equal(stepsWf.n.inputs.steps, 9,
  "steps setting must apply to scheduler nodes, not just KSampler");

const resWf = comfy.buildWorkflow(
  { workflow: { n: { class_type: "EmptyFlux2LatentImage", inputs: { width: 1024, height: 1024, batch_size: 1 } } } },
  { resolution: 512 },
);
assert.equal(resWf.n.inputs.width, 512,
  "chat resolution must override latent image width");
assert.equal(resWf.n.inputs.height, 512,
  "chat resolution must override latent image height");

const badResWf = comfy.buildWorkflow(
  { workflow: { n: { class_type: "EmptyFlux2LatentImage", inputs: { width: 1024, height: 1024, batch_size: 1 } } } },
  { resolution: 640 },
);
assert.equal(badResWf.n.inputs.width, 1024,
  "unsupported resolution must keep the workflow's original width");
assert.equal(badResWf.n.inputs.height, 1024,
  "unsupported resolution must keep the workflow's original height");

const zimage = presets.find((p) => p.name === "Pro 2 Image");
const zWf = comfy.buildWorkflow(zimage, { prompt: "test", steps: 9, cfg: 1 });
const zUnet = Object.values(zWf).find((n) => n.class_type === "UNETLoader");
assert.equal(zUnet.inputs.weight_dtype, "default",
  "UNETLoader must use a dtype ComfyUI accepts (fp16 is not in the allowed list)");

const ernie = presets.find((p) => p.name === "Pro 3 Image");
const ernieWf = comfy.buildWorkflow(ernie, { prompt: "test", steps: 8, cfg: 1 });
const unet = Object.values(ernieWf).find((n) => n.class_type === "UNETLoader");
assert.ok(unet, "ERNIE workflow must have UNETLoader");
assert.equal(unet.inputs.weight_dtype, "default", "UNET must keep a valid dtype on XPU");

const sdxl = presets.find((p) => p.name === "HD Image");
const wf = comfy.buildWorkflow(sdxl, { prompt: "astronaut", steps: 20, cfg: 7 });
const save = Object.values(wf).find((n) => n.class_type === "SaveImage");
assert.ok(save && save.inputs.images[0] !== "98",
  "SaveImage must bypass the black-output SafetyChecker node");

for (const p of presets) {
  if (!p.workflow) continue;
  const built = comfy.buildWorkflow(p, { prompt: "test", steps: 8, cfg: 1 });
  const safetyIds = new Set(Object.entries(built)
    .filter(([, n]) => n.class_type === "SafetyChecker").map(([id]) => id));
  for (const node of Object.values(built)) {
    for (const value of Object.values(node.inputs || {})) {
      if (Array.isArray(value)) assert.ok(!safetyIds.has(String(value[0])),
        `${p.name}: workflow still routes through SafetyChecker`);
    }
  }
}
console.log("figurine-workflow tests PASS");
