// tests/model-download-resume.test.js — download progress persists and resumes after restart
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

process.env.DATA_DIR = path.join(os.tmpdir(), "fig-dl-resume-" + process.pid);
const ROOT = path.join(__dirname, "..");

function main() {
  fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true });
  let downloads = require("../model-downloads");
  downloads.start("model-x", { name: "x", repoId: "o/r", filename: "f", localPath: "x" });
  downloads.progress("model-x", 42, "7.39MB/s");
  assert.equal(downloads.get("model-x").percent, 42);
  assert.equal(downloads.get("model-x").speed, "7.39MB/s");

  delete require.cache[require.resolve("../model-downloads")];
  downloads = require("../model-downloads");
  const restored = downloads.get("model-x");
  assert.ok(restored, "download state must survive a module reload");
  assert.equal(restored.percent, 42);
  assert.ok(downloads.pending().some((d) => d.id === "model-x"), "pending downloads must be resumable");
  console.log("figurine-model-download-resume tests PASS");
}

main();
