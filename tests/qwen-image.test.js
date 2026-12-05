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
assert.equal(wf["3"].inputs.device, "default", "w4a8 is small enough to stay on the XPU");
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
console.log("figurine-qwen-image tests PASS");
