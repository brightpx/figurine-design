// tests/face-refine.test.js — face photo preprocessing never breaks a job
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const ROOT = path.join(__dirname, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "figurine-face-"));
const body = path.join(tmp, "body.jpg");
const face = path.join(tmp, "face.jpg");
const out = path.join(tmp, "refined.jpg");
const py = process.env.PYTHON || "python";

// tiny gray image (no detectable face) — fallback must still produce output
const makeImage = (p) => {
  const buf = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
    "base64"
  );
  fs.writeFileSync(p, buf);
};

function main() {
  makeImage(body);
  makeImage(face);
  const script = path.join(ROOT, "worker", "face_refine.py");
  let r = spawnSync(py, [script, "--body", body, "--face", face, "--out", out], {
    encoding: "utf8", cwd: ROOT,
  });
  assert.equal(r.status, 0, `face_refine failed: ${r.stderr}`);
  assert.ok(fs.existsSync(out), "refined image must exist even without a detected face");

  const outNoFace = path.join(tmp, "noface.jpg");
  r = spawnSync(py, [script, "--body", body, "--out", outNoFace], {
    encoding: "utf8", cwd: ROOT,
  });
  assert.equal(r.status, 0, `face_refine without face failed: ${r.stderr}`);
  assert.ok(fs.existsSync(outNoFace), "body copy must exist when no face photo given");
  console.log("figurine-face-refine tests PASS");
}

main();
