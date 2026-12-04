// tests/workflow.test.js — image workflows force fp16 UNET so XPU 16GB can fit
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const presets = JSON.parse(fs.readFileSync(path.join(ROOT, "preset-catalog.json"), "utf8"));
const comfy = require("../comfy");

const ernie = presets.find((p) => p.name === "Pro 3 Image");
const wf = comfy.buildWorkflow(ernie, { prompt: "test", steps: 8, cfg: 1 });
const unet = Object.values(wf).find((n) => n.class_type === "UNETLoader");
assert.ok(unet, "ERNIE workflow must have UNETLoader");
assert.equal(unet.inputs.weight_dtype, "fp16", "UNET must load as fp16 on XPU");
console.log("figurine-workflow tests PASS");
