const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const ROOT = path.join(__dirname, "..");
const WORKER = path.join(ROOT, "worker", "make_figurine.py");
const OUT = path.join(ROOT, "data", "_test.stl");

// Windows-safe python probe: try `python`, fallback `py`.
function python() {
  let r = spawnSync("python", ["--version"], { encoding: "utf8" });
  if (r.status === 0) return "python";
  r = spawnSync("py", ["--version"], { encoding: "utf8" });
  if (r.status === 0) return "py";
  throw new Error("no python found (tried `python`, `py`)");
}

function runWorker(args) {
  return spawnSync(python(), [WORKER, ...args], { encoding: "utf8" });
}

function meshInfo(stlPath) {
  const probe =
    "import trimesh, json; " +
    `m = trimesh.load(${JSON.stringify(stlPath)}, force='mesh'); ` +
    "print(json.dumps({'watertight': bool(m.is_watertight), " +
    "'z': float(m.bounds[1][2] - m.bounds[0][2]), " +
    "'volume': float(m.volume) if m.is_volume else 0.0}))";
  const r = spawnSync(python(), ["-c", probe], { encoding: "utf8" });
  assert.equal(r.status, 0, `mesh probe failed: ${r.stderr}`);
  return JSON.parse(r.stdout);
}

function main() {
  const py = python();

  // Case 1: mock build produces an STL file.
  if (fs.existsSync(OUT)) fs.rmSync(OUT, { force: true });
  let r = runWorker(["--mock", "--height", "10", "--out", OUT]);
  assert.equal(r.status, 0, `mock build failed: ${r.stderr}`);
  assert.ok(fs.existsSync(OUT), "expected STL file to exist");
  assert.ok(fs.statSync(OUT).size > 0, "expected non-empty STL");

  // Case 2: output is watertight (print-ready) and scaled to height 10cm = 100mm.
  const info = meshInfo(OUT);
  assert.equal(info.watertight, true, "expected watertight STL");
  assert.ok(Math.abs(info.z - 100) < 1.0, `expected ~100mm height, got ${info.z}`);
  assert.ok(info.volume > 0, "expected positive volume");

  // Case 3: base present with min 3mm thickness. The base's flat bottom
  // cap (down-facing faces in the bottom 3mm slab) must have real area.
  const baseProbe =
    "import trimesh; " +
    `m = trimesh.load(${JSON.stringify(OUT)}, force='mesh'); ` +
    "zmin = float(m.bounds[0][2]); " +
    "below = m.triangles[:, :, 2].max(axis=1) < (zmin + 3.0); " +
    "down = m.face_normals[:, 2] < -0.9; " +
    "area = float(m.area_faces[below & down].sum()); " +
    "print('HAS_BASE' if area > 500 else 'NO_BASE %.1f' % area)";
  const b = spawnSync(py, ["-c", baseProbe], { encoding: "utf8" });
  assert.equal(b.status, 0, `base probe failed: ${b.stderr}`);
  assert.ok(b.stdout.includes("HAS_BASE"), `expected >=3mm base slab, got: ${b.stdout}`);

  // Case 4: multi-person input warns and still builds single prominent subject.
  const multiOut = path.join(ROOT, "data", "_test-multi.stl");
  if (fs.existsSync(multiOut)) fs.rmSync(multiOut, { force: true });
  r = runWorker(["--mock", "--multi-test", "--height", "10", "--out", multiOut]);
  assert.equal(r.status, 0, `multi-person build failed: ${r.stderr}`);
  assert.ok(fs.existsSync(multiOut), "expected multi-person STL to exist");
  const logged = `${r.stdout || ""}\n${r.stderr || ""}`;
  assert.ok(
    logged.includes("multiple_people: using prominent subject"),
    `expected prominent-subject warning, got: ${logged}`,
  );
  const mi = meshInfo(multiOut);
  assert.equal(mi.watertight, true, "expected watertight multi-person STL");

  fs.rmSync(OUT, { force: true });
  fs.rmSync(multiOut, { force: true });
  console.log("figurine-mesh tests PASS");
}

try {
  main();
} catch (err) {
  console.error("figurine-mesh tests FAIL", err);
  process.exit(1);
}
