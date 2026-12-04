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

const fs = require("node:fs");
const os = require("node:os");
const crypto = require("node:crypto");
const tmp = path.join(os.tmpdir(), "fig-fast-dl-" + process.pid);
fs.mkdirSync(tmp, { recursive: true });
const file = path.join(tmp, "x.safetensors");
fs.writeFileSync(file, "hello figurine");
const sha = crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const py2 = spawnSync(py, ["-c",
  "import sys,json; sys.path.insert(0, r'worker'); import fast_download as f; " +
  `p=r'${file}'; s=f.sha256_file(p); ok=f.verify_file(p, ${fs.statSync(file).size}, '${sha}'); ` +
  "print(json.dumps([s, ok]))"],
  { cwd: ROOT, encoding: "utf8" });
assert.equal(py2.status, 0, py2.stderr);
assert.deepEqual(JSON.parse(py2.stdout.trim()), [sha, true]);
const py3 = spawnSync(py, ["-c",
  "import sys; sys.path.insert(0, r'worker'); import fast_download as f; " +
  `f.verify_file(r'${file}', ${fs.statSync(file).size}, '0'.repeat(64))`],
  { cwd: ROOT, encoding: "utf8" });
assert.notEqual(py3.status, 0, "bad checksum must be rejected");
fs.rmSync(tmp, { recursive: true, force: true });
console.log("figurine-fast-download tests PASS");
