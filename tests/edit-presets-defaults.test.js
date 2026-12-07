"use strict";

// tests/edit-presets-defaults.test.js — audit pins for every edit-images preset.
// Table-driven: supported presets keep complete graphs + consistent defaults;
// broken presets are honestly marked unsupported with a reason.

const assert = require("node:assert/strict");
const comfy = require("../comfy");
const presets = require("../preset-catalog.json");

const byId = (id) => {
  const p = presets.find((x) => x.id === id);
  assert.ok(p, `preset ${id} must exist`);
  return p;
};

const nodes = (wf) => Object.values(wf || {});
const ofType = (wf, type) => nodes(wf).filter((n) => n.class_type === type);
const hasType = (wf, type) => ofType(wf, type).length > 0;

// Sampler-affecting defaults we pin per preset. `setting` finds the catalog
// entry; `node`/`field` finds the workflow value; both must agree.
// settingName/nodeTitle metadata is NOT consumed at runtime in this app —
// PC keys come from labels and server passes steps/cfg/denoise/resolution
// through to comfy.buildWorkflow — so we pin defaultValue vs workflow.
const SUPPORTED = [
  {
    id: "flux-kontext",
    modelClass: "flux1-dev-kontext (distilled reference edit) + alimama FLUX.1-Turbo-Alpha LoRA",
    requiredNodes: ["UNETLoader", "DualCLIPLoader", "VAELoader", "LoraLoader",
      "FluxGuidance", "BasicScheduler", "KSamplerSelect", "SamplerCustomAdvanced",
      "BasicGuider", "ReferenceLatent", "VAEEncode", "VAEDecode", "CLIPTextEncode", "LoadImage", "SaveImage"],
    loaders: ["UNETLoader", "DualCLIPLoader", "VAELoader", "LoraLoader"],
    loraStrength: 1,
    guidance: 2.5,
    checks: [
      { name: "steps", setting: { name: "inferenceSteps" }, node: "BasicScheduler", field: "steps", value: 6 },
    ],
  },
  {
    id: "flux2-klein-edit",
    modelClass: "FLUX.2 Klein 4B distilled reference edit",
    requiredNodes: ["UNETLoader", "CLIPLoader", "VAELoader", "CFGGuider", "Flux2Scheduler",
      "KSamplerSelect", "SamplerCustomAdvanced", "EmptyFlux2LatentImage", "ReferenceLatent",
      "VAEEncode", "VAEDecode", "CLIPTextEncode", "LoadImage", "SaveImage"],
    loaders: ["UNETLoader", "CLIPLoader", "VAELoader"],
    checks: [
      { name: "steps", setting: { name: "inferenceSteps" }, node: "Flux2Scheduler", field: "steps", value: 4 },
      { name: "cfg", node: "CFGGuider", field: "cfg", value: 1, workflowOnly: true },
    ],
  },
  {
    id: "flux2-klein-4b-edit",
    modelClass: "FLUX.2 Klein 4B distilled reference edit (app-built)",
    requiredNodes: ["UNETLoader", "CLIPLoader", "VAELoader", "CFGGuider", "Flux2Scheduler",
      "KSamplerSelect", "SamplerCustomAdvanced", "EmptyFlux2LatentImage", "ReferenceLatent",
      "VAEEncode", "VAEDecode", "CLIPTextEncode", "LoadImage", "SaveImage"],
    loaders: ["UNETLoader", "CLIPLoader", "VAELoader"],
    checks: [
      { name: "steps", setting: { name: "steps" }, node: "Flux2Scheduler", field: "steps", value: 4 },
      { name: "cfg", node: "CFGGuider", field: "cfg", value: 1, workflowOnly: true },
    ],
  },
  {
    id: "qwen-image-21-edit",
    modelClass: "Qwen-Image-2.1 distilled (4-step Lightning LoRA)",
    requiredNodes: ["UNETLoader", "CLIPLoader", "VAELoader", "LoraLoaderModelOnly",
      "TextEncodeQwenImage21", "QwenImage21Cache", "KSampler", "VAEDecode", "LoadImage", "SaveImage"],
    loaders: ["UNETLoader", "CLIPLoader", "VAELoader", "LoraLoaderModelOnly"],
    checks: [
      { name: "steps", setting: { name: "steps" }, node: "KSampler", field: "steps", value: 4 },
      { name: "cfg", setting: { name: "cfg", value: "1" }, node: "KSampler", field: "cfg", value: 1 },
      { name: "denoise", node: "KSampler", field: "denoise", value: 1, workflowOnly: true },
    ],
  },
  {
    id: "qwen-image-21-edit-25",
    modelClass: "Qwen-Image-2.1 base (no Lightning), 25 steps",
    requiredNodes: ["UNETLoader", "CLIPLoader", "VAELoader",
      "TextEncodeQwenImage21", "QwenImage21Cache", "KSampler", "VAEDecode", "LoadImage", "SaveImage"],
    loaders: ["UNETLoader", "CLIPLoader", "VAELoader"],
    checks: [
      { name: "steps", setting: { name: "steps" }, node: "KSampler", field: "steps", value: 25 },
      { name: "cfg", setting: { name: "cfg", value: "1" }, node: "KSampler", field: "cfg", value: 1 },
      { name: "denoise", node: "KSampler", field: "denoise", value: 1, workflowOnly: true },
    ],
  },
  {
    id: "qwen-image-21-edit-bf16",
    modelClass: "Qwen-Image-2.1 BF16 base (no Lightning), 25 steps, official Comfy-Org template",
    requiredNodes: ["UNETLoader", "CLIPLoader", "VAELoader",
      "TextEncodeQwenImage21", "QwenImage21Cache", "KSampler", "VAEDecode", "LoadImage", "SaveImage"],
    loaders: ["UNETLoader", "CLIPLoader", "VAELoader"],
    checks: [
      { name: "steps", setting: { name: "steps" }, node: "KSampler", field: "steps", value: 25 },
      { name: "cfg", setting: { name: "cfg", value: "1" }, node: "KSampler", field: "cfg", value: 1 },
      { name: "denoise", node: "KSampler", field: "denoise", value: 1, workflowOnly: true },
    ],
  },
  {
    id: "krea2-noct-edit",
    modelClass: "Krea 2 Noct distilled img2img (traditional re-noising, no reference conditioning)",
    requiredNodes: ["UNETLoader", "CLIPLoader", "VAELoader", "KSampler", "VAEEncode", "VAEDecode",
      "ConditioningZeroOut", "CLIPTextEncode", "LoadImage", "SaveImage", "ImageScaleToTotalPixels"],
    loaders: ["UNETLoader", "CLIPLoader", "VAELoader"],
    checks: [
      { name: "steps", setting: { name: "steps" }, node: "KSampler", field: "steps", value: 8 },
      { name: "cfg", node: "KSampler", field: "cfg", value: 1, workflowOnly: true },
      { name: "denoise", setting: { name: "denoise", label: "Denoise" }, node: "KSampler", field: "denoise", value: 0.6 },
    ],
  },
  {
    id: "sketchtophoto-hd",
    modelClass: "SDXL (Juggernaut XL) + Canny ControlNet img2img",
    requiredNodes: ["CheckpointLoaderSimple", "CLIPTextEncode", "KSampler", "EmptyLatentImage",
      "VAEDecode", "SaveImage", "LoadImage", "ControlNetLoader", "Canny", "ControlNetApplyAdvanced"],
    loaders: ["CheckpointLoaderSimple", "ControlNetLoader"],
    checks: [
      { name: "steps", setting: { name: "inferenceSteps" }, node: "KSampler", field: "steps", value: 20 },
      { name: "cfg", node: "KSampler", field: "cfg", value: 6, workflowOnly: true },
      { name: "denoise", node: "KSampler", field: "denoise", value: 1, workflowOnly: true },
    ],
  },
  {
    id: "upscale",
    modelClass: "RealESRGAN x4 upscaler + rescale (no sampler)",
    requiredNodes: ["UpscaleModelLoader", "ImageUpscaleWithModel", "ImageScaleBy", "LoadImage", "SaveImage"],
    loaders: ["UpscaleModelLoader"],
    checks: [],
  },
  {
    id: "lustify-sdxl-inpaint",
    modelClass: "LUSTIFY v2.0 SDXL inpainting checkpoint (single-file)",
    requiredNodes: ["CheckpointLoaderSimple", "LoadImage", "ImageScale", "ImageToMask",
      "VAEEncodeForInpaint", "CLIPTextEncode", "KSampler", "VAEDecode", "SaveImage", "SafetyChecker"],
    loaders: ["CheckpointLoaderSimple"],
    checks: [
      { name: "steps", setting: { name: "steps" }, node: "KSampler", field: "steps", value: 25 },
      { name: "cfg", node: "KSampler", field: "cfg", value: 7, workflowOnly: true },
      { name: "denoise", node: "KSampler", field: "denoise", value: 1, workflowOnly: true },
    ],
  },
];

