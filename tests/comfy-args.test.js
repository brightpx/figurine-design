// tests/comfy-args.test.js — lowvram is opt-in; default normal VRAM avoids XPU crash
const assert = require("node:assert/strict");
const comfy = require("../comfy");

assert.equal(typeof comfy.comfyArgs, "function", "comfy must expose its launch args builder");

const prev = process.env.COMFY_LOWVRAM;
delete process.env.COMFY_LOWVRAM;
let args = comfy.comfyArgs(49001);
assert.ok(args.includes("main.py") && args.includes("49001"));
assert.ok(args.includes("--input-directory"), "edit workflows need a local input directory");
assert.ok(!args.includes("--lowvram"), "default must not force lowvram");

process.env.COMFY_LOWVRAM = "1";
args = comfy.comfyArgs(49001);
assert.ok(args.includes("--lowvram") && args.includes("6"), "COMFY_LOWVRAM=1 opts into lowvram");

if (prev === undefined) delete process.env.COMFY_LOWVRAM;
else process.env.COMFY_LOWVRAM = prev;
console.log("figurine-comfy-args tests PASS");
