"use strict";

// tests/lustify-sdxl-inpaint.test.js — LUSTIFY SDXL inpaint (SDXL inpaint checkpoint).

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const PRESET_ID = "lustify-sdxl-inpaint";
const MODEL_NAME = "andro-flock/LUSTIFY-SDXL-NSFW-checkpoint-v2-0-INPAINTING/lustifySDXLNSFW_v20-inpainting.safetensors";
const MODEL_FLAT = "andro-flock---LUSTIFY-SDXL-NSFW-checkpoint-v2-0-INPAINTING";

async function main() {
  const tmp = path.join(os.tmpdir(), "fig-lustify-" + process.pid);
  process.env.DATA_DIR = path.join(tmp, "data");
  process.env.PLAYGROUND_MODELS = path.join(tmp, "playground");
  process.env.HF_HUB_CACHE = path.join(tmp, "hf");
  fs.rmSync(tmp, { recursive: true, force: true });

  const modelCatalog = require("../model-catalog");
  const comfy = require("../comfy");
  const presets = require("../preset-catalog.json");

  // ---- Preset shape -------------------------------------------------------
  const preset = presets.find((p) => p.id === PRESET_ID);
  assert.ok(preset, "LUSTIFY preset must exist");
  assert.equal(preset.name, "LUSTIFY SDXL Inpaint");
  assert.equal(preset.category, "edit-images", "must be in the edit image category");
  assert.equal(preset.mediaType, "image");
  assert.equal(preset.uploadImage, true);
  assert.ok(Array.isArray(preset.variants) && preset.variants.length === 0, "no variants");
  assert.notEqual(preset.unsupported, true, "must be supported");
  assert.equal(preset.unsupportedReason, null);

  // ---- Catalog entry ------------------------------------------------------
  assert.equal(preset.requiredModels.length, 1, "exactly one required model");
  assert.equal(preset.requiredModels[0].model, MODEL_NAME);
  const entry = modelCatalog.all().find((m) => m.name === MODEL_NAME);
  assert.ok(entry, "catalog must contain the LUSTIFY checkpoint");
  assert.equal(entry.type, "checkpoint");
  assert.equal(preset.requiredModels[0].type, "checkpoint");
  assert.equal(entry.id, Buffer.from(`checkpoint::${MODEL_NAME}`).toString("base64"), "id = base64(type::name)");
  assert.equal(entry.repoId, "andro-flock/LUSTIFY-SDXL-NSFW-checkpoint-v2-0-INPAINTING");
  assert.equal(entry.filename, "lustifySDXLNSFW_v20-inpainting.safetensors");
  assert.equal(entry.backend, "comfyui");
  assert.ok(entry.gb > 5 && entry.gb < 8, `gb ~6.9 SDXL, got ${entry.gb}`);
  const installed = modelCatalog.installedPath(entry);
  assert.ok(installed.startsWith("D:\\figurine-models"), `must be stored on D:, got ${installed}`);
  assert.ok(installed.endsWith(`checkpoint\\${MODEL_FLAT}\\lustifySDXLNSFW_v20-inpainting.safetensors`), installed);

  // ---- Workflow -----------------------------------------------------------
  const wf = preset.workflow;
  const nodesOf = (type) => Object.values(wf).filter((n) => n.class_type === type);
  const idOf = (n) => Object.keys(wf).find((k) => wf[k] === n);

  const ckpt = nodesOf("CheckpointLoaderSimple");
  assert.equal(ckpt.length, 1, "CheckpointLoaderSimple present");
  assert.equal(ckpt[0].inputs.ckpt_name, `checkpoint\\${MODEL_FLAT}\\lustifySDXLNSFW_v20-inpainting.safetensors`);

  const loads = nodesOf("LoadImage");
  assert.equal(loads.length, 2, "source + mask LoadImage");
  const source = loads.find((n) => /mask/i.test((n._meta || {}).title || "") === false);
  const maskLoad = loads.find((n) => /mask/i.test((n._meta || {}).title || ""));
  assert.ok(source, "source LoadImage");
  assert.ok(maskLoad, "mask LoadImage");
  assert.equal((source._meta || {}).title, "Load Image");
  assert.equal((maskLoad._meta || {}).title, "Inpaint Mask");

  const scales = nodesOf("ImageScale");
  assert.equal(scales.length, 2, "ImageScale x2");
  const sourceScale = scales.find((n) => n.inputs.image[0] === idOf(source));
  const maskScale = scales.find((n) => n.inputs.image[0] === idOf(maskLoad));
  assert.ok(sourceScale && maskScale, "scale source + mask");
  assert.ok(Array.isArray(sourceScale.inputs.width) && Array.isArray(sourceScale.inputs.height),
    "linked width/height, not force-squared");

  const toMask = nodesOf("ImageToMask");
  assert.equal(toMask.length, 1, "ImageToMask");
  assert.equal(toMask[0].inputs.image[0], idOf(maskScale));

  const enc = nodesOf("VAEEncodeForInpaint");
  assert.equal(enc.length, 1, "VAEEncodeForInpaint");
  assert.deepEqual(enc[0].inputs.pixels, [idOf(sourceScale), 0]);
  assert.deepEqual(enc[0].inputs.vae, [idOf(ckpt[0]), 2], "vae from checkpoint");
  assert.deepEqual(enc[0].inputs.mask, [idOf(toMask[0]), 0]);
  assert.equal(enc[0].inputs.grow_mask_by, 6);

  const ks = nodesOf("KSampler");
  assert.equal(ks.length, 1);
  const ksIn = ks[0].inputs;
  assert.equal(ksIn.steps, 25);
  assert.equal(ksIn.cfg, 7);
  assert.equal(ksIn.sampler_name, "dpmpp_2m");
  assert.equal(ksIn.scheduler, "karras");
  assert.equal(ksIn.denoise, 1);
  assert.deepEqual(ksIn.model, [idOf(ckpt[0]), 0]);
  assert.deepEqual(ksIn.latent_image, [idOf(enc[0]), 0]);
  assert.deepEqual(ksIn.positive, [idOf(nodesOf("CLIPTextEncode").find((n) => !n._meta.fixedNegative)), 0]);

  // negative fixed/empty + marked negative, never injected
  const clipTexts = nodesOf("CLIPTextEncode");
  const pos = clipTexts.find((n) => !n._meta.fixedNegative && !/negative/i.test((n._meta || {}).title || ""));
  const neg = clipTexts.find((n) => n._meta.fixedNegative || /negative/i.test((n._meta || {}).title || ""));
  assert.ok(pos, "positive CLIPTextEncode");
  assert.ok(neg, "fixed negative CLIPTextEncode");
  assert.equal(neg.inputs.text, "", "negative empty");
  assert.deepEqual(ksIn.positive, [idOf(pos), 0]);
  assert.deepEqual(ksIn.negative, [idOf(neg), 0]);
  assert.deepEqual(pos.inputs.clip, [idOf(ckpt[0]), 1]);
  assert.deepEqual(neg.inputs.clip, [idOf(ckpt[0]), 1]);

  const vaeDecode = nodesOf("VAEDecode");
  assert.equal(vaeDecode.length, 1);
  assert.deepEqual(vaeDecode[0].inputs.samples, [idOf(ks[0]), 0]);
  assert.deepEqual(vaeDecode[0].inputs.vae, [idOf(ckpt[0]), 2]);
  const save = nodesOf("SaveImage");
  assert.equal(save.length, 1);
  assert.equal(save[0].inputs.filename_prefix, "AIPG_Image");

  // ---- Settings -----------------------------------------------------------
  const S = preset.settings;
  const find = (pred) => S.find(pred);
  assert.ok(find((s) => s.type === "image" && s.nodeTitle === "Load Image" && s.nodeInput === "image"), "Input Image");
  assert.ok(find((s) => s.type === "inpaintMask" && s.nodeInput === "image"), "Inpaint Mask image setting");
  assert.ok(find((s) => s.settingName === "prompt" && s.type === "string"), "Prompt");
  const seed = find((s) => s.settingName === "seed");
  assert.ok(seed && seed.type === "number" && seed.defaultValue === -1, "Seed -1");
  const steps = find((s) => s.label === "Inference Steps");
  assert.ok(steps && steps.defaultValue === 25, "Inference Steps 25");
  const res = find((s) => s.settingName === "resolution");
  assert.ok(res && res.defaultValue === "1024x1024", "Resolution 1024x1024");
  const batch = find((s) => s.settingName === "batchSize");
  assert.ok(batch && batch.defaultValue === 1, "Batch 1");
  const preview = find((s) => s.settingName === "showPreview");
  assert.ok(preview && preview.type === "boolean" && preview.defaultValue === true, "Show Preview");
  const safety = find((s) => s.label === "Safety Check");
  assert.ok(safety && safety.nodeTitle === "SafetyCheckerStrength" && safety.nodeInput === "b" && safety.defaultValue === 0,
    "Safety Check 0");

  // ---- buildWorkflow: image + mask injection, prompt, linked dims safe ----
  const built = comfy.buildWorkflow(preset, {
    prompt: "fill the masked area with flowers", inputImage: "src.png", maskImage: "mask.png",
    seed: 42, resolution: "1024x1024",
  });
  const b = (t) => Object.values(built).filter((n) => n.class_type === t);
  const bSource = b("LoadImage").find((n) => !/mask/i.test((n._meta || {}).title || ""));
  const bMask = b("LoadImage").find((n) => /mask/i.test((n._meta || {}).title || ""));
  assert.equal(bSource.inputs.image, "src.png", "source image injected");
  assert.equal(bMask.inputs.image, "mask.png", "mask image injected, not source");
  assert.ok(b("CLIPTextEncode").some((n) => n.inputs.text === "fill the masked area with flowers"), "prompt injected");
  const bNeg = b("CLIPTextEncode").find((n) => n._meta.fixedNegative || /negative/i.test((n._meta || {}).title || ""));
  assert.ok(!bNeg.inputs.text.includes("fill the masked area"), "negative untouched");
  // no source injected into mask; no mask injected into source
  assert.notEqual(bSource.inputs.image, bMask.inputs.image);

  // ---- Chat/PC grouping ---------------------------------------------------
  const chatContext = require("../public/chat-context");
  const grouped = chatContext.groupPresets(presets);
  const editGroup = grouped.find((g) => g.name === "Image Edit");
  assert.ok(editGroup.presets.some((p) => p.id === PRESET_ID), "grouped under Image Edit");
  assert.ok(!grouped.find((g) => g.name === "Image Gen").presets.some((p) => p.id === PRESET_ID), "not Image Gen");
  assert.ok(presets.filter((p) => p.category === "edit-images" && p.unsupported !== true).some((p) => p.id === PRESET_ID),
    "PC edit-images tab includes it");

  console.log("figurine-lustify-sdxl-inpaint tests PASS");
}

