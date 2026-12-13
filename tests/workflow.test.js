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

// EmptySD3LatentImage presets (z-image, flux-kontext) must honor chat resolution.
const sd3Wf = comfy.buildWorkflow(
  { workflow: { n: { class_type: "EmptySD3LatentImage", inputs: { width: 1024, height: 1024, batch_size: 1 } } } },
  { resolution: 1536 },
);
assert.equal(sd3Wf.n.inputs.width, 1536,
  "chat resolution must override EmptySD3LatentImage width");
assert.equal(sd3Wf.n.inputs.height, 1536,
  "chat resolution must override EmptySD3LatentImage height");

const sd3BadWf = comfy.buildWorkflow(
  { workflow: { n: { class_type: "EmptySD3LatentImage", inputs: { width: 1024, height: 1024, batch_size: 1 } } } },
  { resolution: 640 },
);
assert.equal(sd3BadWf.n.inputs.width, 1024,
  "unsupported resolution must keep the SD3 latent's original width");
assert.equal(sd3BadWf.n.inputs.height, 1024,
  "unsupported resolution must keep the SD3 latent's original height");

const zResWf = comfy.buildWorkflow(zimage, { prompt: "test", resolution: 1024 });
const zLatent = Object.values(zResWf).find((n) => n.class_type === "EmptySD3LatentImage");
assert.ok(zLatent, "z-image must use an EmptySD3LatentImage node");
assert.equal(zLatent.inputs.width, 1024, "z-image resolution must reach the latent width");
assert.equal(zLatent.inputs.height, 1024, "z-image resolution must reach the latent height");

const kontext = presets.find((p) => p.id === "flux-kontext");
const kResWf = comfy.buildWorkflow(kontext, { prompt: "blue banana", resolution: 512 });
const kLatents = Object.values(kResWf).filter((n) => n.class_type === "EmptySD3LatentImage");
assert.ok(kLatents.length > 0, "flux-kontext must use EmptySD3LatentImage nodes");
for (const node of kLatents) {
  assert.ok(Array.isArray(node.inputs.width) && Array.isArray(node.inputs.height),
    "linked latent dims must be preserved (they derive size from the reference image)");
}
const kText = Object.values(kResWf).filter((n) => n.class_type === "CLIPTextEncode").map((n) => n.inputs.text);
assert.ok(kText.includes("blue banana"), "flux-kontext prompt must reach CLIPTextEncode");

// Rectangular PC resolution must apply per-axis to literal latent dims.
const sdxlRect = comfy.buildWorkflow(sdxl, { prompt: "t", resolution: "768x1024" });
const sdxlLatent = Object.values(sdxlRect).find((n) => n.class_type === "EmptyLatentImage");
assert.equal(sdxlLatent.inputs.width, 768, "PC WxH width must reach the latent");
assert.equal(sdxlLatent.inputs.height, 1024, "PC WxH height must reach the latent");

// Flux T2I size constants (titled IntMathOperation) must follow resolution.
const fluxT2i = presets.find((p) => p.id === "flux");
const fluxWf = comfy.buildWorkflow(fluxT2i, { prompt: "t", resolution: 512 });
const fluxWidth = Object.values(fluxWf).find((n) => n.class_type === "IntMathOperation" && n._meta && n._meta.title === "width");
const fluxHeight = Object.values(fluxWf).find((n) => n.class_type === "IntMathOperation" && n._meta && n._meta.title === "height");
assert.equal(fluxWidth.inputs.a, 512, "flux width constant must follow resolution");
assert.equal(fluxHeight.inputs.a, 512, "flux height constant must follow resolution");

const kleinEdit = presets.find((p) => p.id === "flux2-klein-edit");
const keWf = comfy.buildWorkflow(kleinEdit, { prompt: "blue banana", resolution: 512 });
const keLatent = Object.values(keWf).find((n) => n.class_type === "EmptyFlux2LatentImage");
assert.ok(keLatent && Array.isArray(keLatent.inputs.width) && Array.isArray(keLatent.inputs.height),
  "flux2-klein-edit linked latent dims must be preserved");
const keText = Object.values(keWf).filter((n) => n.class_type === "CLIPTextEncode").map((n) => n.inputs.text);
assert.ok(keText.includes("blue banana"), "flux2-klein-edit prompt must reach CLIPTextEncode");

// Dual-reference outfit edit: the LoadImage whose title matches /reference/i
// takes opts.refImage while the main slot keeps opts.inputImage.
const refTitleWf = comfy.buildWorkflow(
  { workflow: {
    a: { class_type: "LoadImage", inputs: { image: "" }, _meta: { title: "Load Image" } },
    b: { class_type: "LoadImage", inputs: { image: "" }, _meta: { title: "Load Reference Image" } },
  } },
  { inputImage: "person.png", refImage: "outfit.png" },
);
assert.equal(refTitleWf.a.inputs.image, "person.png",
  "main LoadImage keeps the source image when a reference slot exists");
assert.equal(refTitleWf.b.inputs.image, "outfit.png",
  "reference-titled LoadImage receives opts.refImage");

// No /reference/ title: the second LoadImage overall is the reference slot.
const refSecondWf = comfy.buildWorkflow(
  { workflow: {
    a: { class_type: "LoadImage", inputs: { image: "" }, _meta: { title: "Load Image" } },
    b: { class_type: "LoadImage", inputs: { image: "" }, _meta: { title: "Load Image 2" } },
  } },
  { inputImage: "person.png", refImage: "outfit.png" },
);
assert.equal(refSecondWf.a.inputs.image, "person.png",
  "first LoadImage keeps the source image in the fallback split");
assert.equal(refSecondWf.b.inputs.image, "outfit.png",
  "second LoadImage overall receives opts.refImage without a title match");

// Missing refImage: single-image path unchanged — both slots get the source.
const refMissingWf = comfy.buildWorkflow(
  { workflow: {
    a: { class_type: "LoadImage", inputs: { image: "" }, _meta: { title: "Load Image" } },
    b: { class_type: "LoadImage", inputs: { image: "" }, _meta: { title: "Load Reference Image" } },
  } },
  { inputImage: "person.png" },
);
assert.equal(refMissingWf.a.inputs.image, "person.png",
  "main LoadImage keeps the source image without a refImage");
assert.equal(refMissingWf.b.inputs.image, "person.png",
  "reference slot falls back to the source image without a refImage");

// Mask nodes are never reference slots, even with a matching position.
const refMaskWf = comfy.buildWorkflow(
  { workflow: {
    a: { class_type: "LoadImage", inputs: { image: "" }, _meta: { title: "Load Image" } },
    m: { class_type: "LoadImage", inputs: { image: "" }, _meta: { title: "Load Mask" } },
    b: { class_type: "LoadImage", inputs: { image: "" }, _meta: { title: "Load Reference Image" } },
  } },
  { inputImage: "person.png", maskImage: "mask.png", refImage: "outfit.png" },
);
assert.equal(refMaskWf.a.inputs.image, "person.png",
  "main LoadImage keeps the source image alongside mask + reference");
assert.equal(refMaskWf.m.inputs.image, "mask.png",
  "mask LoadImage still receives the mask image");
assert.equal(refMaskWf.b.inputs.image, "outfit.png",
  "reference LoadImage receives opts.refImage alongside a mask");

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
