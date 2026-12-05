"use strict";

// Serial worker runner: takes one queued job, spawns the right Python
// engine, and updates status. No concurrency — one job at a time.

const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const jobLog = require("./job-log");

const ROOT = __dirname;
const PLAYGROUND_PYTHON =
  process.env.PLAYGROUND_PYTHON ||
  "C:\\Users\\Public\\AI Playground\\resources\\ComfyUI\\.venv\\Scripts\\python.exe";
const HY3D_MODEL =
  process.env.HY3D_MODEL || path.join(ROOT, "data", "models", "Hunyuan3D-2");
const HY3D21_MODEL =
  process.env.HY3D21_MODEL ||
  path.join(require("./model-catalog").PLAYGROUND_MODELS, "hunyuan3d", "tencent---Hunyuan3D-2.1");
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, "data");

function python() {
  return process.env.PYTHON || "python";
}

function photoFor(job) {
  // Full-body photo is mandatory; face photo is only a refinement hint.
  return job.fullBodyPath;
}

function commandFor(job) {
  if (!job) throw new Error("job required");
  const out = require("./jobs").jobStlPath(job.id);
  const input = require("./jobs").jobDir(job.id);
  const photo = photoFor(job);
  const h = String(job.heightCm || 10);
  const engine = job.engine || "mock";

  if (engine === "mock") {
    return {
      cmd: python(),
      args: [path.join(ROOT, "worker", "make_figurine.py"), "--mock", "--height", h,
             "--input", input, "--out", out],
      out,
    };
  }
  if (engine === "cpu-free") {
    return {
      cmd: python(),
      args: [path.join(ROOT, "worker", "make_figurine.py"), "--engine", "cpu-free",
             "--photo", photo, "--height", h, "--input", input, "--out", out],
      out,
    };
  }
  if (engine === "hunyuan-xpu") {
    return {
      cmd: PLAYGROUND_PYTHON,
      args: [path.join(ROOT, "worker", "hunyuan_spike.py"),
             "--input", photo, "--height", h,
             "--steps", String(job.steps || 20),
             "--octree", String(job.octree || 256),
             "--cfg", String(job.cfg || 8),
             "--chunks", String(job.numChunks || 8000),
             "--voxel", job.voxelAlgo || "surface net",
             "--xpu", "--model-path", HY3D_MODEL, "--out", out],
      out,
      timeoutMs: 45 * 60 * 1000,
    };
  }
  if (engine === "hunyuan21-xpu") {
    return {
      cmd: PLAYGROUND_PYTHON,
      args: [path.join(ROOT, "worker", "hunyuan_spike.py"),
             "--input", photo, "--height", h,
             "--steps", String(job.steps || 20),
             "--octree", String(job.octree || 256),
             "--cfg", String(job.cfg || 8),
             "--chunks", String(job.numChunks || 8000),
             "--voxel", job.voxelAlgo || "surface net",
             "--xpu", "--model-path", HY3D21_MODEL,
             "--subfolder", "hunyuan3d-dit-v2-1", "--no-safetensors", "--out", out],
      out,
      timeoutMs: 45 * 60 * 1000,
    };
  }
  if (engine === "online") {
    if (job.consentOnline !== true) throw new Error("consent required for online engine");
    return {
      cmd: python(),
      args: [path.join(ROOT, "worker", "tripo_online.py"),
             "--input", photo, "--height", h, "--out", out, "--consent-online"],
      out,
    };
  }
  throw new Error(`unknown engine: ${engine}`);
}

function waitChild(child) {
  if (child && typeof child.on === "function") {
    return new Promise((resolve) => {
      let out = "", err = "";
      if (child.stdout) child.stdout.on("data", (d) => { out += String(d); });
      if (child.stderr) child.stderr.on("data", (d) => { err += String(d); });
      child.on("error", (e) => resolve({ status: 1, stdout: out, stderr: String(e) }));
      child.on("close", (code) => resolve({ status: code, stdout: out, stderr: err }));
    });
  }
  return Promise.resolve(child);
}

async function runJob(job, { jobs, spawn: spawnChild = spawn } = {}) {
  if (!job) throw new Error("job required");
  if (!jobs || typeof jobs.setStatus !== "function") throw new Error("jobs required");

  jobs.setStatus(job.id, "running", "runner started");
  try {
    let { cmd, args, out, timeoutMs } = commandFor(job);
    const photo = photoFor(job);
    if (
      job.engine !== "mock" &&
      job.facePath &&
      photo &&
      fs.existsSync(photo) &&
      fs.existsSync(job.facePath)
    ) {
      const refined = path.join(DATA_DIR, job.id, "refined.jpg");
      fs.mkdirSync(path.dirname(refined), { recursive: true });
      const fr = await waitChild(spawnChild(python(), [
        path.join(ROOT, "worker", "face_refine.py"),
        "--body", photo, "--face", job.facePath, "--out", refined,
      ], { encoding: "utf8", timeout: 60 * 1000, windowsHide: true, cwd: ROOT }));
      if (fr.status === 0 && fs.existsSync(refined)) {
        args = args.map((a) => (a === photo ? refined : a));
        jobs.setStatus(job.id, "running", "face refined from front photo");
      } else {
        jobs.setStatus(job.id, "running", "face refine skipped, using original photo");
      }
    }
    const child = spawnChild(cmd, args, {
      encoding: "utf8",
      timeout: timeoutMs || 20 * 60 * 1000,
      windowsHide: true,
      cwd: ROOT,
    });
    // Real spawn returns a ChildProcess; injected fakes may return a plain result.
    const result = await waitChild(child);
    const text = `${result.stdout || ""}\n${result.stderr || ""}`.trim();
    if (result.status === 0 && fs.existsSync(out)) {
      jobs.setStatus(job.id, "done", text.slice(-800) || "runner finished");
      jobLog.logJob(job.id, text.slice(-1500) || "runner finished");
      jobLog.endJobLog(job.id, true);
    } else {
      jobs.setStatus(job.id, "failed", (text || `exit ${result.status}`).slice(-800));
      jobLog.logJob(job.id, (text || `exit ${result.status}`).slice(-1500));
      jobLog.endJobLog(job.id, false);
    }
  } catch (err) {
    jobs.setStatus(job.id, "failed", String(err && err.message ? err.message : err));
    jobLog.logJob(job.id, String(err && err.message ? err.message : err));
    jobLog.endJobLog(job.id, false);
  }
  return jobs.getJob(job.id);
}

async function runNextJob({ jobs, spawn: spawnChild = spawn } = {}) {
  if (!jobs || typeof jobs.nextQueued !== "function") throw new Error("jobs required");
  const job = jobs.nextQueued();
  if (!job) return null;
  return runJob(job, { jobs, spawn: spawnChild });
}

// Legacy entry point: all generation kinds now go through server.startQueue,
// so keep the name working but hand off to the single dispatcher.
function startRunner({ jobs, intervalMs = 1000 } = {}) {
  return require("./server").startQueue({ jobs, intervalMs });
}

module.exports = { commandFor, runJob, runNextJob, startRunner };
