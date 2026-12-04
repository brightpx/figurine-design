// tests/cache-import.test.js — models finished in HF cache become ready on refresh
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fig-cache-import-"));
process.env.PLAYGROUND_MODELS = path.join(tmp, "models");
process.env.HF_HUB_CACHE = path.join(tmp, "hub");

const ROOT = path.join(__dirname, "..");
const entry = {
  id: "test", name: "owner/repo/sub/model.safetensors", type: "checkpoints",
  backend: "comfyui", repoId: "owner/repo", filename: "sub/model.safetensors",
};

function main() {
  const blobDir = path.join(process.env.HF_HUB_CACHE, "models--owner--repo", "blobs");
  const snapDir = path.join(process.env.HF_HUB_CACHE, "models--owner--repo", "snapshots", "abc123");
  fs.mkdirSync(blobDir, { recursive: true });
  fs.mkdirSync(path.join(snapDir, "sub"), { recursive: true });
  const blob = path.join(blobDir, "deadbeef");
  fs.writeFileSync(blob, "model-bytes");
  fs.writeFileSync(path.join(snapDir, "sub", "model.safetensors"), "model-bytes");

  const catalog = require("../model-catalog");
  const target = catalog.installedPath(entry);
  assert.equal(fs.existsSync(target), false, "target should start empty");
  catalog.importFromCache(entry);
  assert.equal(fs.existsSync(target), true, "cache file must be linked into the model tree");
  assert.equal(fs.readFileSync(target, "utf8"), "model-bytes");
  console.log("figurine-cache-import tests PASS");
}

main();