// Broken presets: cannot run as-is in the installed ComfyUI → honest unsupported.
const UNSUPPORTED = [
  { id: "inpaint", why: "KSampler/VAE reference nodes 11/12/9 + VAE node 4 are absent; no checkpoint/clip/vae loader" },
  { id: "outpaint", why: "workflow is empty {}" },
  { id: "colorize", why: "DDColor_Colorize node is not installed in ComfyUI" },
  { id: "copyface", why: "ReActorFaceSwap node is not installed in ComfyUI" },
  { id: "qwen-image-21-edit-rapid-nvfp4", why: "NVFP4 GGUF text encoder arch 'qwen2' rejected by installed ComfyUI-GGUF (Unexpected text model architecture type in GGUF file); no NVFP4 dequantizer for XPU in this build" },
];

const EDIT_IDS = [...SUPPORTED.map((s) => s.id), ...UNSUPPORTED.map((u) => u.id)];

// faceswaphd is create-images; marked unsupported per audit evidence.
const FACESWAPHD = byId("faceswaphd");

function findSetting(preset, { name, label, value }) {
  const list = preset.settings || [];
  let s = null;
  if (name) s = list.find((x) => x.settingName === name) || null;
  if (!s && label) s = list.find((x) => x.label === label) || null;
  assert.ok(s, `${preset.id}: setting ${name || label} must exist`);
  if (value !== undefined) {
    assert.equal(String(s.defaultValue), String(value),
      `${preset.id}: setting ${name || label} default ${s.defaultValue} must equal ${value}`);
  }
  return s;
}

