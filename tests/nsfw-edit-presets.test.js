"use strict";

// tests/nsfw-edit-presets.test.js — two NSFW image-edit presets.
// (A) flux-kontext-nsfw: clone flux-kontext + JD3 Nudify Kontext LoRA.
// (B) qwen-image-2511-edit-nsfw: Qwen-Image-Edit-2511 int8 + MCNL NSFW LoRA.
// Official template for (B): Comfy-Org/workflow_templates
//   templates/image_qwen_image_edit_2511.json  (KSampler turbo-off: steps=40, cfg=4, euler, simple, denoise=1)
// Catalog entries reference exact HF repo/paths + byte-exact GiB; all 4 in (B) downloaded to D:.
// No explicit prompts in tests; no real-person imagery; smokes use benign prompts + fictional base.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const tmp = path.join(os.tmpdir(), "fig-nsfw-edit-" + process.pid);
process.env.DATA_DIR = path.join(tmp, "data");
process.env.PLAYGROUND_MODELS = path.join(tmp, "playground");
process.env.HF_HUB_CACHE = path.join(tmp, "hf");
fs.rmSync(tmp, { recursive: true, force: true });

const modelCatalog = require("../model-catalog");
const comfy = require("../comfy");
const presets = require("../preset-catalog.json");

const byId = (id) => { const p = presets.find((x) => x.id === id); assert.ok(p, `preset ${id} must exist`); return p; };
const nodes = (wf) => Object.values(wf || {});
const ofType = (wf, t) => nodes(wf).filter((n) => n.class_type === t);
const modelByName = (n) => modelCatalog.all().find((m) => m.name === n);
const ROOT = "D:\\figurine-models";

