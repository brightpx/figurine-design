// tests/fast-download-resume.test.js — a failed assembly must keep downloaded chunks
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const ROOT = path.join(__dirname, "..");
const py = process.env.MODEL_PYTHON || process.env.PYTHON || "python";

// 1. Full CLI reproduction: part0 disappears during assembly (as happened when
//    a second downloader cleaned shared parts). Every other chunk must survive.
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fig-fast-cli-"));
  const out = path.join(tmp, "model.safetensors");
  const code = `
import builtins, os, sys
sys.path.insert(0, ${JSON.stringify(path.join(ROOT, "worker"))})
import fast_download as f

OUT = ${JSON.stringify(out)}
DATA = b"abcdefghij"

class Head:
    headers = {"content-length": "10", "accept-ranges": "bytes"}
    url = "http://local/file"
    def raise_for_status(self): pass

class Resp:
    def __init__(self, headers):
        rng = (headers or {}).get("Range", "")
        a, b = map(int, rng.replace("bytes=", "").split("-"))
        self.data = DATA[a:b + 1]
    def raise_for_status(self): pass
    def iter_content(self, chunk_size):
        yield self.data
    def __enter__(self): return self
    def __exit__(self, *args): return False

f.requests.head = lambda *a, **k: Head()
f.requests.get = lambda url, headers=None, **k: Resp(headers)
f.expected_sha256 = lambda *a, **k: None

real_open = builtins.open
def fake_open(file, mode="r", *a, **k):
    if str(file).endswith(".part0") and "rb" in mode:
        raise FileNotFoundError(2, "No such file", str(file))
    return real_open(file, mode, *a, **k)
builtins.open = fake_open

sys.argv = ["fast_download.py", "--repo-id", "x/y", "--filename", "f", "--out", OUT, "--parts", "2"]
try:
    f.main()
except FileNotFoundError:
    pass
builtins.open = real_open
`;
  const r = spawnSync(py, ["-c", code], { cwd: ROOT, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(fs.existsSync(`${out}.part1`), "failed assembly must not delete surviving part files");
  assert.equal(fs.readFileSync(`${out}.part1`, "utf8"), "fghij");
  fs.rmSync(tmp, { recursive: true, force: true });
}

// 2. assemble() must leave part files untouched when a part is missing.
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fig-fast-assemble-"));
  const out = path.join(tmp, "model.safetensors");
  fs.writeFileSync(`${out}.part1`, "world");
  const code = `
import sys
sys.path.insert(0, ${JSON.stringify(path.join(ROOT, "worker"))})
import fast_download as f
try:
    f.assemble(${JSON.stringify(out)}, [(0, 4), (5, 9)], 10, None)
except FileNotFoundError:
    pass
`;
  const r = spawnSync(py, ["-c", code], { cwd: ROOT, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(fs.existsSync(`${out}.part1`), "assemble() must keep parts on failure");
  assert.equal(fs.readFileSync(`${out}.part1`, "utf8"), "world");
  fs.rmSync(tmp, { recursive: true, force: true });
}

// 3. A checksum failure means the parts really are corrupt: discard them so
//    the next retry can start clean instead of looping on bad bytes forever.
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fig-fast-corrupt-"));
  const out = path.join(tmp, "model.safetensors");
  const code = `
import os, sys
sys.path.insert(0, ${JSON.stringify(path.join(ROOT, "worker"))})
import fast_download as f

OUT = ${JSON.stringify(out)}
DATA = b"abcdefghij"

class Head:
    headers = {"content-length": "10", "accept-ranges": "bytes"}
    url = "http://local/file"
    def raise_for_status(self): pass

class Resp:
    def __init__(self, headers):
        a, b = map(int, (headers or {}).get("Range", "").replace("bytes=", "").split("-"))
        self.data = DATA[a:b + 1]
    def raise_for_status(self): pass
    def iter_content(self, chunk_size):
        yield self.data
    def __enter__(self): return self
    def __exit__(self, *args): return False

f.requests.head = lambda *a, **k: Head()
f.requests.get = lambda url, headers=None, **k: Resp(headers)
f.expected_sha256 = lambda *a, **k: "0" * 64

sys.argv = ["fast_download.py", "--repo-id", "x/y", "--filename", "f", "--out", OUT, "--parts", "2"]
try:
    f.main()
except RuntimeError:
    pass
assert not os.path.exists(OUT + ".part0"), "corrupt parts must be discarded so retry can recover"
assert not os.path.exists(OUT + ".part1"), "corrupt parts must be discarded so retry can recover"
`;
  const r = spawnSync(py, ["-c", code], { cwd: ROOT, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log("figurine-fast-download-resume tests PASS");