// Pixel-check a generated mask PNG via Pillow in the ComfyUI venv (the same
// interpreter server.js uses to build default masks).
function assertMaskBlack(pngPath, expectW, expectH) {
  const py = process.env.PLAYGROUND_PYTHON || process.env.COMFY_PYTHON ||
    "C:\\Users\\Public\\AI Playground\\resources\\ComfyUI\\.venv\\Scripts\\python.exe";
  const script =
    "import sys,json; from PIL import Image; im=Image.open(sys.argv[1]); " +
    "l=im.convert('L'); w,h=l.size; px=list(l.getdata()); " +
    "print(json.dumps({'w':w,'h':h,'max':max(px),'min':min(px)}))";
  const r = spawnSync(py, ["-c", script, pngPath], { encoding: "utf8", windowsHide: true });
  assert.equal(r.status, 0, `PIL pixel-check failed: ${r.stderr}`);
  const info = JSON.parse(String(r.stdout || "").trim().split("\n").pop());
  assert.equal(info.max, 0, `default mask must be fully black (max=${info.max})`);
  assert.equal(info.min, 0, `default mask black min=0 (min=${info.min})`);
  if (expectW != null) assert.equal(info.w, expectW, `mask width ${info.w} == source ${expectW}`);
  if (expectH != null) assert.equal(info.h, expectH, `mask height ${info.h} == source ${expectH}`);
}

