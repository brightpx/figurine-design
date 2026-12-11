// tests/comfy-args.test.js — lowvram is opt-in; default normal VRAM avoids XPU crash
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const comfy = require("../comfy");

assert.equal(typeof comfy.comfyArgs, "function", "comfy must expose its launch args builder");

// Isolated DATA_DIR: the persisted low-VRAM choice lives on disk, so the
// test must never read the real data dir (a user-enabled flag would flip
// these default assertions).
const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "comfy-args-"));
const prevDataDir = process.env.DATA_DIR;
process.env.DATA_DIR = tmpDataDir;

const prev = process.env.COMFY_LOWVRAM;
const prevCacheClassic = process.env.COMFY_CACHE_CLASSIC;
delete process.env.COMFY_CACHE_CLASSIC;
delete process.env.COMFY_LOWVRAM;
let args = comfy.comfyArgs(49001);
assert.ok(args.includes("main.py") && args.includes("49001"));
assert.ok(args.includes("--input-directory"), "edit workflows need a local input directory");
assert.ok(!args.includes("--lowvram"), "default must not force lowvram");

process.env.COMFY_LOWVRAM = "1";
args = comfy.comfyArgs(49001);
assert.ok(args.includes("--lowvram") && args.includes("6"), "COMFY_LOWVRAM=1 opts into lowvram");

// ---- Cache mode: classic (keep loader outputs) vs RAM-pressure; env opt-out
delete process.env.COMFY_LOWVRAM;
// default (unset COMFY_CACHE_CLASSIC): include --cache-classic
delete process.env.COMFY_CACHE_CLASSIC;
args = comfy.comfyArgs(49001);
assert.ok(args.includes("--cache-classic"), "default must include --cache-classic (keep loaded models between same-preset jobs)");
// COMFY_CACHE_CLASSIC=0 omits it (previous RAM-pressure default)
process.env.COMFY_CACHE_CLASSIC = "0";
args = comfy.comfyArgs(49001);
assert.ok(!args.includes("--cache-classic"), "COMFY_CACHE_CLASSIC=0 omits --cache-classic");
// other values -> include
process.env.COMFY_CACHE_CLASSIC = "1";
args = comfy.comfyArgs(49001);
assert.ok(args.includes("--cache-classic"), "COMFY_CACHE_CLASSIC=1 includes");
process.env.COMFY_CACHE_CLASSIC = "";
args = comfy.comfyArgs(49001);
assert.ok(args.includes("--cache-classic"), "empty string -> include (only \"0\" opts out)");

if (prev === undefined) delete process.env.COMFY_LOWVRAM;
else process.env.COMFY_LOWVRAM = prev;
if (prevCacheClassic === undefined) delete process.env.COMFY_CACHE_CLASSIC;
else process.env.COMFY_CACHE_CLASSIC = prevCacheClassic;
if (prevDataDir === undefined) delete process.env.DATA_DIR;
else process.env.DATA_DIR = prevDataDir;
try { fs.rmSync(tmpDataDir, { recursive: true, force: true }); } catch (_) { /* noop */ }
console.log("figurine-comfy-args tests PASS");
