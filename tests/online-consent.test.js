// tests/online-consent.test.js — online worker must refuse without consent
const assert = require("node:assert/strict");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const ROOT = path.join(__dirname, "..");
const script = path.join(ROOT, "worker", "tripo_online.py");
const py = process.env.PYTHON || "python";

const r = spawnSync(
  py,
  [script, "--input", "nonexistent.jpg", "--height", "10", "--out", "data/_noconsent.stl"],
  { encoding: "utf8", cwd: ROOT }
);
assert.equal(r.status, 2, `expected exit 2 without consent, got ${r.status}`);
assert.match(`${r.stderr || ""}`, /consent/i, "online CLI must reject before uploading");
console.log("figurine-online-consent tests PASS");
