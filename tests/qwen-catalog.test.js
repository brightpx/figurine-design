"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const os = require("node:os");
process.env.DATA_DIR = path.join(os.tmpdir(), "fig-qwen-catalog-" + process.pid);

const modelCatalog = require("../model-catalog");
const byName = (n) => modelCatalog.all().find((m) => m.name === n);
const expected = [
  ["Comfy-Org/Qwen-Image-2.1/diffusion_models/qwen_image_2.1_int8_convrot.safetensors", "unet", "diffusion_models/qwen_image_2.1_int8_convrot.safetensors"],
  ["Comfy-Org/Qwen-Image-2.1/text_encoders/qwen3vl_8b_int8_convrot.safetensors", "clip", "text_encoders/qwen3vl_8b_int8_convrot.safetensors"],
  ["Comfy-Org/Qwen-Image-2.1/text_encoders/qwen3vl_8b_w4a8.safetensors", "clip", "text_encoders/qwen3vl_8b_w4a8.safetensors"],
  ["Comfy-Org/Qwen-Image-2.1/vae/qwen_image_2.1_vae_bf16.safetensors", "vae", "vae/qwen_image_2.1_vae_bf16.safetensors"],
  ["lightx2v/Qwen-Image-2.1-Lightning/pytorch_lora_weights.safetensors", "lora", "pytorch_lora_weights.safetensors"],
];

async function main() {
  for (const [name, type, filename] of expected) {
    const m = byName(name);
    assert.ok(m, `catalog must contain ${name}`);
    assert.equal(m.type, type);
    assert.equal(m.filename, filename);
    assert.equal(m.id, Buffer.from(`${type}::${name}`).toString("base64"), "id must follow the catalog scheme");
    assert.equal(path.basename(modelCatalog.installedPath(m)), path.basename(filename));
  }

  const server = require("../server");
  const listener = server.start(0);
  try {
    await new Promise((r) => listener.once("listening", r));
    const base = `http://127.0.0.1:${listener.address().port}`;
    const models = (await (await fetch(base + "/api/models")).json()).models;
    for (const [name] of expected) {
      assert.ok(models.some((m) => m.name === name), `/api/models must expose ${name}`);
    }
    console.log("figurine-qwen-catalog tests PASS");
  } finally {
    listener.stopRunner();
    await new Promise((r) => listener.close(r));
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