function main() {
  // Scope sanity: every edit-images preset is covered, nothing 3D.
  assert.deepEqual([...EDIT_IDS].sort(), [
    "colorize", "copyface", "flux-kontext", "flux2-klein-4b-edit", "flux2-klein-edit",
    "inpaint", "krea2-noct-edit", "lustify-sdxl-inpaint", "outpaint", "qwen-image-21-edit",
    "qwen-image-21-edit-25", "qwen-image-21-edit-bf16", "qwen-image-21-edit-rapid-nvfp4",
    "sketchtophoto-hd", "upscale",
  ], "in-scope table must cover every edit-images preset in the task");

  for (const id of EDIT_IDS) {
    const p = byId(id);
    assert.equal(p.category, "edit-images", `${id}: category`);
  }

  // ---- Supported presets -------------------------------------------------
  for (const spec of SUPPORTED) {
    const p = byId(spec.id);
    assert.notEqual(p.unsupported, true, `${spec.id}: must be supported`);
    const wf = p.workflow || {};
    assert.ok(Object.keys(wf).length > 0, `${spec.id}: workflow must not be empty`);

    // Graph completeness: required loader/pipeline nodes by class_type.
    for (const type of spec.requiredNodes) {
      assert.ok(hasType(wf, type), `${spec.id}: workflow must contain a ${type} node`);
    }
    for (const type of spec.loaders) {
      assert.ok(hasType(wf, type), `${spec.id}: model loader ${type} must be wired in`);
    }
    // SaveImage must be fed; no dangling output requirement in this app.
    assert.ok(hasType(wf, "SaveImage"), `${spec.id}: SaveImage output`);

    // flux-kontext: turbo LoRA actually in graph, strength 1, guidance 2.5, beta scheduler.
    if (spec.id === "flux-kontext") {
      const lora = ofType(wf, "LoraLoader")[0];
      assert.match(lora.inputs.lora_name, /FLUX\.1-Turbo-Alpha/, "alimama Turbo Alpha LoRA");
      assert.equal(lora.inputs.strength_model, 1, "LoRA strength_model 1");
      assert.equal(lora.inputs.strength_clip, 1, "LoRA strength_clip 1");
      assert.equal(ofType(wf, "FluxGuidance")[0].inputs.guidance, spec.guidance, "FluxGuidance 2.5");
      assert.equal(ofType(wf, "BasicScheduler")[0].inputs.scheduler, "beta", "BasicScheduler beta");
      assert.equal(ofType(wf, "KSamplerSelect")[0].inputs.sampler_name, "euler", "KSamplerSelect euler");
      assert.ok(hasType(wf, "ReferenceLatent"), "Kontext reference latent");
      const unet = ofType(wf, "UNETLoader")[0];
      assert.match(unet.inputs.unet_name, /flux1-dev-kontext_fp8_scaled/, "flux1-dev-kontext fp8");
    }

    // krea2-noct-edit: euler/simple scheduler pinned too.
    if (spec.id === "krea2-noct-edit") {
      const ks = ofType(wf, "KSampler")[0].inputs;
      assert.equal(ks.sampler_name, "euler");
      assert.equal(ks.scheduler, "simple");
    }

    // sketchtophoto-hd: dpmpp_2m_sde / karras + 896² latent.
    if (spec.id === "sketchtophoto-hd") {
      const ks = ofType(wf, "KSampler")[0].inputs;
      assert.equal(ks.sampler_name, "dpmpp_2m_sde");
      assert.equal(ks.scheduler, "karras");
      const latent = ofType(wf, "EmptyLatentImage")[0].inputs;
      assert.equal(latent.width, 896);
      assert.equal(latent.height, 896);
      // Canny thresholds: setting defaults match workflow literals (not runtime-wired).
      const canny = ofType(wf, "Canny")[0].inputs;
      assert.equal(canny.low_threshold, 0.14);
      assert.equal(canny.high_threshold, 0.4);
      const low = (p.settings || []).find((s) => s.label === "Canny - Low Threshold");
      const high = (p.settings || []).find((s) => s.label === "Canny - High Threshold");
      assert.equal(low.defaultValue, canny.low_threshold, "Canny low_threshold setting == workflow");
      assert.equal(high.defaultValue, canny.high_threshold, "Canny high_threshold setting == workflow");
      const cn = ofType(wf, "ControlNetApplyAdvanced")[0];
      const strength = (p.settings || []).find((s) => s.label === "ControlNet - Strength");
      assert.equal(strength.defaultValue, cn.inputs.strength, "ControlNet strength setting == workflow");
    }

    // Settings-vs-workflow sampler consistency (steps/cfg/denoise).
    for (const c of spec.checks) {
      const node = ofType(wf, c.node)[0];
      assert.ok(node, `${spec.id}: node ${c.node}`);
      const actual = node.inputs[c.field];
      assert.equal(Number(actual), Number(c.value),
        `${spec.id}: workflow ${c.node}.${c.field}=${actual} must equal ${c.value}`);
      if (!c.workflowOnly) {
        const s = findSetting(p, c.setting);
        assert.equal(Number(s.defaultValue), Number(c.value),
          `${spec.id}: setting ${c.setting.name || c.setting.label} default ${s.defaultValue} must equal workflow ${c.value}`);
      }
    }

    // PC staging: a supported preset whose graph consumes a source image must
    // opt into /api/generate-edit, else PC drops the picked file silently.
    const hasLoadImage = hasType(wf, "LoadImage");
    if (hasLoadImage) {
      assert.equal(p.uploadImage, true,
        `${spec.id}: workflow has LoadImage → uploadImage must be true (PC stages source via /api/generate-edit)`);
    }

    // buildWorkflow: prompt injection + LoadImage wiring + no linked-dim clobber.
    const built = comfy.buildWorkflow(p, {
      prompt: "ZZ_TEST_PROMPT", inputImage: "zz-source.png", seed: 1234,
    });
    if (p.id !== "upscale") { // upscaler has no text conditioning at all
      const promptHit =
        ofType(built, "CLIPTextEncode").some((n) => String(n.inputs.text || "").includes("ZZ_TEST_PROMPT")) ||
        ofType(built, "TextEncodeQwenImage21").some((n) => String(n.inputs.prompt || "").includes("ZZ_TEST_PROMPT"));
      assert.ok(promptHit, `${spec.id}: prompt must be injected`);
    }
    if (hasLoadImage) {
      const loads = ofType(built, "LoadImage");
      assert.ok(loads.length > 0, `${spec.id}: LoadImage kept`);
      // Mask-titled LoadImage (inpaint) receives the separate mask upload, never
      // the source; with no maskImage opt it stays untouched (lustify test pins
      // the with-mask path).
      const isMaskLoad = (n) => /mask/i.test(String((n._meta && n._meta.title) || ""));
      assert.ok(loads.filter((n) => !isMaskLoad(n)).every((n) => n.inputs.image === "zz-source.png"),
        `${spec.id}: source LoadImage must receive uploaded source`);
      assert.ok(loads.filter(isMaskLoad).every((n) => n.inputs.image !== "zz-source.png"),
        `${spec.id}: mask LoadImage must never receive the source image`);
    }
    // Non-negative CLIPTextEncode stays injected; negative is never overwritten with prompt.
    const negatives = ofType(built, "CLIPTextEncode").filter((n) =>
      (n._meta && n._meta.fixedNegative) || /negative/i.test(String((n._meta && n._meta.title) || "")));
    for (const n of negatives) assert.ok(!String(n.inputs.text || "").includes("ZZ_TEST_PROMPT"),
      `${spec.id}: negative conditioning untouched`);

    // upscale: RealESRGAN x4 + linked PrimitiveFloat factor (default 2 via PC setting).
    if (spec.id === "upscale") {
      const loader = ofType(wf, "UpscaleModelLoader")[0].inputs;
      assert.match(String(loader.model_name), /RealESRGAN_x4plus/, "RealESRGAN x4 model");
      assert.ok(hasType(wf, "ImageUpscaleWithModel"), "ImageUpscaleWithModel");
      assert.ok(hasType(wf, "ImageScaleBy"), "ImageScaleBy");
      const scaleBy = ofType(wf, "ImageScaleBy")[0].inputs;
      assert.ok(Array.isArray(scaleBy.scale_by), "ImageScaleBy factor is linked");
      // scale_by ← CM_FloatBinaryOperation(op=Div, b=4) ← PrimitiveFloat(=2) → total ×(factor/4)
      const div = ofType(wf, "CM_FloatBinaryOperation").find((n) => n.inputs.op === "Div");
      const divId = Object.keys(wf).find((k) => wf[k] === div);
      assert.equal(scaleBy.scale_by[0], divId, "scale_by links the Div node");
      assert.equal(div.inputs.b, 4, "Div b=4 (RealESRGAN already x4)");
      const factorNode = ofType(wf, "PrimitiveFloat")[0];
      assert.ok(Array.isArray(div.inputs.a) && div.inputs.a[0] === Object.keys(wf).find((k) => wf[k] === factorNode),
        "Div input links PrimitiveFloat");
      assert.equal(factorNode.inputs.value, 2, "PrimitiveFloat factor default 2");
      const factorSetting = (p.settings || []).find((s) => s.label === "Upscale Factor");
      assert.equal(factorSetting.defaultValue, 2, "Upscale Factor setting default 2");
    }

    // Resolution override must never overwrite linked latent dims ([node, slot]).
    const linkedBefore = JSON.stringify(
      nodes(wf).flatMap((n) => [n.inputs && n.inputs.width, n.inputs && n.inputs.height])
        .filter((v) => Array.isArray(v)));
    const builtRes = comfy.buildWorkflow(p, { prompt: "x", inputImage: "s.png", resolution: "512x512", seed: 1 });
    const linkedAfter = JSON.stringify(
      nodes(builtRes).flatMap((n) => [n.inputs && n.inputs.width, n.inputs && n.inputs.height])
        .filter((v) => Array.isArray(v)));
    assert.equal(linkedAfter, linkedBefore, `${spec.id}: linked latent dims must not be overwritten`);
    // Latent nodes that were linked stay linked (no literal square injected).
    for (const n of nodes(builtRes)) {
      if (!["EmptyLatentImage", "EmptyFlux2LatentImage", "EmptySD3LatentImage", "Flux2Scheduler"].includes(n.class_type)) continue;
      const orig = ofType(wf, n.class_type)[0];
      if (orig && Array.isArray(orig.inputs.width)) {
        assert.ok(Array.isArray(n.inputs.width), `${spec.id}: linked width stays linked`);
      }
    }
  }

  // ---- Unsupported presets -----------------------------------------------
  for (const u of UNSUPPORTED) {
    const p = byId(u.id);
    assert.equal(p.unsupported, true, `${u.id}: unsupported must be true (${u.why})`);
    assert.equal(typeof p.unsupportedReason, "string", `${u.id}: unsupportedReason string`);
    assert.ok(p.unsupportedReason.trim().length > 0, `${u.id}: unsupportedReason non-empty`);
  }

  // ---- PC/Chat filtering works on unsupported ----------------------------
  const chatContext = require("../public/chat-context");
  const grouped = chatContext.groupPresets(presets);
  const pickable = grouped.flatMap((g) => g.presets.map((p) => p.id));
  for (const u of UNSUPPORTED) assert.ok(!pickable.includes(u.id), `chat picker excludes ${u.id}`);
  for (const s of SUPPORTED) assert.ok(pickable.includes(s.id), `chat picker offers ${s.id}`);

  // ---- faceswaphd (create-images): marked unsupported per audit evidence ---
  assert.equal(FACESWAPHD.category, "create-images");
  assert.equal(FACESWAPHD.unsupported, true, "faceswaphd unsupported: ReActorFaceSwap missing + dangling link");
  assert.equal(typeof FACESWAPHD.unsupportedReason, "string");
  assert.ok(FACESWAPHD.unsupportedReason.trim().length > 0, "faceswaphd unsupportedReason non-empty");
  assert.ok(!pickable.includes("faceswaphd"), "chat picker excludes faceswaphd");

  console.log("figurine-edit-presets-defaults tests PASS");
}

