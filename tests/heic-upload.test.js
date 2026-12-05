"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const ROOT = path.join(__dirname, "..");
const PY = process.env.PLAYGROUND_PYTHON ||
  "C:\\Users\\Public\\AI Playground\\resources\\ComfyUI\\.venv\\Scripts\\python.exe";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fig-heic-"));
const heic = path.join(tmp, "photo.heic");
const make = spawnSync(PY, ["-c", [
  "import sys",
  "import pillow_heif",
  "pillow_heif.register_heif_opener()",
  "from PIL import Image",
  "im = Image.new('RGB', (32, 32), (200, 40, 60))",
  "im.save(sys.argv[1], format='HEIF', quality=70)",
].join("; "), heic], { encoding: "utf8" });
assert.equal(make.status, 0, `fixture HEIC creation failed: ${make.stderr}`);
assert.ok(fs.existsSync(heic));

const server = require("../server");
assert.equal(typeof server.normalizeImage, "function", "server must expose HEIC normalization");

const converted = server.normalizeImage({ path: heic, originalname: "photo.HEIC" });
assert.match(converted, /\.png$/i, "HEIC uploads must be converted to PNG before ComfyUI");
assert.ok(fs.existsSync(converted));
const probe = spawnSync(PY, ["-c", [
  "import sys",
  "from PIL import Image",
  "im = Image.open(sys.argv[1])",
  "print(im.format, im.size)",
].join("; "), converted], { encoding: "utf8" });
assert.equal(probe.status, 0, `converted PNG must be readable: ${probe.stderr}`);
assert.match(probe.stdout, /PNG \(32, 32\)/);

const passthrough = path.join(tmp, "already.png");
fs.copyFileSync(heic, passthrough);
assert.equal(server.normalizeImage({ path: passthrough, originalname: "already.png" }), passthrough,
  "non-HEIC uploads must pass through untouched");

fs.rmSync(tmp, { recursive: true, force: true });
console.log("figurine-heic-upload tests PASS");
