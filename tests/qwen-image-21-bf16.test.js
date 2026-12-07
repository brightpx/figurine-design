"use strict";

// tests/qwen-image-21-bf16.test.js — official-parameter Qwen-Image-2.1 BF16
// presets (Gen + Edit) with the diffusion file on drive D.
//
// Authoritative KSampler values extracted from the official Comfy-Org
// workflow templates (fetched 2026-12-07, hardcoded here for stability):
//   templates/image_qwen_image_2_1_t2i.json        -> KSampler (subgraph node 458)
//   templates/image_qwen_image_2_1_image_edit.json -> KSampler (subgraph node 458)
// KSampler: steps=25, cfg=1, sampler_name="euler", scheduler="simple", denoise=1
// (template note: official pipeline ~40-50 with euler; template starts at 25.)
// CLIPLoader type="qwen_image"; VAELoader qwen_image_2.1_vae_bf16.safetensors;
// TextEncodeQwenImage21 negative_prompt=""; Gen EmptyLatentImage 1024x1024 batch1;
// Edit TextEncodeQwenImage21 images.image_1 + vae + resolution 1024; no Lightning
// LoRA in the official template; prompt enhancer (pe_t2i/pe_i2i) is a separate
// optional TextGenerateV2 node this app does not have — main encoder only.
//
// Encoder choice: template's main text encoder is qwen3vl_8b_int8_convrot, but
// this app's catalog + existing Qwen-Image-2.1 presets ship qwen3vl_8b_w4a8
// (installed); reuse the existing w4a8 catalog entry, do not duplicate it.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const tmp = path.join(os.tmpdir(), "fig-qwen21-bf16-" + process.pid);
process.env.DATA_DIR = path.join(tmp, "data");
process.env.PLAYGROUND_MODELS = path.join(tmp, "playground");
process.env.HF_HUB_CACHE = path.join(tmp, "hf");
fs.rmSync(tmp, { recursive: true, force: true });

const modelCatalog = require("../model-catalog");
const comfy = require("../comfy");
const presets = require("../preset-catalog.json");

// --- official template values (citation: template filenames above) ----------
const TEMPLATE_SAMPLER = {
  steps: 25, // image_qwen_image_2_1_t2i.json + image_qwen_image_2_1_image_edit.json
  cfg: 1,
  sampler_name: "euler",
  scheduler: "simple",
  denoise: 1,
};
const TEMPLATE_T2I = "image_qwen_image_2_1_t2i.json";
const TEMPLATE_EDIT = "image_qwen_image_2_1_image_edit.json";

const BF16_NAME = "Comfy-Org/Qwen-Image-2.1/diffusion_models/qwen_image_2.1_bf16.safetensors";
const BF16_ID = Buffer.from("unet::" + BF16_NAME).toString("base64");
const BF16_COMFY = "Comfy-Org---Qwen-Image-2.1\\diffusion_models\\qwen_image_2.1_bf16.safetensors";
const CLIP_NAME = "Comfy-Org/Qwen-Image-2.1/text_encoders/qwen3vl_8b_w4a8.safetensors";
const CLIP_COMFY = "Comfy-Org---Qwen-Image-2.1\\text_encoders\\qwen3vl_8b_w4a8.safetensors";
const VAE_NAME = "Comfy-Org/Qwen-Image-2.1/vae/qwen_image_2.1_vae_bf16.safetensors";
const VAE_COMFY = "Comfy-Org---Qwen-Image-2.1\\vae\\qwen_image_2.1_vae_bf16.safetensors";

const GEN_ID = "qwen-image-21-bf16";
const EDIT_ID = "qwen-image-21-edit-bf16";

const byId = (id) => {
  const p = presets.find((x) => x.id === id);
  assert.ok(p, `preset ${id} must exist`);
  return p;
};
const nodes = (wf) => Object.values(wf || {});
const ofType = (wf, type) => nodes(wf).filter((n) => n.class_type === type);
const ksampler = (wf) => {
  const k = ofType(wf, "KSampler");
  assert.equal(k.length, 1, "exactly one KSampler");
  return k[0].inputs;
};
const setting = (p, name) => p.settings.find((s) => s.settingName === name || s.label === name);

