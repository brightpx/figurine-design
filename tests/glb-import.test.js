// tests/glb-import.test.js — Playground GLB import endpoint produces a printable job
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

process.env.DATA_DIR = path.join(os.tmpdir(), "figurine-glb-test-" + process.pid);

const ROOT = path.join(__dirname, "..");
const tmp = process.env.DATA_DIR;

async function main() {
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true });
  const glb = path.join(tmp, "demo.glb");
  const py = process.env.PYTHON || "python";
  const gen = spawnSync(py, ["-c",
    "import trimesh; m=trimesh.creation.icosphere(subdivisions=4); m.faces=m.faces[5:]; m.export(r'" + glb + "')"],
    { cwd: ROOT, encoding: "utf8" });
  assert.equal(gen.status, 0, `failed to make test GLB: ${gen.stderr}`);

  const server = require("../server");
  const listener = server.start(0);
  await new Promise((resolve) => listener.once("listening", resolve));
  const base = `http://127.0.0.1:${listener.address().port}`;

  const form = new FormData();
  form.append("glb", new Blob([fs.readFileSync(glb)], { type: "model/gltf-binary" }), "demo.glb");
  form.append("heightCm", "10");
  const res = await fetch(base + "/api/import-glb", { method: "POST", body: form });
  const body = await res.json();
  assert.equal(res.status, 201, `expected 201, got ${res.status}: ${JSON.stringify(body)}`);
  assert.ok(body.id, "response must include job id");
  const stl = path.join(tmp, body.id, "model.stl");
  assert.ok(fs.existsSync(stl), "import must produce model.stl");
  const check = spawnSync(py, ["-c",
    "import trimesh; m=trimesh.load(r'" + stl + "'); print(m.is_watertight)"],
    { cwd: ROOT, encoding: "utf8" });
  assert.equal(check.stdout.trim(), "True", "imported STL must be watertight");
  const faces = spawnSync(py, ["-c",
    "import trimesh; print(len(trimesh.load(r'" + stl + "').faces))"],
    { cwd: ROOT, encoding: "utf8" });
  assert.ok(Number(faces.stdout.trim()) > 1000,
    "voxel pitch must preserve detail, not collapse the model");

  const bad = await fetch(base + "/api/import-glb", { method: "POST", body: new FormData() });
  assert.equal(bad.status, 400, "missing GLB must be rejected");

  await new Promise((resolve) => listener.close(resolve));
  listener.stopRunner();
  console.log("figurine-glb-import tests PASS");
}

main().catch((err) => { console.error(err); process.exit(1); });