async function main() {
  // ---------- (A) Flux Kontext NSFW LoRA ----------
  const FK_NSFW = "flux-kontext-nsfw";
  const JD3_NAME = "wkrisdiyanto/fluxkontextdevlora/JD3s_Nudify_Kontext.safetensors"; // mirror; JD3GEN/JD3_Nudify_Kontext_LoRa disabled
  const JD3_COMFY = "wkrisdiyanto---fluxkontextdevlora\\JD3s_Nudify_Kontext.safetensors";
  const jd3 = modelByName(JD3_NAME);
  assert.ok(jd3, "JD3 LoRA catalog entry");
  assert.equal(jd3.type, "lora");
  assert.equal(jd3.repoId, "wkrisdiyanto/fluxkontextdevlora");
  assert.equal(jd3.filename, "JD3s_Nudify_Kontext.safetensors");
  assert.equal(jd3.gb, 0.32, "343,806,384 bytes = 0.32 GiB");
  assert.equal(jd3.root, ROOT);
  assert.equal(jd3.id, Buffer.from("lora::" + JD3_NAME).toString("base64"), "id convention");
  assert.ok(modelCatalog.installedPath(jd3).startsWith(ROOT + "\\lora\\") || modelCatalog.installedPath(jd3).startsWith(ROOT + "\\"), "on D:");

  const fk = byId(FK_NSFW);
  assert.equal(fk.name, "Flux Kontext NSFW LoRA");
  assert.equal(fk.category, "edit-images");
  assert.equal(fk.mediaType, "image");
  assert.equal(fk.uploadImage, true);
  assert.notEqual(fk.unsupported, true);
  // settings identical to flux-kontext
  const base = byId("flux-kontext");
  assert.deepEqual(fk.settings, base.settings, "settings identical to flux-kontext");
  // requiredModels = flux-kontext's + JD3
  assert.deepEqual(fk.requiredModels, [...base.requiredModels, { type: "lora", model: JD3_NAME }], "requiredModels = flux-kontext + JD3");
  // LoraLoaderModelOnly JD3 strength 1.0 chained after existing Turbo Alpha loader; Turbo Alpha unchanged; sampler/guidance/steps unchanged
  const turbo = ofType(fk.workflow, "LoraLoader").find((n) => /Turbo-Alpha/i.test(String(n.inputs.lora_name)));
  assert.ok(turbo, "existing Turbo Alpha LoraLoader kept");
  assert.equal(turbo.inputs.strength_model, 1); assert.equal(turbo.inputs.strength_clip, 1);
  const jd3Nodes = ofType(fk.workflow, "LoraLoaderModelOnly").filter((n) => String(n.inputs.lora_name || "").includes("JD3s_Nudify_Kontext"));
  assert.equal(jd3Nodes.length, 1, "one JD3 LoraLoaderModelOnly");
  assert.equal(jd3Nodes[0].inputs.lora_name, JD3_COMFY);
  assert.equal(jd3Nodes[0].inputs.strength_model, 1.0, "JD3 strength 1.0");
  // chained after Turbo Alpha (model input references Turbo Alpha output or base feeding it)
  assert.ok(Array.isArray(jd3Nodes[0].inputs.model), "JD3 model input linked");
  const turboId = Object.keys(fk.workflow).find((k) => fk.workflow[k] === turbo);
  assert.equal(jd3Nodes[0].inputs.model[0], turboId, "JD3 chained after Turbo Alpha");
  // sampler/guidance/steps unchanged vs flux-kontext
  const ks = ofType(fk.workflow, "BasicScheduler")[0].inputs;
  const ksBase = ofType(base.workflow, "BasicScheduler")[0].inputs;
  assert.equal(ks.scheduler, ksBase.scheduler); assert.equal(ks.steps, ksBase.steps); assert.equal(ks.denoise, ksBase.denoise);
  assert.equal(ofType(fk.workflow, "KSamplerSelect")[0].inputs.sampler_name, ofType(base.workflow, "KSamplerSelect")[0].inputs.sampler_name);
  assert.equal(ofType(fk.workflow, "FluxGuidance")[0].inputs.guidance, ofType(base.workflow, "FluxGuidance")[0].inputs.guidance);
  // chat strength entry (Thai)
  const chatContext = require("../public/chat-context");
  assert.ok(chatContext.presetStrength(FK_NSFW).length > 0, "MODEL_STRENGTHS flux-kontext-nsfw (Thai)");
  const grouped = chatContext.groupPresets(presets);
  assert.ok(grouped.find((g) => g.name === "Image Edit").presets.some((p) => p.id === FK_NSFW), "Image Edit group");
  // buildWorkflow prompt injection + LoadImage wiring unchanged
  const built = comfy.buildWorkflow(fk, { prompt: "ZZ_NSFW_TEST", inputImage: "src.png", seed: 7 });
  assert.ok(ofType(built, "CLIPTextEncode").some((n) => String(n.inputs.text || "").includes("ZZ_NSFW_TEST")), "prompt injected");
  assert.ok(ofType(built, "LoraLoaderModelOnly").some((n) => String(n.inputs.lora_name).includes("JD3s_Nudify_Kontext")), "JD3 in built graph");

  // ---------- (B) Qwen-Image-Edit-2511 NSFW ----------
  const QWEN_NSFW = "qwen-image-2511-edit-nsfw";
  const q = byId(QWEN_NSFW);
  assert.equal(q.name, "Qwen-Image-Edit-2511 NSFW");
  assert.equal(q.category, "edit-images");
  assert.equal(q.mediaType, "image");
  assert.equal(q.uploadImage, true);
  // smoke failed on XPU (access violation in load_unet); unsupported=true + Thai reason; files + catalog kept
  assert.equal(q.unsupported, true);
  assert.ok(typeof q.unsupportedReason === "string" && q.unsupportedReason.length > 0, "Thai unsupportedReason");
  // 4 new catalog entries, D: roots, byte-exact GiB
  const E2511 = "Comfy-Org/Qwen-Image-Edit/split_files/diffusion_models/qwen_image_edit_2511_int8_convrot.safetensors";
  const ENC = "Comfy-Org/HunyuanVideo_1.5_repackaged/split_files/text_encoders/qwen_2.5_vl_7b_fp8_scaled.safetensors";
  const VAE = "Comfy-Org/Qwen-Image_ComfyUI/split_files/vae/qwen_image_vae.safetensors";
  const MCNL = "ScottzillaSystems/qwen-image-edit-plus-nsfw-lora/qwen-image-edit-plus-nsfw-lora.safetensors";
  const expect = [
    ["unet", E2511, "split_files/diffusion_models/qwen_image_edit_2511_int8_convrot.safetensors", 19.09, "Comfy-Org/Qwen-Image-Edit", "split_files/diffusion_models/qwen_image_edit_2511_int8_convrot.safetensors"],
    ["clip", ENC, "split_files/text_encoders/qwen_2.5_vl_7b_fp8_scaled.safetensors", 8.74, "Comfy-Org/HunyuanVideo_1.5_repackaged", "split_files/text_encoders/qwen_2.5_vl_7b_fp8_scaled.safetensors"],
    ["vae", VAE, "split_files/vae/qwen_image_vae.safetensors", 0.24, "Comfy-Org/Qwen-Image_ComfyUI", "split_files/vae/qwen_image_vae.safetensors"],
    ["lora", MCNL, "qwen-image-edit-plus-nsfw-lora.safetensors", 0.55, "ScottzillaSystems/qwen-image-edit-plus-nsfw-lora", "qwen-image-edit-plus-nsfw-lora.safetensors"],
  ];
  for (const [type, name, filename, gb, repoId, file] of expect) {
    const e = modelByName(name);
    assert.ok(e, `catalog ${name}`);
    assert.equal(e.type, type); assert.equal(e.filename, filename); assert.equal(e.gb, gb, `${name} gb GiB`);
    assert.equal(e.repoId, repoId); assert.equal(e.root, ROOT);
    assert.equal(e.id, Buffer.from(type + "::" + name).toString("base64"), "id convention");
    assert.ok(modelCatalog.installedPath(e).startsWith(ROOT + "\\" + type + "\\"), "D: + type root");
  }
  assert.deepEqual(q.requiredModels, expect.map(([type, name]) => ({ type, model: name })), "requiredModels = exactly the 4 new entries");
  // workflow: UNETLoader 2511 -> LoraLoaderModelOnly MCNL strength1 -> TextEncodeQwenImageEditPlus -> ConditioningZeroOut -> KSampler -> VAEDecode -> SaveImage
  const unet = ofType(q.workflow, "UNETLoader")[0];
  assert.ok(String(unet.inputs.unet_name).includes("qwen_image_edit_2511_int8_convrot"), "2511 int8 unet");
  const mcnl = ofType(q.workflow, "LoraLoaderModelOnly")[0];
  assert.equal(mcnl.inputs.strength_model, 1.0, "MCNL strength 1.0");
  assert.ok(String(mcnl.inputs.lora_name).includes("qwen-image-edit-plus-nsfw-lora"), "MCNL lora");
  const enc = ofType(q.workflow, "TextEncodeQwenImageEditPlus")[0];
  assert.ok(enc, "TextEncodeQwenImageEditPlus");
  assert.ok(Array.isArray(enc.inputs.image1), "LoadImage -> image1");
  assert.equal(ofType(q.workflow, "LoadImage").length, 1);
  const zero = ofType(q.workflow, "ConditioningZeroOut")[0];
  assert.ok(zero, "ConditioningZeroOut negative");
  const k = ofType(q.workflow, "KSampler")[0].inputs;
  // official template image_qwen_image_edit_2511.json (turbo off): steps=40, cfg=4, euler, simple, denoise=1
  assert.equal(k.steps, 40, "template steps 40");
  assert.equal(k.cfg, 4, "template cfg 4");
  assert.equal(k.sampler_name, "euler"); assert.equal(k.scheduler, "simple"); assert.equal(k.denoise, 1);
  assert.ok(ofType(q.workflow, "VAEDecode").length === 1 && ofType(q.workflow, "SaveImage").length === 1, "decode + save");
  // comfy already injects prompt into TextEncodeQwenImageEditPlus (verify, don't duplicate); no <image1>; no server forcing
  const bq = comfy.buildWorkflow(q, { prompt: "ZZ_QWEN_NSFW", inputImage: "src.png", seed: 3, steps: 40, cfg: 4 });
  assert.ok(ofType(bq, "TextEncodeQwenImageEditPlus").some((n) => String(n.inputs.prompt || "").includes("ZZ_QWEN_NSFW")), "prompt injected");
  assert.equal(ofType(bq, "KSampler")[0].inputs.steps, 40); assert.equal(ofType(bq, "KSampler")[0].inputs.cfg, 4);
  assert.ok(!JSON.stringify(bq).includes("<image1>"), "no <image1> for TextEncodeQwenImageEditPlus");
  const server = require("../server");
  const ep = server.editParams(QWEN_NSFW, { prompt: "x", cfg: 1, steps: 4 });
  assert.equal(ep.prompt, "x", "no <image1> withRef for this preset");
  assert.equal(ep.cfg, 1, "no cfg forcing"); assert.equal(ep.steps, 4, "no steps forcing");
  // settings mirror template defaults
  const s = (n) => q.settings.find((x) => x.settingName === n || x.label === n);
  assert.ok(s("prompt") && s("seed")); assert.equal(s("steps").defaultValue, 40); assert.equal(String(s("cfg").defaultValue), "4");
  // chat isQwenEdit does not send cfg 1/2.5 here (template cfg 4 rules); documented
  const chatSrc = fs.readFileSync(path.join(__dirname, "..", "public", "chat.js"), "utf8");
  const isQwen = chatSrc.match(/function isQwenEdit[\s\S]*?\n  \}/)[0];
  assert.ok(!isQwen.includes(QWEN_NSFW), "qwen-image-2511-edit-nsfw not in isQwenEdit (no cfg 1/2.5 override)");
  // requirements: all 4 missing while files absent
  const listener = server.app.listen(0);
  try {
    await new Promise((r) => listener.once("listening", r));
    const base = `http://127.0.0.1:${listener.address().port}`;
    const req = await (await fetch(base + "/api/presets/" + QWEN_NSFW + "/requirements")).json();
    assert.equal(req.presetId, QWEN_NSFW);
    // revised scope: all 4 downloaded to D:; requirements missing=[] (full list, not just our 4)
    assert.deepEqual(req.missing, [], "requirements missing=[] now that all 4 files are on D:");
    // (A) requirements: base flux models + JD3; JD3 missing iff file absent
    const reqA = await (await fetch(base + "/api/presets/" + FK_NSFW + "/requirements")).json();
    assert.ok(reqA.missing.some((m) => m.name === JD3_NAME) === !fs.existsSync(modelCatalog.installedPath(jd3)), "JD3 missing iff absent");
    console.log("nsfw-edit-presets tests PASS");
  } finally { await new Promise((r) => listener.close(r)); }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
