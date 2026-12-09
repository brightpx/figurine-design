"use strict";

const assert = require("node:assert/strict");
const preset = require("../preset-catalog.json").find((p) => p.id === "qwen-image-21");
const wf = preset.workflow;
assert.ok(wf, "preset must have an API-format workflow");
assert.equal(wf["5"].class_type, "TextEncodeQwenImage21");
assert.equal(wf["7"].inputs.steps, 4);
assert.equal(wf["7"].inputs.cfg, 1);
assert.equal(wf["7"].inputs.sampler_name, "euler");
assert.equal(wf["7"].inputs.scheduler, "simple");
assert.equal(wf["3"].inputs.type, "qwen_image");
assert.match(wf["3"].inputs.clip_name, /w4a8/, "the smaller w4a8 encoder must be used");
assert.equal(wf["3"].inputs.device, "cpu", "text encoder must stay off XPU so the DiT can load");
assert.equal(preset.unsupported, false);
assert.equal(preset.requiredModels.length, 4);
assert.ok(preset.requiredModels.some((m) => /w4a8/.test(m.model)));

const comfy = require("../comfy");
const built = comfy.buildWorkflow(preset, {
  prompt: "a red cat", seed: 7, resolution: 768,
});
assert.equal(built["5"].inputs.prompt, "a red cat");
assert.equal(built["5"].inputs.negative_prompt, "", "negative prompt is no longer user-editable");
assert.equal(built["6"].inputs.width, 768);
assert.equal(built["6"].inputs.height, 768);
assert.equal(built["7"].inputs.seed, 7);
const edit = require("../preset-catalog.json").find((p) => p.id === "qwen-image-21-edit");
assert.ok(edit, "Qwen-Image-2.1 Edit preset must exist");
assert.equal(edit.category, "edit-images");
assert.equal(edit.mediaType, "image");
assert.equal(edit.uploadImage, true);
const vivid = edit.settings.find((s) => s.settingName === "vividness");
assert.ok(vivid && vivid.displayed && vivid.min === 0 && vivid.max === 2 && vivid.defaultValue === 1,
  "Qwen Edit must expose a vividness slider");
const editRes = edit.settings.find((s) => s.settingName === "resolution");
assert.ok(editRes && editRes.displayed && editRes.defaultValue === "1024x1024",
  "PC edit tab keeps the full 1024px quality default");
assert.equal(edit.unsupported, false);
assert.equal(edit.requiredModels.length, 4);
const ewf = edit.workflow;
assert.equal(ewf["5"].class_type, "TextEncodeQwenImage21");
assert.deepEqual(ewf["5"].inputs["images.image_1"], ["6", 0],
  "autogrow reference must use the dotted API key images.image_1");
assert.deepEqual(ewf["5"].inputs.vae, ["4", 0], "edit conditioning needs the VAE");
assert.deepEqual(ewf["8"].inputs.latent_image, ["5", 2], "edit must sample the 64-channel latent from the encode node");
assert.equal(ewf["8"].inputs.steps, 4);
assert.equal(ewf["7"].inputs.dtype, "int8", "Qwen cache must use int8 to fit reference latents on 16GB XPU");
assert.equal(ewf["7"].inputs.device, "auto", "KV cache back on XPU with the text encoder on CPU");
assert.equal(ewf["3"].inputs.device, "cpu", "6GB text encoder must stay off XPU while the DiT loads");
assert.equal(ewf["5"].inputs.resolution, 1024, "reference resolution back to 1024 for the timing comparison");
assert.equal(Object.values(ewf).filter((n) => n.class_type === "LoadImage").length, 1,
  "the app's edit endpoint stages exactly one source image");
const builtEdit = comfy.buildWorkflow(edit, {
  prompt: "change the jacket to blue <image1>", steps: 4, seed: 9, inputImage: "src.png",
});
assert.equal(builtEdit["6"].inputs.image, "src.png");
assert.equal(builtEdit["5"].inputs.prompt, "change the jacket to blue <image1>");
const fastEdit = comfy.buildWorkflow(edit, { prompt: "x", resolution: 768 });
assert.equal(fastEdit["5"].inputs.resolution, 768, "chat resolution must reach the edit conditioning node");
const pcEdit = comfy.buildWorkflow(edit, { prompt: "x", resolution: "768x768" });
assert.equal(pcEdit["5"].inputs.resolution, 768, "PC WxH resolution must also reach the edit node");
const rectEdit = comfy.buildWorkflow(edit, { prompt: "x", resolution: "512x1024" });
assert.equal(rectEdit["5"].inputs.resolution, 736, "rectangular PC size must map to the sqrt pixel budget");
assert.equal(comfy.buildWorkflow(edit, { prompt: "x", vividness: 0 })["5"].inputs.prompt, "x",
  "vividness 0 must leave the prompt alone");
assert.match(comfy.buildWorkflow(edit, { prompt: "x", vividness: 1 })["5"].inputs.prompt, /vivid/i);
assert.match(comfy.buildWorkflow(edit, { prompt: "x", vividness: 2 })["5"].inputs.prompt, /very vivid/i);

