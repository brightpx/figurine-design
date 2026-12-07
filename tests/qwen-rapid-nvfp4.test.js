"use strict";

// tests/qwen-rapid-nvfp4.test.js — Qwen-Image-Edit-Rapid-AIO-NSFW-v23 NVFP4 GGUF edit preset.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

async function main() {
  const tmp = path.join(os.tmpdir(), "fig-qwen-rapid-nvfp4-" + process.pid);
  process.env.DATA_DIR = path.join(tmp, "data");
  process.env.PLAYGROUND_MODELS = path.join(tmp, "playground");
  process.env.HF_HUB_CACHE = path.join(tmp, "hf");
  fs.rmSync(tmp, { recursive: true, force: true });

  const modelCatalog = require("../model-catalog");
  const comfy = require("../comfy");
  const presets = require("../preset-catalog.json");

  const PRESET_ID = "qwen-image-21-edit-rapid-nvfp4";
  const REPO = "FreedomAISVR/Qwen-Image-Edit-Rapid-AIO-NSFW-v23-NVFP4-GGUF";

  // ---- Preset shape -------------------------------------------------------
  const preset = presets.find((p) => p.id === PRESET_ID);
  assert.ok(preset, "Qwen Rapid NVFP4 preset must exist");
  assert.equal(preset.name, "Qwen Edit Rapid NVFP4");
  assert.equal(preset.category, "edit-images", "must be in the edit image category");
  assert.equal(preset.mediaType, "image");
  assert.equal(preset.uploadImage, true);
  assert.ok(Array.isArray(preset.variants) && preset.variants.length === 0, "no variants");
  // Smoke verdict (2026-12-06, 512x512 via /api/generate-edit; re-verified
  // 2026-12-07 with direct probes): ComfyUI fails in ~4s with "Unexpected text
  // model architecture type in GGUF file: 'qwen2'" — latest city96 ComfyUI-GGUF
  // (HEAD 6ea2651 = installed) rejects this text encoder (arch gate ignores the
  // CLIP type param; file also has no vision tower), and NVFP4 diffusion has no
  // torch/SYCL dequantizer in city96 (CPU numpy fallback only — per XPU-only
  // constraint that does not count as Arc support). Preset kept, unsupported.
  assert.equal(preset.unsupported, true, "NVFP4 preset must be marked unsupported on XPU");
  assert.equal(typeof preset.unsupportedReason, "string", "Thai unsupported reason");
  assert.ok(/[\u0E00-\u0E7F]/.test(preset.unsupportedReason), "unsupportedReason must be Thai");
  assert.ok(/NVFP4|qwen2/.test(preset.unsupportedReason), "unsupportedReason names the blocker");

  // ---- requiredModels == the three new D: entries -------------------------
  assert.equal(preset.requiredModels.length, 3, "exactly three required models");
  const names = preset.requiredModels.map((m) => m.model).sort();
  assert.deepEqual(names, [
    `${REPO}/qwen-v23-diffusion-NVFP4.gguf`,
    `${REPO}/text_encoder/text_encoder-NVFP4.gguf`,
    `${REPO}/vae/vae.safetensors`,
  ].sort());
  const types = preset.requiredModels.map((m) => m.type).sort();
  assert.deepEqual(types, ["clip", "unet", "vae"]);

  // ---- Catalog entries (D: storage, exact id pattern base64 type::name) ---
  const checks = [
    { type: "unet", name: `${REPO}/qwen-v23-diffusion-NVFP4.gguf`, filename: "qwen-v23-diffusion-NVFP4.gguf", gb: 11.5 },
    { type: "clip", name: `${REPO}/text_encoder/text_encoder-NVFP4.gguf`, filename: "text_encoder/text_encoder-NVFP4.gguf", gb: 3.84 },
    { type: "vae", name: `${REPO}/vae/vae.safetensors`, filename: "vae/vae.safetensors", gb: 0.25 },
  ];
  for (const c of checks) {
    const entry = modelCatalog.all().find((m) => m.type === c.type && m.name === c.name);
    assert.ok(entry, `catalog must contain ${c.name}`);
    assert.equal(entry.id, Buffer.from(`${c.type}::${c.name}`).toString("base64"), "id = base64(type::name)");
    assert.equal(entry.repoId, REPO);
    assert.equal(entry.filename, c.filename);
    assert.equal(entry.backend, "comfyui");
    assert.ok(Math.abs(entry.gb - c.gb) < 0.2, `gb ~${c.gb}, got ${entry.gb}`);
    const installed = modelCatalog.installedPath(entry);
    assert.ok(installed.startsWith("D:\\figurine-models"), `must be stored on D:, got ${installed}`);
    // preset requiredModels reference the catalog entry
    const req = preset.requiredModels.find((m) => m.model === c.name);
    assert.ok(req, `preset must require ${c.name}`);
    assert.equal(req.type, c.type);
  }

  // ---- Workflow: ComfyUI-GGUF + TextEncodeQwenImageEditPlus --------------
  const wf = preset.workflow;
  const nodesOf = (type) => Object.values(wf).filter((n) => n.class_type === type);
  const idOf = (n) => Object.keys(wf).find((k) => wf[k] === n);

  const unet = nodesOf("UnetLoaderGGUF");
  assert.equal(unet.length, 1, "UnetLoaderGGUF present");
  assert.equal(unet[0].inputs.unet_name, `${REPO.split("/")[0]}---${REPO.split("/")[1]}\\qwen-v23-diffusion-NVFP4.gguf`,
    "diffusion GGUF folder-prefixed name");

  const clip = nodesOf("CLIPLoaderGGUF");
  assert.equal(clip.length, 1, "CLIPLoaderGGUF present");
  assert.equal(clip[0].inputs.clip_name,
    `${REPO.split("/")[0]}---${REPO.split("/")[1]}\\text_encoder\\text_encoder-NVFP4.gguf`);
  assert.equal(clip[0].inputs.type, "qwen_image", "GGUF CLIP type for Qwen-Image (Qwen2.5-VL)");

  const vae = nodesOf("VAELoader");
  assert.equal(vae.length, 1);
  assert.equal(vae[0].inputs.vae_name, `${REPO.split("/")[0]}---${REPO.split("/")[1]}\\vae\\vae.safetensors`);

  const load = nodesOf("LoadImage");
  assert.equal(load.length, 1, "one LoadImage");
  assert.equal((load[0]._meta || {}).title, "Load Image");

  const edit = nodesOf("TextEncodeQwenImageEditPlus");
  assert.equal(edit.length, 1, "TextEncodeQwenImageEditPlus present");
  assert.deepEqual(edit[0].inputs.clip, [idOf(clip[0]), 0], "clip from CLIPLoaderGGUF");
  assert.deepEqual(edit[0].inputs.vae, [idOf(vae[0]), 0], "vae from VAELoader");
  assert.deepEqual(edit[0].inputs.image1, [idOf(load[0]), 0], "image1 from LoadImage");
  assert.ok(typeof edit[0].inputs.prompt === "string", "prompt key present");

  // ConditioningZeroOut negative from EditPlus positive (EditPlus has one output).
  const zero = nodesOf("ConditioningZeroOut");
  assert.equal(zero.length, 1, "ConditioningZeroOut negative");
  assert.deepEqual(zero[0].inputs.conditioning, [idOf(edit[0]), 0], "zero out EditPlus positive");

  // KSampler: 4 steps, cfg 1, euler_ancestral / beta, denoise 1, empty 1024 latent.
  const ks = nodesOf("KSampler");
  assert.equal(ks.length, 1);
  const ksIn = ks[0].inputs;
  assert.equal(ksIn.steps, 4);
  assert.equal(ksIn.cfg, 1);
  assert.equal(ksIn.sampler_name, "euler_ancestral");
  assert.equal(ksIn.scheduler, "beta");
  assert.equal(ksIn.denoise, 1);
  assert.deepEqual(ksIn.model, [idOf(unet[0]), 0]);
  assert.deepEqual(ksIn.positive, [idOf(edit[0]), 0]);
  assert.deepEqual(ksIn.negative, [idOf(zero[0]), 0]);
  const latent = nodesOf("EmptyLatentImage");
  assert.equal(latent.length, 1, "EmptyLatentImage (not EditPlus-linked latent)");
  assert.deepEqual(ksIn.latent_image, [idOf(latent[0]), 0]);
  assert.equal(latent[0].inputs.width, 1024);
  assert.equal(latent[0].inputs.height, 1024);
  assert.equal(latent[0].inputs.batch_size, 1);

  const vaeDecode = nodesOf("VAEDecode");
  assert.equal(vaeDecode.length, 1);
  assert.deepEqual(vaeDecode[0].inputs.samples, [idOf(ks[0]), 0]);
  assert.deepEqual(vaeDecode[0].inputs.vae, [idOf(vae[0]), 0]);
  const save = nodesOf("SaveImage");
  assert.equal(save.length, 1);
  assert.equal(save[0].inputs.filename_prefix, "AIPG_Image");

  // ---- Settings defaults match workflow -----------------------------------
  const S = preset.settings;
  const find = (pred) => S.find(pred);
  assert.ok(find((s) => s.type === "image" && s.nodeTitle === "Load Image" && s.nodeInput === "image"), "Input Image setting");
  assert.ok(find((s) => s.settingName === "prompt" && s.type === "string"), "Prompt");
  const seed = find((s) => s.settingName === "seed");
  assert.ok(seed && seed.type === "number" && seed.defaultValue === -1, "Seed -1");
  const steps = find((s) => s.settingName === "steps");
  assert.ok(steps && steps.defaultValue === 4 && steps.displayed === false && steps.modifiable === true, "Steps 4 hidden modifiable");
  assert.equal(steps.type, "number");
  const cfg = find((s) => s.settingName === "cfg");
  assert.ok(cfg && cfg.type === "stringList" && cfg.defaultValue === "1" &&
    Array.isArray(cfg.options) && cfg.options.includes("1") && cfg.options.includes("2.5"), "CFG 1 / 2.5, default 1");
  const res = find((s) => s.settingName === "resolution");
  assert.ok(res && res.defaultValue === "1024x1024", "Resolution 1024x1024");
  const batch = find((s) => s.settingName === "batchSize");
  assert.ok(batch && batch.defaultValue === 1, "Batch 1");
  const preview = find((s) => s.settingName === "showPreview");
  assert.ok(preview && preview.type === "boolean" && preview.defaultValue === true, "Show Preview");
  const safety = find((s) => s.label === "Safety Check");
  assert.ok(safety, "Safety Check");
  assert.equal(safety.nodeTitle, "SafetyCheckerStrength");
  assert.equal(safety.nodeInput, "b");
  assert.equal(safety.defaultValue, 0, "Safety Check 0");

  // ---- buildWorkflow: prompt injection into EditPlus + LoadImage + latent --
  const built = comfy.buildWorkflow(preset, {
    prompt: "make it night time", inputImage: "edit-source.png", seed: 42, steps: 4, cfg: 1,
    resolution: "1024x1024",
  });
  const bNodes = (t) => Object.values(built).filter((n) => n.class_type === t);
  const bEdit = bNodes("TextEncodeQwenImageEditPlus")[0];
  assert.equal(bEdit.inputs.prompt, "make it night time", "prompt injected into TextEncodeQwenImageEditPlus");
  assert.ok(!String(bEdit.inputs.prompt).includes("<image1>"), "no <image1> suffix for EditPlus");
  const bLoad = bNodes("LoadImage");
  assert.equal(bLoad.length, 1);
  assert.equal(bLoad[0].inputs.image, "edit-source.png", "LoadImage set from inputImage");
  assert.deepEqual(bEdit.inputs.image1, [Object.keys(built).find((k) => built[k] === bLoad[0]), 0],
    "image1 still linked to LoadImage");
  // linked latent not overwritten; empty literal latent gets resolution
  const bLatent = bNodes("EmptyLatentImage")[0].inputs;
  assert.equal(typeof bLatent.width, "number");
  assert.ok(!Array.isArray(bLatent.width), "latent dims not linked here");
  assert.equal(bNodes("KSampler")[0].inputs.latent_image[0], Object.keys(built).find((k) => built[k].class_type === "EmptyLatentImage"));
  // negative untouched (not injected with prompt)
  const bZero = bNodes("ConditioningZeroOut")[0];
  assert.deepEqual(bZero.inputs.conditioning, bNodes("KSampler")[0].inputs.positive);

  // CFG passthrough
  assert.equal(bNodes("KSampler")[0].inputs.cfg, 1);

  // ---- Chat/PC grouping: category is edit-images, but unsupported presets are
  // excluded from every picker group and from the PC edit-images tab ----
  const chatContext = require("../public/chat-context");
  const grouped = chatContext.groupPresets(presets);
  assert.ok(grouped.find((g) => g.name === "Image Edit"), "Image Edit group exists");
  assert.ok(!grouped.flatMap((g) => g.presets).some((p) => p.id === PRESET_ID),
    "unsupported preset excluded from chat picker");
  const pcEdit = presets.filter((p) => p.category === "edit-images" && p.unsupported !== true);
  assert.ok(!pcEdit.some((p) => p.id === PRESET_ID), "PC edit-images tab excludes unsupported preset");

  // ---- requirements endpoint vs files on disk -----------------------------
  const server = require("../server");
  const listener = server.app.listen(0);
  try {
    await new Promise((r) => listener.once("listening", r));
    const base = `http://127.0.0.1:${listener.address().port}`;
    const req = await (await fetch(base + `/api/presets/${PRESET_ID}/requirements`)).json();
    assert.equal(req.presetId, PRESET_ID);
    assert.ok(Array.isArray(req.missing));
    // missing iff the file is absent on disk
    for (const c of checks) {
      const entry = modelCatalog.all().find((m) => m.type === c.type && m.name === c.name);
      const p = modelCatalog.installedPath(entry);
      assert.equal(req.missing.some((m) => m.name === c.name), !fs.existsSync(p),
        `${c.name} missing iff absent on disk`);
    }
    // /api/models exposes the new entries
    const models = (await (await fetch(base + "/api/models")).json()).models;
    for (const c of checks) assert.ok(models.some((m) => m.name === c.name), `/api/models exposes ${c.name}`);
    console.log("figurine-qwen-rapid-nvfp4 tests PASS");
  } finally {
    await new Promise((r) => listener.close(r));
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
