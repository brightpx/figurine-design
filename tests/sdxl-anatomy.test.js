// tests/sdxl-anatomy.test.js — SDXL/Juggernaut anatomy defaults.
// Negative prompt is no longer a user-controlled setting; the workflow keeps
// its own built-in negative conditioning so anatomy defaults stay intact.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const presets = JSON.parse(fs.readFileSync(path.join(ROOT, "preset-catalog.json"), "utf8"));
const sdxl = presets.find((p) => p.id === "sdxl");
assert.ok(sdxl, "sdxl preset must exist");

const negSetting = (sdxl.settings || []).find((s) => s.settingName === "negativePrompt");
assert.ok(!negSetting, "Negative Prompt must no longer be a user setting");

const negNode = Object.values(sdxl.workflow || {}).find((n) =>
  n && n.class_type === "CLIPTextEncode" && n._meta && n._meta.title === "negativePrompt");
assert.ok(negNode, "sdxl workflow keeps the node for graph wiring");
assert.equal(negNode.inputs.text, "", "negative prompt text must be empty everywhere");
for (const p of presets) {
  for (const n of Object.values(p.workflow || {})) {
    if (/negative/i.test(String(n._meta?.title || "")) && n.inputs && Object.hasOwn(n.inputs, "text")) {
      assert.equal(n.inputs.text, "", `${p.id} negative prompt must be empty`);
    }
  }
}

const comfy = require("../comfy");
const built = comfy.buildWorkflow(sdxl, { prompt: "portrait photo", resolution: 1024 });
const builtLatent = Object.values(built).find((n) => n && n.class_type === "EmptyLatentImage");
assert.equal(builtLatent.inputs.width, 1024, "sdxl latent width must be 1024");
assert.equal(builtLatent.inputs.height, 1024, "sdxl latent height must be 1024");
const builtNeg = Object.values(built).find((n) =>
  n && n.class_type === "CLIPTextEncode" && n._meta && n._meta.title === "negativePrompt");
assert.equal(builtNeg.inputs.text, negNode.inputs.text,
  "built workflow must keep the workflow's negative text, not a user override");

const html = fs.readFileSync(path.join(ROOT, "public", "chat.html"), "utf8");
assert.ok(html.includes('<option value="1024" selected>'),
  "chat resolution must default to 1024 (SDXL native)");
for (const file of ["public/chat.js", "server.js", "public/index.html"]) {
  const src = fs.readFileSync(path.join(ROOT, file), "utf8");
  assert.ok(!src.includes("negativePrompt") && !src.includes("Negative Prompt"),
    `${file} must not expose a negative prompt`);
}

console.log("sdxl-anatomy tests PASS");
