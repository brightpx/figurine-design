// tests/fast-download.test.js — parallel downloader splits into resumable chunks
const assert = require("node:assert/strict");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const ROOT = path.join(__dirname, "..");
const py = process.env.MODEL_PYTHON || process.env.PYTHON || "python";
const r = spawnSync(py, ["-c",
  "import sys,json; sys.path.insert(0, r'worker'); import fast_download; print(json.dumps(fast_download.split_ranges(100,3)))"],
  { cwd: ROOT, encoding: "utf8" });
assert.equal(r.status, 0, r.stderr);
assert.deepEqual(JSON.parse(r.stdout.trim()), [[0, 33], [34, 67], [68, 99]]);
console.log("figurine-fast-download tests PASS");
