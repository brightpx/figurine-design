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

  // Case 5: --engine stub is logged (passthrough for Task 3), mock still used.
  const engOut = path.join(ROOT, "data", "_test-engine.stl");
  if (fs.existsSync(engOut)) fs.rmSync(engOut, { force: true });
  r = runWorker(["--mock", "--engine", "tripo", "--height", "10", "--out", engOut]);
  assert.equal(r.status, 0, `engine-stub build failed: ${r.stderr}`);
  assert.ok(fs.existsSync(engOut), "expected engine-stub STL to exist");
  assert.ok(
    (r.stdout || "").includes("engine stub: tripo"),
    `expected engine stub log, got: ${r.stdout}`,
  );

  // Case 6: default height is 10cm when --height is omitted.
  const defOut = path.join(ROOT, "data", "_test-default.stl");
  if (fs.existsSync(defOut)) fs.rmSync(defOut, { force: true });
  r = runWorker(["--mock", "--out", defOut]);
  assert.equal(r.status, 0, `default-height build failed: ${r.stderr}`);
  const di = meshInfo(defOut);
  assert.ok(Math.abs(di.z - 100) < 1.0, `expected ~100mm default height, got ${di.z}`);

  // Case 7: out-of-range height is rejected with exit 2 and no STL.
  const badOut = path.join(ROOT, "data", "_test-bad.stl");
  if (fs.existsSync(badOut)) fs.rmSync(badOut, { force: true });
  r = runWorker(["--mock", "--height", "99", "--out", badOut]);
  assert.equal(r.status, 2, `expected exit 2 for height 99, got ${r.status}`);
  assert.ok(
    (r.stderr || "").includes("height must be between"),
    `expected height error, got: ${r.stderr}`,
  );
  assert.ok(!fs.existsSync(badOut), "expected no STL on height reject");

  // Case 8: missing --input dir warns but mock build still succeeds.
  const inOut = path.join(ROOT, "data", "_test-input.stl");
  if (fs.existsSync(inOut)) fs.rmSync(inOut, { force: true });
  r = runWorker(["--mock", "--input", path.join(ROOT, "data", "no-such-job"), "--height", "10", "--out", inOut]);
  assert.equal(r.status, 0, `missing-input build failed: ${r.stderr}`);
  assert.ok(fs.existsSync(inOut), "expected STL despite missing input dir");
  assert.ok(
    (r.stderr || "").includes("input dir not found"),
    `expected input warning, got: ${r.stderr}`,
  );

  // Case 9: without --mock (no engine implemented) fail loudly, no silent mock.
  const nomockOut = path.join(ROOT, "data", "_test-nomock.stl");
  if (fs.existsSync(nomockOut)) fs.rmSync(nomockOut, { force: true });
  r = runWorker(["--height", "10", "--out", nomockOut]);
  assert.equal(r.status, 2, `expected exit 2 without --mock, got ${r.status}`);
  assert.ok(
    (r.stderr || "").includes("no engine implemented"),
    `expected no-engine error, got: ${r.stderr}`,
  );
  assert.ok(!fs.existsSync(nomockOut), "expected no STL without --mock");

  // Case 10: library guard — make_print_ready rejects out-of-range height.
  const guardLines = [
    "import trimesh",
    "from clean_mesh import make_print_ready",
    "box = trimesh.creation.box(extents=[10, 10, 10])",
    "ok = True",
    "msgs = []",
    "try:",
    "    make_print_ready(box, 0.5)",
    "    msgs.append('no-raise-0.5')",
    "    ok = False",
    "except ValueError:",
    "    pass",
    "try:",
    "    make_print_ready(box, 99)",
    "    msgs.append('no-raise-99')",
    "    ok = False",
    "except ValueError:",
    "    pass",
    "m = make_print_ready(box, 10)",
    "ok = ok and m.is_watertight",
    "print('GUARDED' if ok else 'NO_GUARD ' + ' '.join(msgs))",
  ];
  const g = spawnSync(py, ["-c", guardLines.join("\n")], { encoding: "utf8", cwd: path.join(ROOT, "worker") });
  assert.equal(g.status, 0, `guard probe failed: ${g.stderr}`);
  assert.ok(g.stdout.includes("GUARDED"), `expected height guard, got: ${g.stdout} ${g.stderr}`);

  fs.rmSync(OUT, { force: true });
  fs.rmSync(multiOut, { force: true });
  fs.rmSync(engOut, { force: true });
  fs.rmSync(defOut, { force: true });
  fs.rmSync(badOut, { force: true });
  fs.rmSync(inOut, { force: true });
  fs.rmSync(nomockOut, { force: true });
  console.log("figurine-mesh tests PASS");
}

try {
  main();
} catch (err) {
  console.error("figurine-mesh tests FAIL", err);
  process.exit(1);
}
