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
    console.log("figurine-krea2-noct tests PASS");
  } finally {
    await new Promise((r) => listener.close(r));
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