// ---- Mask upload plumbing (API) -----------------------------------------
async function apiTest() {
  const tmp = path.join(os.tmpdir(), "fig-lustify-api-" + process.pid);
  process.env.DATA_DIR = path.join(tmp, "data");
  process.env.PLAYGROUND_MODELS = path.join(tmp, "playground");
  fs.rmSync(tmp, { recursive: true, force: true });

  const modelCatalog = require("../model-catalog");
  const entry = modelCatalog.all().find((m) => m.name === MODEL_NAME);
  // real per-entry root D:\figurine-models; create a probe file so missing=[] without touching real weights
  const installed = modelCatalog.installedPath(entry);
  const made = !fs.existsSync(installed);
  if (made) {
    fs.mkdirSync(path.dirname(installed), { recursive: true });
    fs.writeFileSync(installed, "probe");
  }

  const comfy = require("../comfy");
  const origEnsure = comfy.ensure;
  comfy.ensure = async () => true;
  const server = require("../server");
  const listener = server.app.listen(0);
  await new Promise((r) => listener.once("listening", r));
  const base = `http://127.0.0.1:${listener.address().port}`;
  try {
    // 1x1 PNG source
    const PNG = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/5+hHgAFgwJ/lqTl2wAAAABJRU5ErkJggg==", "base64");
    const maskPng = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

    // requirements: installed -> missing []
    const req = await (await fetch(base + `/api/presets/${PRESET_ID}/requirements`)).json();
    assert.deepEqual(req.missing, [], "requirements missing=[] when checkpoint on disk");

    // WITHOUT mask: full-BLACK default mask generated + denoise 0.6; job queued.
    // Black = repaint nothing; with denoise below 1 the source latent is kept,
    // so a chat send with no painted mask behaves like source-anchored img2img
    // (denoise 0.6) instead of a full repaint.
    const f1 = new FormData();
    f1.append("presetId", PRESET_ID);
    f1.append("fullBody", new Blob([PNG], { type: "image/png" }), "src.png");
    f1.append("params", JSON.stringify({ prompt: "x", resolution: "512x512" }));
    const r1 = await fetch(base + "/api/generate-edit", { method: "POST", body: f1 });
    const r1body = await r1.text();
    assert.equal(r1.status, 202, `no-mask submit ok, got ${r1.status} ${r1body}`);
    const job1 = JSON.parse(r1body);
    const inputDir = path.join(tmp, "data", "comfy", "input");
    const staged1 = fs.readdirSync(inputDir);
    assert.ok(staged1.some((n) => /mask/i.test(n)), `full-black mask staged, got ${staged1}`);
    // generated black mask is a valid PNG + recorded in job params
    const blackName = staged1.find((n) => /mask/i.test(n) && n.endsWith(".png"));
    assert.ok(blackName, "black mask png");
    const jobs = require("../jobs");
    const rec1 = jobs.getJob(job1.id);
    assert.ok(rec1 && rec1.params && rec1.params.maskImage === blackName,
      `job params carry maskImage=${rec1 && rec1.params && rec1.params.maskImage}`);
    assert.ok(rec1.params.inputImage && rec1.params.inputImage !== blackName, "source separate from mask");
    // (a) no-mask on lustify-sdxl-inpaint: denoise defaulted to 0.6
    assert.equal(rec1.params.denoise, 0.6, `no-mask denoise defaulted to 0.6, got ${rec1.params.denoise}`);
    // generated default mask file is fully black at source dims (PIL pixel-check)
    assertMaskBlack(path.join(inputDir, blackName), 1, 1);

    // no-mask + caller-provided finite denoise: caller value wins (clamped), not 0.6
    const f1b = new FormData();
    f1b.append("presetId", PRESET_ID);
    f1b.append("fullBody", new Blob([PNG], { type: "image/png" }), "src.png");
    f1b.append("params", JSON.stringify({ prompt: "x", denoise: 0.35 }));
    const r1b = await fetch(base + "/api/generate-edit", { method: "POST", body: f1b });
    assert.equal(r1b.status, 202, `no-mask + denoise submit ok, got ${r1b.status}`);
    const rec1b = jobs.getJob((await r1b.json()).id);
    assert.equal(rec1b.params.denoise, 0.35, `caller denoise preserved, got ${rec1b.params.denoise}`);

    // caller denoise 0 (finite): clampDenoise clamps to 0.1, NOT defaulted to 0.6
    const f1c = new FormData();
    f1c.append("presetId", PRESET_ID);
    f1c.append("fullBody", new Blob([PNG], { type: "image/png" }), "src.png");
    f1c.append("params", JSON.stringify({ prompt: "x", denoise: 0 }));
    const r1c = await fetch(base + "/api/generate-edit", { method: "POST", body: f1c });
    assert.equal(r1c.status, 202, `no-mask + denoise 0 ok, got ${r1c.status}`);
    const rec1c = jobs.getJob((await r1c.json()).id);
    assert.equal(rec1c.params.denoise, 0.1, `caller denoise 0 clamped to 0.1 (not 0.6), got ${rec1c.params.denoise}`);

    // non-finite caller denoise: editParams drops it -> no-mask default 0.6 applies
    const f1d = new FormData();
    f1d.append("presetId", PRESET_ID);
    f1d.append("fullBody", new Blob([PNG], { type: "image/png" }), "src.png");
    f1d.append("params", JSON.stringify({ prompt: "x", denoise: "not-a-number" }));
    const r1d = await fetch(base + "/api/generate-edit", { method: "POST", body: f1d });
    assert.equal(r1d.status, 202, `no-mask + non-finite denoise ok, got ${r1d.status}`);
    const rec1d = jobs.getJob((await r1d.json()).id);
    assert.equal(rec1d.params.denoise, 0.6, `non-finite caller denoise dropped -> default 0.6, got ${rec1d.params.denoise}`);

    // WITH mask file: mask staged separately, not source; denoise NOT forced to 0.6
    const f2 = new FormData();
    f2.append("presetId", PRESET_ID);
    f2.append("fullBody", new Blob([PNG], { type: "image/png" }), "src.png");
    f2.append("mask", new Blob([maskPng], { type: "image/png" }), "mask.png");
    f2.append("params", JSON.stringify({ prompt: "x" }));
    const r2 = await fetch(base + "/api/generate-edit", { method: "POST", body: f2 });
    const r2body = await r2.text();
    assert.equal(r2.status, 202, `mask submit ok, got ${r2.status} ${r2body}`);
    const staged2 = fs.readdirSync(inputDir);
    const masks = staged2.filter((n) => /mask/i.test(n));
    assert.ok(masks.length >= 1, `mask staged, got ${staged2}`);
    // (b) explicit mask upload: denoise stays unset -> workflow KSampler denoise 1
    const rec2 = jobs.getJob(JSON.parse(r2body).id);
    assert.equal(rec2.params.denoise, undefined, `explicit mask denoise unset, got ${rec2.params.denoise}`);
    assert.ok(rec2.params.maskImage, "explicit mask recorded");

    // (c) non-mask preset unchanged: no maskImage param added, no forced denoise.
    const krea = require("../model-catalog").all().find((m) => m.name === "Comfy-Org/Real-ESRGAN_repackaged/RealESRGAN_x4plus.safetensors");
    const upscaleProbe = require("../model-catalog").installedPath(krea);
    const upscaleMade = !fs.existsSync(upscaleProbe);
    if (upscaleMade) { fs.mkdirSync(path.dirname(upscaleProbe), { recursive: true }); fs.writeFileSync(upscaleProbe, "probe"); }
    try {
      const f3 = new FormData();
      f3.append("presetId", "upscale");
      f3.append("fullBody", new Blob([PNG], { type: "image/png" }), "src.png");
      f3.append("params", JSON.stringify({ prompt: "x" }));
      const r3 = await fetch(base + "/api/generate-edit", { method: "POST", body: f3 });
      const r3body = await r3.text();
      assert.equal(r3.status, 202, `non-mask preset submit ok, got ${r3.status} ${r3body}`);
      const rec3 = jobs.getJob(JSON.parse(r3body).id);
      assert.equal(rec3.params.maskImage, undefined, `non-mask preset no maskImage, got ${rec3.params.maskImage}`);
      assert.equal(rec3.params.denoise, undefined, `non-mask preset no forced denoise, got ${rec3.params.denoise}`);
    } finally {
      if (upscaleMade) { try { fs.rmSync(upscaleProbe, { force: true }); } catch {} }
    }

    console.log("figurine-lustify-sdxl-inpaint API mask tests PASS");
  } finally {
    comfy.ensure = origEnsure;
    await new Promise((r) => listener.close(r));
    if (made) { try { fs.rmSync(installed, { force: true }); } catch {} }
  }
}

main().then(apiTest).catch((e) => { console.error(e); process.exitCode = 1; });