const chatContext = require("../public/chat-context");
const grouped = chatContext.groupPresets([{
  id: "qwen-image-21-edit", name: "Qwen-Image-2.1 Edit",
  category: "edit-images", mediaType: "image", unsupported: false,
}, {
  id: "qwen-image-21-edit-25", name: "Qwen-Image-2.1 Edit 25",
  category: "edit-images", mediaType: "image", unsupported: false,
}]);
assert.ok(grouped.some((g) => g.name === "Image Edit" && g.presets.some((p) => p.id === "qwen-image-21-edit")),
  "chat picker must offer Qwen Edit under Image Edit");
assert.ok(grouped.some((g) => g.name === "Image Edit" && g.presets.some((p) => p.id === "qwen-image-21-edit-25")),
  "chat picker must offer Qwen Edit 25 steps under Image Edit");
// Legacy clients send 20 steps / cfg 7; Lightning Qwen must override both to
// avoid an oversized sampling graph and XPU OOM. Other presets must keep
// their workflow steps/cfg (turbo models are designed for e.g. 8 steps/cfg 1;
// forcing 20/7 makes them slow and mushy).
const server = require("../server");
assert.deepEqual(server.imageParams("krea2-turbo", { prompt: "x" }), { prompt: "x" },
  "turbo presets must keep workflow steps/cfg");
assert.deepEqual(server.imageParams("sdxl", { prompt: "x", steps: 20 }), { prompt: "x", steps: 20 });
assert.deepEqual(server.imageParams("qwen-image-21", { prompt: "x", steps: 20, cfg: 7 }),
  { prompt: "x", steps: 4, cfg: 1 });
assert.deepEqual(server.editParams("qwen-image-21-edit", { prompt: "x", steps: 20, cfg: 7 }),
  { prompt: "x <image1>", steps: 4, cfg: 1 });
assert.deepEqual(server.editParams("qwen-image-21-edit", { prompt: "already <image1>", steps: 20, cfg: 7 }),
  { prompt: "already <image1>", steps: 4, cfg: 1 });
assert.deepEqual(server.editParams("qwen-image-21-edit-25", { prompt: "x", steps: 4, cfg: 7 }),
  { prompt: "x <image1>", steps: 4, cfg: 1 });
assert.equal(server.editParams("qwen-image-21-edit-25", { prompt: "x", steps: 12 }).steps, 12,
  "edit-25 must honor a user-chosen step count");
assert.equal(server.editParams("qwen-image-21-edit-25", { prompt: "x" }).steps, 25,
  "edit-25 defaults to 25 steps when unset");
assert.equal(server.editParams("qwen-image-21-edit-25", { prompt: "x", steps: "abc" }).steps, 25,
  "edit-25 falls back to 25 on non-numeric steps");
// User-selectable CFG: 1 or 2.5 honored, anything else falls back to preset default.
assert.equal(server.editParams("qwen-image-21-edit", { prompt: "x", cfg: 2.5 }).cfg, 2.5);
assert.equal(server.editParams("qwen-image-21-edit", { prompt: "x", cfg: 1 }).cfg, 1);
assert.equal(server.editParams("qwen-image-21-edit-25", { prompt: "x", cfg: 1 }).cfg, 1);
assert.equal(server.editParams("qwen-image-21-edit-25", { prompt: "x", cfg: 9 }).cfg, 1);
const allPresetsForCfg = require("../preset-catalog.json");
for (const [presetId, def] of [["qwen-image-21-edit", "1"], ["qwen-image-21-edit-25", "1"]]) {
  const preset = allPresetsForCfg.find((x) => x.id === presetId);
  const cfgSetting = preset.settings.find((s) => s.settingName === "cfg");
  assert.ok(cfgSetting && cfgSetting.type === "stringList" &&
    JSON.stringify(cfgSetting.options) === JSON.stringify(["1", "2.5"]) &&
    cfgSetting.defaultValue === def,
    `${presetId} must expose CFG choice 1 / 2.5 with default ${def}`);
}
const edit25 = require("../preset-catalog.json").find((p) => p.id === "qwen-image-21-edit-25");
assert.ok(edit25, "25-step Qwen Edit preset must exist");
assert.equal(edit25.category, "edit-images");
assert.equal(edit25.mediaType, "image");
assert.equal(edit25.uploadImage, true);
assert.equal(edit25.unsupported, false);
assert.equal(edit25.requiredModels.length, 3, "base edit needs DiT+encoder+VAE only");
assert.ok(!edit25.requiredModels.some((m) => /lora/i.test(m.model)), "no LoRA in required models");
assert.ok(!Object.values(edit25.workflow).some((n) => n.class_type === "LoraLoaderModelOnly"),
  "25-step workflow must not load the Lightning LoRA");
assert.equal(edit25.workflow["8"].inputs.steps, 25);
assert.equal(edit25.workflow["8"].inputs.cfg, 1, "base edit defaults to standard CFG 1");
assert.deepEqual(edit25.workflow["8"].inputs.latent_image, ["5", 2]);
assert.deepEqual(edit25.workflow["7"].inputs.model, ["1", 0], "cache must be fed by the UNET directly");
const stepSetting = edit25.settings.find((s) => s.settingName === "steps");
assert.equal(stepSetting.defaultValue, 25, "PC/Knative default must be 25 steps");
const built25 = comfy.buildWorkflow(edit25, { prompt: "keep it same <image1>", inputImage: "s.png" });
assert.equal(built25["6"].inputs.image, "s.png");
assert.equal(built25["8"].inputs.steps, 25);
console.log("figurine-qwen-image tests PASS");