function checkSampler(inputs, cite) {
  assert.equal(inputs.steps, TEMPLATE_SAMPLER.steps, `${cite}: steps==template`);
  assert.equal(inputs.cfg, TEMPLATE_SAMPLER.cfg, `${cite}: cfg==template`);
  assert.equal(inputs.sampler_name, TEMPLATE_SAMPLER.sampler_name, `${cite}: sampler==template`);
  assert.equal(inputs.scheduler, TEMPLATE_SAMPLER.scheduler, `${cite}: scheduler==template`);
  assert.equal(inputs.denoise, TEMPLATE_SAMPLER.denoise, `${cite}: denoise==template`);
}

function checkNoLora(wf, id) {
  assert.ok(!nodes(wf).some((n) => /lora/i.test(n.class_type)), `${id}: no LoRA node`);
  assert.ok(!Object.values(wf).some((n) => /lora/i.test(JSON.stringify(n.inputs || {}))), `${id}: no lora reference`);
}

async function main() {
  // ---- 1. model catalog entry --------------------------------------------
  const entry = modelCatalog.all().find((m) => m.name === BF16_NAME);
  assert.ok(entry, `catalog must contain ${BF16_NAME}`);
  assert.equal(entry.type, "unet");
  assert.equal(entry.backend, "comfyui");
  assert.equal(entry.repoId, "Comfy-Org/Qwen-Image-2.1");
  assert.equal(entry.filename, "diffusion_models/qwen_image_2.1_bf16.safetensors");
  assert.equal(entry.gb, 13.25, "gb must be 13.25 (14,230,280,616 bytes)");
  // id derivation follows the catalog scheme: base64(`${type}::${name}`)
  assert.equal(entry.id, BF16_ID, "id must follow the catalog scheme");
  // root -> D:\figurine-models (Krea2-Noct / NVFP4 precedent); diffusion file on D:
  assert.equal(entry.root, "D:\\figurine-models");
  const installed = modelCatalog.installedPath(entry);
  assert.ok(installed.startsWith("D:\\figurine-models"),
    `BF16 DiT must be stored on drive D, got ${installed}`);
  assert.equal(installed, path.join("D:\\figurine-models", "unet",
    "Comfy-Org---Qwen-Image-2.1", "diffusion_models", "qwen_image_2.1_bf16.safetensors"));
  // existing encoder + VAE catalog entries are reused, not duplicated
  const clip = modelCatalog.all().find((m) => m.name === CLIP_NAME);
  const vae = modelCatalog.all().find((m) => m.name === VAE_NAME);
  assert.ok(clip && clip.type === "clip", "existing qwen3vl_8b_w4a8 clip entry");
  assert.ok(vae && vae.type === "vae", "existing qwen_image_2.1_vae_bf16 vae entry");
  assert.equal(modelCatalog.all().filter((m) => m.name === CLIP_NAME).length, 1, "no duplicate encoder");
  assert.equal(modelCatalog.all().filter((m) => m.name === VAE_NAME).length, 1, "no duplicate vae");

  // ---- 2. Gen preset ------------------------------------------------------
  const gen = byId(GEN_ID);
  assert.equal(gen.name, "Qwen-Image-2.1 BF16");
  assert.equal(gen.category, "create-images");
  assert.equal(gen.mediaType, "image");
  assert.notEqual(gen.unsupported, true);
  assert.ok(Array.isArray(gen.variants) && gen.variants.length === 0, "no variants");
  // requiredModels exact: new D: bf16 diffusion + existing w4a8 clip + existing vae
  assert.deepEqual(gen.requiredModels, [
    { type: "unet", model: BF16_NAME },
    { type: "clip", model: CLIP_NAME },
    { type: "vae", model: VAE_NAME },
  ]);
  checkNoLora(gen.workflow, GEN_ID);
  // UNETLoader -> bf16 file, ComfyUI name as seen via extra_model_paths (D: entry)
  const gUnet = ofType(gen.workflow, "UNETLoader");
  assert.equal(gUnet.length, 1);
  assert.equal(gUnet[0].inputs.unet_name, BF16_COMFY);
  assert.equal(gUnet[0].inputs.weight_dtype, "default");
  // CLIPLoader type qwen_image + existing w4a8 encoder; VAE bf16
  const gClip = ofType(gen.workflow, "CLIPLoader");
  assert.equal(gClip.length, 1);
  assert.equal(gClip[0].inputs.clip_name, CLIP_COMFY);
  assert.equal(gClip[0].inputs.type, "qwen_image");
  assert.equal(ofType(gen.workflow, "VAELoader")[0].inputs.vae_name, VAE_COMFY);
  // TextEncodeQwenImage21 + negative conditioning approach from template
  const gEnc = ofType(gen.workflow, "TextEncodeQwenImage21");
  assert.equal(gEnc.length, 1);
  assert.equal(gEnc[0].inputs.negative_prompt, "");
  assert.equal(gEnc[0].inputs.resolution, 1024);
  const gKs = ksampler(gen.workflow);
  checkSampler(gKs, `${GEN_ID} (${TEMPLATE_T2I})`);
  // KSampler wired: model<-UNET, positive/negative<-encode, latent<-EmptyLatentImage
  const unetId = Object.keys(gen.workflow).find((k) => gen.workflow[k].class_type === "UNETLoader");
  const encId = Object.keys(gen.workflow).find((k) => gen.workflow[k].class_type === "TextEncodeQwenImage21");
  const latId = Object.keys(gen.workflow).find((k) => gen.workflow[k].class_type === "EmptyLatentImage");
  assert.ok(Array.isArray(gKs.model) && (gKs.model[0] === unetId || ofType(gen.workflow, "QwenImage21Cache").length === 1),
    "KSampler model from UNET (optionally via QwenImage21Cache)");
  assert.deepEqual(gKs.positive, [encId, 0]);
  assert.deepEqual(gKs.negative, [encId, 1]);
  assert.deepEqual(gKs.latent_image, [latId, 0]);
  const latent = gen.workflow[latId].inputs;
  assert.equal(latent.width, 1024); assert.equal(latent.height, 1024); assert.equal(latent.batch_size, 1);
  // VAEDecode + SaveImage output
  const vaeDec = ofType(gen.workflow, "VAEDecode");
  assert.equal(vaeDec.length, 1);
  assert.ok(ofType(gen.workflow, "SaveImage").length === 1, "SaveImage output");
  // settings defaults == template == workflow
  assert.equal(setting(gen, "prompt").defaultValue, "");
  assert.equal(setting(gen, "seed").defaultValue, -1);
  assert.equal(setting(gen, "steps").defaultValue, TEMPLATE_SAMPLER.steps, "steps setting default == template steps");
  assert.equal(setting(gen, "steps").settingName, "steps");
  assert.equal(setting(gen, "resolution").defaultValue, "1024x1024");
  assert.equal(setting(gen, "batchSize").defaultValue, 1, "batch 1");
  assert.equal(setting(gen, "showPreview").defaultValue, true, "preview on");
  const gSafety = gen.settings.find((s) => s.label === "Safety Check");
  assert.ok(gSafety && gSafety.defaultValue === 0 && gSafety.nodeTitle === "SafetyCheckerStrength" && gSafety.nodeInput === "b", "safety 0");

  // ---- 3. Edit preset -----------------------------------------------------
  const edit = byId(EDIT_ID);
  assert.equal(edit.name, "Qwen-Image-2.1 BF16 Edit");
  assert.equal(edit.category, "edit-images");
  assert.equal(edit.mediaType, "image");
  assert.equal(edit.uploadImage, true, "edit preset must accept image upload");
  assert.notEqual(edit.unsupported, true);
  assert.ok(Array.isArray(edit.variants) && edit.variants.length === 0, "no variants");
  assert.deepEqual(edit.requiredModels, [
    { type: "unet", model: BF16_NAME },
    { type: "clip", model: CLIP_NAME },
    { type: "vae", model: VAE_NAME },
  ]);
  checkNoLora(edit.workflow, EDIT_ID);
  const eUnet = ofType(edit.workflow, "UNETLoader");
  assert.equal(eUnet.length, 1);
  assert.equal(eUnet[0].inputs.unet_name, BF16_COMFY);
  const eClip = ofType(edit.workflow, "CLIPLoader");
  assert.equal(eClip[0].inputs.clip_name, CLIP_COMFY);
  assert.equal(eClip[0].inputs.type, "qwen_image");
  assert.equal(ofType(edit.workflow, "VAELoader")[0].inputs.vae_name, VAE_COMFY);
  // LoadImage + TextEncodeQwenImage21 with images.image_1 autogrow + KSampler + decode/save
  const loads = ofType(edit.workflow, "LoadImage");
  assert.equal(loads.length, 1, "exactly one LoadImage source");
  const loadId = Object.keys(edit.workflow).find((k) => edit.workflow[k].class_type === "LoadImage");
  const eEnc = ofType(edit.workflow, "TextEncodeQwenImage21");
  assert.equal(eEnc.length, 1);
  const eEncId = Object.keys(edit.workflow).find((k) => edit.workflow[k].class_type === "TextEncodeQwenImage21");
  assert.deepEqual(eEnc[0].inputs["images.image_1"], [loadId, 0], "autogrow dotted key images.image_1");
  assert.ok(eEnc[0].inputs.vae, "edit conditioning needs VAE");
  assert.equal(eEnc[0].inputs.negative_prompt, "");
  const eKs = ksampler(edit.workflow);
  checkSampler(eKs, `${EDIT_ID} (${TEMPLATE_EDIT})`);
  assert.deepEqual(eKs.positive, [eEncId, 0]);
  assert.deepEqual(eKs.negative, [eEncId, 1]);
  assert.deepEqual(eKs.latent_image, [eEncId, 2], "edit samples latent from encode node");
  assert.equal(ofType(edit.workflow, "VAEDecode").length, 1);
  assert.equal(ofType(edit.workflow, "SaveImage").length, 1);
  // input-image setting wiring (PC staging) mirrors edit-25
  const imgSetting = edit.settings.find((s) => s.type === "image");
  assert.ok(imgSetting && imgSetting.nodeTitle === "Load Image" && imgSetting.nodeInput === "image", "Input Image setting");
  // settings mirror edit-25
  assert.equal(setting(edit, "prompt").defaultValue, "");
  assert.equal(setting(edit, "seed").defaultValue, -1);
  assert.equal(setting(edit, "steps").defaultValue, TEMPLATE_SAMPLER.steps, "steps==template");
  const eCfg = edit.settings.find((s) => s.settingName === "cfg" || s.label === "CFG");
  assert.ok(eCfg && String(eCfg.defaultValue) === "1", "CFG setting default == template cfg 1");
  assert.equal(setting(edit, "resolution").defaultValue, "1024x1024");
  assert.equal(setting(edit, "batchSize").defaultValue, 1, "batch 1");
  assert.equal(setting(edit, "showPreview").defaultValue, true);
  const eSafety = edit.settings.find((s) => s.label === "Safety Check");
  assert.ok(eSafety && eSafety.defaultValue === 0, "safety 0");

  // ---- 4. buildWorkflow prompt injection unchanged ------------------------
  const builtGen = comfy.buildWorkflow(gen, { prompt: "ZZ_TEST_PROMPT", seed: 1234 });
  assert.ok(ofType(builtGen, "TextEncodeQwenImage21").some((n) => String(n.inputs.prompt || "").includes("ZZ_TEST_PROMPT")),
    `${GEN_ID}: prompt injected`);
  assert.equal(ksampler(builtGen).steps, TEMPLATE_SAMPLER.steps, "workflow steps unchanged when not passed");
  assert.equal(ksampler(builtGen).cfg, TEMPLATE_SAMPLER.cfg, "workflow cfg unchanged when not passed");
  const genSeed = Object.values(builtGen).find((n) => Object.hasOwn(n.inputs || {}, "seed"));
  assert.equal(genSeed.inputs.seed, 1234, "seed applied");
  const builtEdit = comfy.buildWorkflow(edit, { prompt: "change background to a sunset beach <image1>", inputImage: "src.png", seed: 42 });
  const be = ofType(builtEdit, "TextEncodeQwenImage21")[0];
  assert.ok(String(be.inputs.prompt).includes("change background to a sunset beach"), "edit prompt injected");
  assert.ok(String(be.inputs.prompt).includes("<image1>"), "<image1> reference preserved");
  assert.equal(ofType(builtEdit, "LoadImage")[0].inputs.image, "src.png", "LoadImage receives source");
  assert.deepEqual(be.inputs["images.image_1"], [loadId, 0], "autogrow link intact");
  assert.equal(ksampler(builtEdit).steps, TEMPLATE_SAMPLER.steps);
  assert.equal(ksampler(builtEdit).cfg, TEMPLATE_SAMPLER.cfg);

  // ---- 5. server wiring ----------------------------------------------------
  const server = require("../server");
  // imageParams: NOT in the Lightning 4/1 force case; pass-through; template defaults when absent.
  assert.deepEqual(server.imageParams(GEN_ID, { prompt: "x" }), { prompt: "x" },
    "no forcing; workflow/template defaults rule when steps/cfg absent");
  assert.deepEqual(server.imageParams(GEN_ID, { prompt: "x", steps: 40, cfg: 1 }), { prompt: "x", steps: 40, cfg: 1 },
    "body steps/cfg passed through as generic preset");
  assert.deepEqual(server.imageParams(GEN_ID, { prompt: "x", steps: 20, cfg: 7 }), { prompt: "x", steps: 20, cfg: 7 },
    `${GEN_ID} must NOT be forced to Lightning 4/1`);
  // editParams: bf16 edit case consistent with template; withRef like edit-25; NO pickCfg / no forcing.
  const ep = server.editParams(EDIT_ID, { prompt: "x" });
  assert.equal(ep.prompt, "x <image1>", "withRef <image1> appended like edit-25");
  assert.ok(!Object.hasOwn(ep, "cfg") || ep.cfg === undefined, "no cfg forcing");
  assert.ok(!Object.hasOwn(ep, "steps") || ep.steps === undefined, "no steps forcing; template default rules");
  const ep2 = server.editParams(EDIT_ID, { prompt: "already <image1>", cfg: 1, steps: 25 });
  assert.equal(ep2.prompt, "already <image1>", "<image1> not doubled");
  assert.equal(ep2.cfg, 1, "cfg passthrough");
  assert.equal(ep2.steps, 25, "steps passthrough");
  const ep3 = server.editParams(EDIT_ID, { prompt: "" });
  assert.equal(ep3.prompt, "<image1>", "empty prompt -> <image1>");
  const ep4 = server.editParams(EDIT_ID, { prompt: "x", cfg: 1 });
  assert.equal(ep4.cfg, 1, "template cfg 1 reaches server");
  assert.equal(server.editParams(EDIT_ID, { prompt: "x", cfg: "1" }).cfg, "1", "string cfg passthrough (comfy Number())");

  // ---- 6. requirements endpoint: missing iff bf16 file absent -------------
  const listener = server.app.listen(0);
  try {
    await new Promise((r) => listener.once("listening", r));
    const base = `http://127.0.0.1:${listener.address().port}`;
    const ditPath = modelCatalog.installedPath(entry);
    const wasPresent = fs.existsSync(ditPath);
    const reqGen = await (await fetch(base + "/api/presets/" + GEN_ID + "/requirements")).json();
    assert.equal(reqGen.presetId, GEN_ID);
    assert.equal(reqGen.missing.some((m) => m.name === BF16_NAME), !wasPresent,
      `${GEN_ID} requirements missing iff bf16 file absent`);
    const reqEdit = await (await fetch(base + "/api/presets/" + EDIT_ID + "/requirements")).json();
    assert.equal(reqEdit.presetId, EDIT_ID);
    assert.equal(reqEdit.missing.some((m) => m.name === BF16_NAME), !wasPresent,
      `${EDIT_ID} requirements missing iff bf16 file absent`);
    const models = (await (await fetch(base + "/api/models")).json()).models;
    assert.ok(models.some((m) => m.name === BF16_NAME), "/api/models exposes the BF16 DiT");
    // chat picker grouping (public/chat-context.js), verified by test
    const chatContext = require("../public/chat-context");
    const grouped = chatContext.groupPresets(presets);
    const pickable = (name) => grouped.find((g) => g.name === name)?.presets.map((p) => p.id) || [];
    assert.ok(pickable("Image Gen").includes(GEN_ID), `${GEN_ID} in Image Gen group`);
    assert.ok(pickable("Image Edit").includes(EDIT_ID), `${EDIT_ID} in Image Edit group`);
    assert.ok(chatContext.presetStrength(GEN_ID).length > 0, `MODEL_STRENGTHS has ${GEN_ID} (Thai)`);
    assert.ok(chatContext.presetStrength(EDIT_ID).length > 0, `MODEL_STRENGTHS has ${EDIT_ID} (Thai)`);
    assert.ok(/BF16/.test(chatContext.presetStrength(GEN_ID)), "gen strength mentions BF16");
    assert.ok(/BF16/.test(chatContext.presetStrength(EDIT_ID)), "edit strength mentions BF16");
    // PC label-keyed plumbing: setting "CFG" -> params.cfg
    const html = fs.readFileSync(path.join(__dirname, "..", "public", "index.html"), "utf8");
    assert.ok(/"CFG"\s*:\s*"cfg"/.test(html), 'PC settingKey maps "CFG" -> "cfg"');
    console.log("figurine-qwen-image-21-bf16 tests PASS");
  } finally {
    await new Promise((r) => listener.close(r));
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
