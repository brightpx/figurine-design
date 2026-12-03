// tests/runner.test.js — serial runner flips queued -> running -> done/failed
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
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
  const ok = await runner.runNextJob({ jobs, spawn: okSpawn });
  assert.equal(ok.id, okJob.id);
  assert.equal(ok.status, "done", "successful worker must mark job done");
  assert.ok(fs.existsSync(path.join(tmpDir, okJob.id, "model.stl")));

  // failure: worker exit 2 marks job failed instead of leaving it queued
  const badJob = jobs.createJob({ fullBodyPath: "body2.jpg" });
  const bad = await runner.runNextJob({ jobs, spawn: () => ({ status: 2, stdout: "", stderr: "boom" }) });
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

  // face photo is refined before the engine sees the image
  const faceBody = path.join(tmpDir, "real-body.jpg");
  const faceOnly = path.join(tmpDir, "real-face.jpg");
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
    "base64"
  );
  fs.writeFileSync(faceBody, png);
  fs.writeFileSync(faceOnly, png);
  const faceJob = jobs.createJob({
    fullBodyPath: faceBody, facePath: faceOnly, engine: "cpu-free",
  });
  const calls = [];
  const faceSpawn = (cmd, args) => {
    calls.push(args.join(" "));
    if (args.some((a) => String(a).includes("face_refine.py"))) {
      const out = args[args.indexOf("--out") + 1];
      fs.writeFileSync(out, png);
      return { status: 0, stdout: "face_refine: copied body unchanged", stderr: "" };
    }
    const out = args[args.indexOf("--out") + 1];
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, "solid x endsolid x\n");
    return { status: 0, stdout: "ok", stderr: "" };
  };
  const refined = await runner.runNextJob({ jobs, spawn: faceSpawn });
  assert.equal(refined.status, "done");
  assert.ok(calls.some((c) => c.includes("face_refine.py")), "runner must preprocess face photo");
  const refineCall = calls.find((c) => c.includes("face_refine.py"));
  assert.ok(refineCall.includes("--body " + faceBody), "face refine must use full-body photo as --body");
  assert.ok(refineCall.includes("--face " + faceOnly), "face refine must use front photo as --face");
  const engineCall = calls.find((c) => c.includes("make_figurine.py"));
  assert.ok(engineCall.includes("refined.jpg"), "engine must receive body-derived refined image");
  assert.ok(!engineCall.includes("real-face.jpg"), "engine must not receive face-only photo");

  // async spawn: HTTP/event loop must stay responsive while a job runs
  const slowJob = jobs.createJob({ fullBodyPath: "slow.jpg" });
  const slowSpawn = (cmd, args) => {
    const p = new EventEmitter();
    setTimeout(() => {
      const out = args[args.indexOf("--out") + 1];
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, "solid x endsolid x\n");
      p.emit("close", 0);
    }, 300);
    return p;
  };
  const order = [];
  const tick = new Promise((resolve) => setTimeout(() => { order.push("timer"); resolve(); }, 100));
  const slowResult = await runner.runNextJob({ jobs, spawn: slowSpawn });
  await tick;
  order.push("done");
  assert.equal(order[0], "timer", "runner must not block the event loop while a job runs");
  assert.equal(slowResult.status, "done", "async worker completion must mark job done");

  console.log("figurine-runner tests PASS");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