async function serverGuardTest() {
  // Unsupported presets cannot be queued through the generation endpoints.
  const os = require("os");
  const path = require("path");
  process.env.DATA_DIR = path.join(os.tmpdir(), "fig-edit-unsupported-" + process.pid);
  const server = require("../server");
  const listener = server.app.listen(0);
  await new Promise((r) => listener.once("listening", r));
  const base = `http://127.0.0.1:${listener.address().port}`;
  try {
    for (const id of ["inpaint", "outpaint", "colorize", "copyface", "qwen-image-21-edit-rapid-nvfp4"]) {
      // edit-images go through /api/generate-edit...
      const form = new FormData();
      form.append("presetId", id);
      form.append("fullBody", new Blob([Buffer.from("x")], { type: "image/png" }), "src.png");
      form.append("params", JSON.stringify({ prompt: "x" }));
      const editRes = await fetch(base + "/api/generate-edit", { method: "POST", body: form });
      assert.ok(editRes.status === 400 || editRes.status === 404,
        `${id}: generate-edit must reject unsupported (got ${editRes.status})`);
      // ...and nothing forces a job through /api/generate-image either.
      const imgRes = await fetch(base + "/api/generate-image", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ presetId: id, prompt: "x" }),
      });
      assert.ok(imgRes.status === 400 || imgRes.status === 404,
        `${id}: generate-image must reject unsupported (got ${imgRes.status})`);
    }
    console.log("figurine-edit-presets-defaults server-guard tests PASS");
  } finally {
    await new Promise((r) => listener.close(r));
  }
}

main();
serverGuardTest().catch((e) => { console.error(e); process.exitCode = 1; });
