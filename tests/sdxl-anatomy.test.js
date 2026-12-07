// tests/sdxl-anatomy.test.js — SDXL/Juggernaut anatomy defaults.
// Negative prompt is no longer a user-controlled setting anywhere: the
// workflow keeps empty conditioning nodes only for graph wiring.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const presets = JSON.parse(fs.readFileSync(path.join(ROOT, "preset-catalog.json"), "utf8"));
const sdxl = presets.find((p) => p.id === "sdxl");
assert.ok(sdxl, "sdxl preset must exist");

const negSetting = (sdxl.settings || []).find((s) => s.settingName === "negativePrompt");
assert.ok(!negSetting, "Negative Prompt must no longer be a user setting");

const negNode = Object.values(sdxl.workflow || {}).find((n) => n && n._meta && n._meta.fixedNegative);
assert.ok(negNode, "sdxl workflow keeps an empty fixed-conditioning node for graph wiring");
assert.equal(negNode._meta.title, "Fixed conditioning");
assert.equal(negNode.inputs.text, "", "negative prompt text must be empty everywhere");

for (const p of presets) {
  for (const n of Object.values(p.workflow || {})) {
    const title = String(n._meta?.title || "");
    assert.ok(!/negativePrompt|Negative Prompt/i.test(title), `${p.id} must not name a negative prompt node`);
    if (n._meta && n._meta.fixedNegative) assert.equal(n.inputs.text, "", `${p.id} fixed conditioning must be empty`);
    // no hidden nsfw negative injection; explicit NSFW-LoRA filenames (e.g. qwen-image-edit-plus-nsfw-lora) are fine
    assert.ok(!JSON.stringify(n.inputs || {}).replace(/qwen-image-edit-plus-nsfw-lora/g, "").includes("nsfw"), `${p.id} must not carry nsfw in any node`);
  }
}
assert.ok(!JSON.stringify(presets).includes("negativePrompt"),
  "preset catalog must not contain the negativePrompt identifier");

const comfy = require("../comfy");
const built = comfy.buildWorkflow(sdxl, { prompt: "portrait photo", resolution: 1024 });
const builtLatent = Object.values(built).find((n) => n && n.class_type === "EmptyLatentImage");
assert.equal(builtLatent.inputs.width, 1024, "sdxl latent width must be 1024");
assert.equal(builtLatent.inputs.height, 1024, "sdxl latent height must be 1024");
const builtNeg = Object.values(built).find((n) => n && n._meta && n._meta.fixedNegative);
assert.equal(builtNeg.inputs.text, "", "built workflow must not inject the user prompt into fixed conditioning");

const html = fs.readFileSync(path.join(ROOT, "public", "chat.html"), "utf8");
assert.ok(html.includes('<option value="1024" selected>'),
  "chat resolution must default to 1024 (SDXL native)");
for (const file of ["public/chat.js", "server.js", "public/index.html", "comfy.js"]) {
  const src = fs.readFileSync(path.join(ROOT, file), "utf8");
  assert.ok(!src.includes("negativePrompt") && !src.includes("Negative Prompt"),
    `${file} must not expose a negative prompt`);
}

console.log("sdxl-anatomy tests PASS");
