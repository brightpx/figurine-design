// tests/runner.test.js — serial runner flips queued -> running -> done/failed
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

process.env.DATA_DIR = path.join(os.tmpdir(), "figurine-runner-test-" + process.pid);

const ROOT = path.join(__dirname, "..");
const tmpDir = process.env.DATA_DIR;

async function main() {
  fs.rmSync(tmpDir, { recursive: true, force: true });
  fs.mkdirSync(tmpDir, { recursive: true });

  const runner = require("../runner");
  const jobs = require("../jobs");

  // success: fake worker writes STL to --out path
  const okJob = jobs.createJob({ fullBodyPath: "body.jpg" });
  const okSpawn = (cmd, args) => {
    const out = args[args.indexOf("--out") + 1];
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, "solid x endsolid x\n");
    return { status: 0, stdout: "ok", stderr: "" };
  };
  const ok = runner.runNextJob({ jobs, spawn: okSpawn });
  assert.equal(ok.id, okJob.id);
  assert.equal(ok.status, "done", "successful worker must mark job done");
  assert.ok(fs.existsSync(path.join(tmpDir, okJob.id, "model.stl")));

  // failure: worker exit 2 marks job failed instead of leaving it queued
  const badJob = jobs.createJob({ fullBodyPath: "body2.jpg" });
  const bad = runner.runNextJob({ jobs, spawn: () => ({ status: 2, stdout: "", stderr: "boom" }) });
  assert.equal(bad.id, badJob.id);
  assert.equal(bad.status, "failed", "failed worker must mark job failed");

  // Hunyuan XPU command uses Playground venv and passes all tuning flags.
  const hy = runner.commandFor({
    id: "hy", engine: "hunyuan-xpu", heightCm: 10,
    steps: 50, octree: 512, cfg: 8, numChunks: 20000,
    voxelAlgo: "surface net", fullBodyPath: "x.jpg",
  });
  assert.match(hy.cmd, /ComfyUI.*python\.exe/i, "hunyuan-xpu must use Playground torch+xpu venv");
  assert.ok(hy.args.includes("--xpu"));
  assert.ok(hy.args.includes("512"));
  assert.ok(hy.args.includes("50"));

  console.log("figurine-runner tests PASS");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
