// tests/fast-download-lock.test.js — one downloader per output, even across sessions
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const ROOT = path.join(__dirname, "..");
const py = process.env.MODEL_PYTHON || process.env.PYTHON || "python";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fig-fast-lock-"));
const out = path.join(tmp, "model.safetensors");
const head = `import sys\nsys.path.insert(0, ${JSON.stringify(path.join(ROOT, "worker"))})\nimport fast_download as f\nOUT = ${JSON.stringify(out)}\n`;

// 1. Only one caller may hold the per-output lock; releasing it allows a retry.
{
  const code = head + `
a = f.acquire_lock(OUT)
assert a is not None, "first caller must acquire the lock"
b = f.acquire_lock(OUT)
assert b is None, "second caller must be rejected"
a.close()
c = f.acquire_lock(OUT)
assert c is not None, "closing the lock must allow a new caller"
c.close()
`;
  const r = spawnSync(py, ["-c", code], { cwd: ROOT, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
}

// 2. A duplicate downloader exits 3 without starting work or touching parts.
{
  const code = head + `
held = f.acquire_lock(OUT)
assert held is not None
sys.argv = ["fast_download.py", "--repo-id", "x/y", "--filename", "f", "--out", OUT]
assert f.main() == 3, "duplicate downloader must report exit code 3"
held.close()
`;
  const r = spawnSync(py, ["-c", code], { cwd: ROOT, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /another downloader/i);
  assert.ok(!fs.existsSync(`${out}.part0`), "duplicate must not create parts");
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log("figurine-fast-download-lock tests PASS");
