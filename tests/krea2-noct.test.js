"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

async function main() {
  const tmp = path.join(os.tmpdir(), "fig-krea2-noct-" + process.pid);
  process.env.DATA_DIR = path.join(tmp, "data");
  process.env.PLAYGROUND_MODELS = path.join(tmp, "playground");
  process.env.HF_HUB_CACHE = path.join(tmp, "hf");
  fs.rmSync(tmp, { recursive: true, force: true });

  const modelCatalog = require("../model-catalog");
  const preset = require("../preset-catalog.json").find((p) => p.id === "krea2-noct");
  assert.ok(preset, "Krea2 Noct preset must exist");
  assert.equal(preset.category, "create-images");
  assert.equal(preset.mediaType, "image");
  assert.equal(preset.unsupported, false);
  assert.equal(preset.requiredModels.length, 3, "Noct reuses the Krea2 encoder and VAE");

  const name = "Noctaluna/Krea2-Noct-Uncensored/KreaNoct_V4_int8_convrot.safetensors";
  const entry = modelCatalog.all().find((m) => m.name === name);
  assert.ok(entry, "catalog must contain the Noct V4 DiT");
  assert.equal(entry.type, "unet");
  assert.equal(entry.filename, "KreaNoct_V4_int8_convrot.safetensors");
  assert.equal(entry.id, Buffer.from(`unet::${name}`).toString("base64"));
  assert.ok(Math.abs(entry.gb - 12.57) < 0.2, `gb must be ~12.57, got ${entry.gb}`);
  assert.equal(path.basename(modelCatalog.installedPath(entry)), "KreaNoct_V4_int8_convrot.safetensors");
  assert.ok(modelCatalog.installedPath(entry).startsWith("D:\\figurine-models"),
    "Noct DiT must be stored on drive D (C: is full)");

  const unet = Object.values(preset.workflow).find((n) => n.class_type === "UNETLoader");
  assert.equal(unet.inputs.unet_name,
    "Noctaluna---Krea2-Noct-Uncensored\\KreaNoct_V4_int8_convrot.safetensors");
  const sampler = Object.values(preset.workflow).find((n) => n.class_type === "KSampler");
  assert.equal(sampler.inputs.steps, 8);
  assert.equal(sampler.inputs.cfg, 1);
  assert.equal(sampler.inputs.sampler_name, "euler");
  assert.equal(sampler.inputs.scheduler, "simple");

  // Authorrecommended stack: fp8_scaled encoder (not the Turbo int8_convrot)
  // and a 1024x1536 portrait default.
  const encoderName = "Comfy-Org/Krea-2/text_encoders/qwen3vl_4b_fp8_scaled.safetensors";
  const encoder = modelCatalog.all().find((m) => m.name === encoderName);
  assert.ok(encoder, "catalog must contain the fp8_scaled text encoder");
  assert.equal(encoder.type, "clip");
  assert.ok(modelCatalog.installedPath(encoder).startsWith("D:\\figurine-models"),
    "fp8 encoder must also live on drive D");
  assert.ok(preset.requiredModels.some((m) => m.model === encoderName),
    "preset must require the fp8_scaled encoder");
  const clip = Object.values(preset.workflow).find((n) => n.class_type === "CLIPLoader");
  assert.match(clip.inputs.clip_name, /qwen3vl_4b_fp8_scaled/);
  const latent = Object.values(preset.workflow).find((n) => n.class_type === "EmptyLatentImage");
  assert.equal(latent.inputs.width, 1024);
  assert.equal(latent.inputs.height, 1536);
  const resSetting = preset.settings.find((s) => s.settingName === "resolution");
  assert.equal(resSetting.defaultValue, "768x1024", "smaller portrait default; 1024x1536 remains selectable");

  // --- Krea2 Noct Edit: img2img edit preset reusing the Noct T2I stack -----
  const comfy = require("../comfy");
  const editPreset = require("../preset-catalog.json").find((p) => p.id === "krea2-noct-edit");
  assert.ok(editPreset, "Krea2 Noct Edit preset must exist");
  assert.equal(editPreset.name, "Krea2 Noct Edit");
  assert.equal(editPreset.category, "edit-images");
  assert.equal(editPreset.mediaType, "image");
  assert.equal(editPreset.uploadImage, true);
  assert.equal(editPreset.unsupported, false);
  assert.equal(editPreset.unsupportedReason, null);
  assert.ok(Array.isArray(editPreset.variants) && editPreset.variants.length === 0, "no variants");
  assert.deepEqual(editPreset.requiredModels, preset.requiredModels,
    "edit preset must require the same 3 models as Krea2 Noct T2I");

  // Settings mirror flux2-klein-4b-edit / krea2-noct; NO resolution setting.
  const inputImageSetting = editPreset.settings.find((s) => s.type === "image");
  assert.ok(inputImageSetting, "must expose an Input Image setting");
  assert.equal(inputImageSetting.nodeTitle, "Load Image");
  assert.equal(inputImageSetting.nodeInput, "image");
  assert.ok(editPreset.settings.some((s) => s.settingName === "prompt" && s.type === "string"), "Prompt setting");
  const seedSetting = editPreset.settings.find((s) => s.settingName === "seed");
  assert.ok(seedSetting && seedSetting.type === "number" && seedSetting.defaultValue === -1, "Seed -1");
  const stepsSetting = editPreset.settings.find((s) => s.settingName === "steps");
  assert.ok(stepsSetting && stepsSetting.defaultValue === 8 && stepsSetting.displayed === false, "8 steps hidden");
  const batchSetting = editPreset.settings.find((s) => s.settingName === "batchSize");
  assert.ok(batchSetting && batchSetting.defaultValue === 1, "batch size 1");
  const previewSetting = editPreset.settings.find((s) => s.settingName === "showPreview");
  assert.ok(previewSetting && previewSetting.type === "boolean" && previewSetting.defaultValue === true, "Show Preview");
  const safetySetting = editPreset.settings.find((s) => s.label === "Safety Check");
  assert.ok(safetySetting, "Safety Check setting");
  assert.equal(safetySetting.nodeTitle, "SafetyCheckerStrength");
  assert.equal(safetySetting.nodeInput, "b");
  assert.equal(safetySetting.defaultValue, 0);
  assert.ok(!editPreset.settings.some((s) => s.settingName === "resolution"),
    "size follows source image; no resolution setting");

  const nodesOf = (wf, type) => Object.entries(wf).filter(([, n]) => n.class_type === type);
  const ewf = editPreset.workflow;

  // LoadImage -> ImageScaleToTotalPixels (~1MP, source aspect kept).
  const load = nodesOf(ewf, "LoadImage");
  assert.equal(load.length, 1, "edit workflow must have a LoadImage node");
  const loadId = load[0][0];
  const scale = nodesOf(ewf, "ImageScaleToTotalPixels");
  assert.equal(scale.length, 1, "edit workflow must scale the source to ~1MP");
  const scaleId = scale[0][0];
  assert.deepEqual(scale[0][1].inputs.image, [loadId, 0], "scale must read the uploaded image");
  assert.equal(scale[0][1].inputs.megapixels, 1);
  assert.equal(scale[0][1].inputs.upscale_method, "nearest-exact");
  assert.equal(scale[0][1].inputs.resolution_steps, 1);

  // VAEEncode the scaled source; never an empty latent.
  const vaeEnc = nodesOf(ewf, "VAEEncode");
  assert.equal(vaeEnc.length, 1);
  const vaeEncId = vaeEnc[0][0];
  assert.deepEqual(vaeEnc[0][1].inputs.pixels, [scaleId, 0], "VAEEncode pixels from the scale node");
  const vaeLoader = nodesOf(ewf, "VAELoader");
  assert.equal(vaeLoader.length, 1);
  assert.deepEqual(vaeEnc[0][1].inputs.vae, [vaeLoader[0][0], 0], "VAEEncode vae from VAELoader");
  assert.equal(nodesOf(ewf, "EmptyLatentImage").length, 0, "img2img must not start from an empty latent");

  // KSampler: traditional img2img — denoise 0.6, 8 steps, cfg 1, euler/simple.
  const samplerE = nodesOf(ewf, "KSampler");
  assert.equal(samplerE.length, 1);
  const ks = samplerE[0][1].inputs;
  assert.deepEqual(ks.latent_image, [vaeEncId, 0], "KSampler latent_image must be the encoded source");
  assert.equal(ks.denoise, 0.6);
  assert.equal(ks.steps, 8);
  assert.equal(ks.cfg, 1);
  assert.equal(ks.sampler_name, "euler");
  assert.equal(ks.scheduler, "simple");
  // User-adjustable img2img strength, mirroring outpaint's Denoise shape; krea2-noct-edit only.
  const denoiseSetting = editPreset.settings.find((s) => s.label === "Denoise");
  assert.ok(denoiseSetting, "krea2-noct-edit must expose a Denoise setting");
  assert.equal(denoiseSetting.type, "number");
  assert.equal(denoiseSetting.nodeTitle, "KSampler");
  assert.equal(denoiseSetting.nodeInput, "denoise");
  assert.equal(denoiseSetting.min, 0.1);
  assert.equal(denoiseSetting.max, 1);
  assert.equal(denoiseSetting.step, 0.01);
  assert.equal(denoiseSetting.defaultValue, 0.6);
  assert.equal(denoiseSetting.displayed, true);
  assert.equal(denoiseSetting.modifiable, true);
  assert.ok(!preset.settings.some((s) => s.label === "Denoise"), "Denoise is krea2-noct-edit only, not T2I");
  const modelLoader = nodesOf(ewf, "UNETLoader");
  assert.equal(modelLoader.length, 1);
  assert.deepEqual(ks.model, [modelLoader[0][0], 0]);
  const zeroOut = nodesOf(ewf, "ConditioningZeroOut");
  assert.equal(zeroOut.length, 1);
  assert.deepEqual(ks.negative, [zeroOut[0][0], 0], "negative must be ConditioningZeroOut");
  assert.deepEqual(zeroOut[0][1].inputs.conditioning, ks.positive,
    "ConditioningZeroOut must zero out the prompt conditioning");
  const clipTexts = nodesOf(ewf, "CLIPTextEncode");
  assert.ok(clipTexts.length >= 1);
  assert.ok(ks.positive[0] === clipTexts[0][0] || clipTexts.some(([id]) => id === ks.positive[0]),
    "positive must come from CLIPTextEncode");

  // Same Noct stack as the T2I tab.
  assert.equal(modelLoader[0][1].inputs.unet_name, unet.inputs.unet_name,
    "edit UNETLoader must match the T2I Noct DiT");
  assert.equal(modelLoader[0][1].inputs.weight_dtype, "default");
  const clipLoader = nodesOf(ewf, "CLIPLoader");
  assert.equal(clipLoader.length, 1);
  assert.match(clipLoader[0][1].inputs.clip_name, /qwen3vl_4b_fp8_scaled/);
  assert.equal(clipLoader[0][1].inputs.type, "krea2");
  assert.equal(clipLoader[0][1].inputs.device, "default");
  const vaeDecode = nodesOf(ewf, "VAEDecode");
  assert.equal(vaeDecode.length, 1);
  assert.deepEqual(vaeDecode[0][1].inputs.samples, [samplerE[0][0], 0]);
  assert.deepEqual(vaeDecode[0][1].inputs.vae, [vaeLoader[0][0], 0]);
  const saveImage = nodesOf(ewf, "SaveImage");
  assert.equal(saveImage.length, 1);
  assert.deepEqual(saveImage[0][1].inputs.images, [vaeDecode[0][0], 0]);
  assert.equal(saveImage[0][1].inputs.filename_prefix, "AIPG_Image");

  // buildWorkflow: prompt injection + input image; resolution must not corrupt links.
  const built = comfy.buildWorkflow(editPreset, {
    prompt: "make it night time", inputImage: "edit-source.png", seed: 42, steps: 8, cfg: 1,
    resolution: "1024x1024",
  });
  const builtLoad = nodesOf(built, "LoadImage");
  assert.equal(builtLoad.length, 1);
  assert.equal(builtLoad[0][1].inputs.image, "edit-source.png", "LoadImage image must be set from inputImage");
  const builtTexts = nodesOf(built, "CLIPTextEncode").map(([, n]) => n.inputs.text);
  assert.ok(builtTexts.includes("make it night time"), "prompt must reach CLIPTextEncode");
  const builtKs = nodesOf(built, "KSampler")[0][1].inputs;
  const builtEncId = nodesOf(built, "VAEEncode")[0][0];
  const builtScaleId = nodesOf(built, "ImageScaleToTotalPixels")[0][0];
  assert.deepEqual(builtKs.latent_image, [builtEncId, 0], "resolution must not break the latent link");
  assert.deepEqual(nodesOf(built, "VAEEncode")[0][1].inputs.pixels, [builtScaleId, 0]);
  assert.deepEqual(nodesOf(built, "ImageScaleToTotalPixels")[0][1].inputs.image, [builtLoad[0][0], 0]);
  assert.equal(builtKs.denoise, 0.6, "denoise stays 0.6");
  // buildWorkflow applies an explicit denoise override; absent → workflow 0.6 kept.
  const ksDenoise = (wf) => nodesOf(wf, "KSampler")[0][1].inputs.denoise;
  assert.equal(ksDenoise(comfy.buildWorkflow(editPreset, { prompt: "x", inputImage: "e.png", denoise: 0.45 })), 0.45,
    "opts.denoise must reach KSampler");
  assert.equal(ksDenoise(comfy.buildWorkflow(editPreset, { prompt: "x", inputImage: "e.png", denoise: "0.45" })), 0.45,
    "numeric-string denoise (PC form sends strings) must reach KSampler");
  assert.equal(ksDenoise(comfy.buildWorkflow(editPreset, { prompt: "x", inputImage: "e.png" })), 0.6,
    "absent denoise keeps the workflow value");
  assert.equal(ksDenoise(comfy.buildWorkflow(editPreset, { prompt: "x", inputImage: "e.png", denoise: 5 })), 1, "clamp to max 1");
  assert.equal(ksDenoise(comfy.buildWorkflow(editPreset, { prompt: "x", inputImage: "e.png", denoise: 0.01 })), 0.1, "clamp to min 0.1");
  assert.equal(ksDenoise(comfy.buildWorkflow(editPreset, { prompt: "x", inputImage: "e.png", denoise: "abc" })), 0.6,
    "non-finite denoise is ignored");
  assert.ok(!JSON.stringify(built).includes('"width"'), "no width may be injected anywhere");
  assert.ok(!JSON.stringify(built).includes('"height"'), "no height may be injected anywhere");
  assert.equal(nodesOf(built, "EmptyLatentImage").length, 0);

  const server = require("../server");
  const listener = server.app.listen(0);
  try {
    await new Promise((r) => listener.once("listening", r));
    const base = `http://127.0.0.1:${listener.address().port}`;
    const req = await (await fetch(base + "/api/presets/krea2-noct/requirements")).json();
    const ditPath = modelCatalog.installedPath(entry);
    assert.equal(req.missing.some((m) => m.name === name), !fs.existsSync(ditPath),
      "requirements must report the Noct DiT missing iff it is absent on disk");
    const models = (await (await fetch(base + "/api/models")).json()).models;
    assert.ok(models.some((m) => m.name === name), "/api/models must expose the Noct DiT");
    // Edit preset requirements respond exactly like the T2I one (missing iff DiT absent).
    const editReq = await (await fetch(base + "/api/presets/krea2-noct-edit/requirements")).json();
    assert.equal(editReq.presetId, "krea2-noct-edit");
    assert.equal(editReq.missing.some((m) => m.name === name), !fs.existsSync(ditPath),
      "edit requirements must report the Noct DiT missing iff it is absent on disk");
    // Chat model picker standout strength for the edit preset.
    const chatContext = require("../public/chat-context");
    assert.equal(chatContext.presetStrength("krea2-noct-edit"),
      "เด่นเรื่องแก้ภาพโฟโต้สมจริงบน Intel Arc 8 สเต็ป");
    console.log("figurine-krea2-noct tests PASS");
  } finally {
    await new Promise((r) => listener.close(r));
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
