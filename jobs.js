"use strict";

// คิวงานแบบ serial ทีละงาน: เก็บใน memory + persist เป็น JSON ใต้ data/<jobId>/job.json
// ใช้ path.join เสมอ (รันบน Windows ได้)

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const { normalizeEngine, ENGINES } = require("./worker/engines");

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const RUN_TIMEOUT_MS = Number(process.env.JOB_TIMEOUT_MS || 20 * 60 * 1000);

const STATUSES = ["queued", "running", "done", "failed"];
const MIN_HEIGHT_CM = 5;
const MAX_HEIGHT_CM = 30;

// Allowlist กัน path traversal: job id ต้องเป็น UUID (hex + ขีด) เท่านั้น
// ใช้ก่อนแตะ fs ทุกครั้ง (jobPath / getJob / removeJob / setStatus / setFiles)
const ID_RE = /^[0-9a-f-]{8,36}$/i;

function jobDir(id) {
  return path.join(dataDir(), id);
}

function jobStlPath(id) {
  return path.join(jobDir(id), "model.stl");
}

function isValidId(id) {
  return typeof id === "string" && ID_RE.test(id);
}

function assertValidId(id) {
  if (!isValidId(id)) {
    throw new Error(`invalid id: ${id}`);
  }
}

const cache = new Map();

function dataDir() {
  return process.env.DATA_DIR || DATA_DIR;
}

function jobPath(id) {
  assertValidId(id);
  return path.join(dataDir(), id, "job.json");
}

function ensureDataDir() {
  fs.mkdirSync(dataDir(), { recursive: true });
}

function persist(job) {
  const dir = path.join(dataDir(), job.id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(jobPath(job.id), JSON.stringify(job, null, 2) + "\n", "utf8");
}

function loadFromDisk(id) {
  if (!isValidId(id)) return undefined;
  const file = jobPath(id);
  if (!fs.existsSync(file)) return undefined;
  try {
    const job = JSON.parse(fs.readFileSync(file, "utf8"));
    cache.set(id, job);
    return job;
  } catch (err) {
    // ไฟล์เสีย (JSON พัง): เก็บ log ไว้ debug แต่คงพฤติกรรมเดิมคือทำเหมือนไม่เจองาน (404)
    // eslint-disable-next-line no-console
    console.error(`corrupt job.json for id ${id}: ${err && err.message ? err.message : err}`);
    return undefined;
  }
}

function appendLog(job, note) {
  job.log = job.log || [];
  job.log.push(`${new Date().toISOString()} ${note}`);
}

function timeoutFor(job) {
  if (job && job.engine === "hunyuan-xpu") return 45 * 60 * 1000;
  // ComfyUI image jobs (preset-based) can load large XPU models and sample
  // for longer than the worker's 20-minute default. Aligned with comfy.js
  // HARD_CAP_MS (90 min) so applyTimeout cannot fail a still-running preset
  // job before comfy's own hard cap.
  if (job && job.preset) return 90 * 60 * 1000;
  return RUN_TIMEOUT_MS;
}

function applyTimeout(job) {
  if (!job || job.status !== "running") return job;
  const since = Date.parse(job.startedAt || job.updatedAt || job.createdAt);
  const limit = timeoutFor(job);
  if (!Number.isNaN(since) && Date.now() - since > limit) {
    job.status = "failed";
    job.updatedAt = new Date().toISOString();
    appendLog(job, `timeout ${Math.round(limit / 60000)}min`);
    persist(job);
  }
  return job;
}

function createJob({ fullBodyPath, facePath, extraPaths = [], heightCm = 10, consentOnline = false, engine = "mock", kind = "model3d", numChunks = 8000, octree = 256, steps = 20, cfg = 8, voxelAlgo = "surface net", preset = null, params = {} } = {}) {
  if (!fullBodyPath || typeof fullBodyPath !== "string") {
    throw new Error("fullBodyPath is required");
  }
  const height = Number(heightCm);
  if (!Number.isFinite(height) || height < MIN_HEIGHT_CM || height > MAX_HEIGHT_CM) {
    throw new Error(`heightCm must be between ${MIN_HEIGHT_CM} and ${MAX_HEIGHT_CM}`);
  }
  const normalizedEngine = normalizeEngine(engine);
  if (!ENGINES.includes(normalizedEngine)) {
    throw new Error(`unknown engine: ${engine}`);
  }
  if (normalizedEngine === "online" && consentOnline !== true) {
    throw new Error("consent required for online engine (pass consentOnline=true per job)");
  }
  ensureDataDir();
  const now = new Date().toISOString();
  const job = {
    id: crypto.randomUUID(),
    status: "queued",
    fullBodyPath,
    facePath: facePath || null,
    extraPaths: Array.isArray(extraPaths) ? extraPaths : [],
    heightCm: height,
    consentOnline: consentOnline === true,
    engine: normalizedEngine,
    kind: ["model3d", "image", "edit", "batch"].includes(kind) ? kind : "model3d",
    numChunks: Number(numChunks) || 8000,
    octree: Number(octree) || 256,
    steps: Number(steps) || 20,
    cfg: Number(cfg) || 8,
    voxelAlgo: String(voxelAlgo || "surface net"),
    preset: preset || null,
    params: params && typeof params === "object" ? { ...params } : {},
    createdAt: now,
    updatedAt: now,
    startedAt: null,
    log: [],
  };
  cache.set(job.id, job);
  persist(job);
  return { ...job };
}

function getJob(id) {
  if (!isValidId(id)) return undefined;
  let job = cache.get(id) || loadFromDisk(id);
  if (!job) return undefined;
  job = applyTimeout(job);
  if (!job.engine) job.engine = "mock"; // งานเก่าก่อน Task 3 ไม่มีฟิลด์ engine
  if (!job.kind) job.kind = "model3d"; // งานเก่าก่อน job-queue ไม่มีฟิลด์ kind
  return { ...job, extraPaths: [...(job.extraPaths || [])], log: [...(job.log || [])] };
}

function listJobs() {
  ensureDataDir();
  const ids = new Set(cache.keys());
  for (const entry of fs.readdirSync(dataDir(), { withFileTypes: true })) {
    if (entry.isDirectory() && fs.existsSync(path.join(dataDir(), entry.name, "job.json"))) {
      ids.add(entry.name);
    }
  }
  const out = [];
  for (const id of ids) {
    if (id.startsWith("_")) continue;
    const job = getJob(id);
    if (job) out.push(job);
  }
  out.sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
  return out;
}

function setStatus(id, status, note) {
  assertValidId(id);
  if (!STATUSES.includes(status)) {
    throw new Error(`unknown status: ${status}`);
  }
  const job = cache.get(id) || loadFromDisk(id);
  if (!job) {
    throw new Error(`job not found: ${id}`);
  }
  applyTimeout(job);
  job.status = status;
  const now = new Date().toISOString();
  job.updatedAt = now;
  // Queued means not started (yet): drop any stale start time so elapsed
  // displays and timeouts measure the upcoming run, not a previous attempt.
  if (status === "queued") job.startedAt = null;
  if (status === "running" && !job.startedAt) {
    job.startedAt = now;
  }
  if (note) {
    appendLog(job, note);
  }
  persist(job);
  return getJob(id);
}

// งาน queued เก่าสุด สำหรับ worker แบบ serial ทีละงาน
function nextQueued() {
  return listJobs().find((j) => j.status === "queued");
}

// สถิติคิวจาก job.json ที่ persist ไว้: position เป็น 1-based เรียงตาม createdAt
function queueStats() {
  const all = listJobs();
  const queuedJobs = all
    .filter((j) => j.status === "queued")
    .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
  const positionById = {};
  queuedJobs.forEach((job, i) => {
    positionById[job.id] = i + 1;
  });
  return {
    queued: queuedJobs.length,
    running: all.filter((j) => j.status === "running").length,
    positionById,
  };
}

// งานที่ค้าง "running" จากโปรเซสเซิร์ฟเวอร์ตัวเก่าที่ตายกลางงาน กลับไปคิว
// ให้ dispatcher รันใหม่ (params ถูก persist ไว้แล้วใน job.json)
function recoverRunningJobs() {
  let recovered = 0;
  for (const job of listJobs()) {
    if (job.status === "running") {
      setStatus(job.id, "queued", "recovered after restart");
      recovered++;
    }
  }
  return recovered;
}

// อัปเดต path ไฟล์หลังย้ายอัปโหลดจาก staging เข้า data/<jobId>/
function setFiles(id, { fullBodyPath, facePath, extraPaths } = {}) {
  assertValidId(id);
  const job = cache.get(id) || loadFromDisk(id);
  if (!job) {
    throw new Error(`job not found: ${id}`);
  }
  if (fullBodyPath) job.fullBodyPath = fullBodyPath;
  if (facePath !== undefined) job.facePath = facePath || null;
  if (extraPaths !== undefined) job.extraPaths = Array.isArray(extraPaths) ? extraPaths : [];
  job.updatedAt = new Date().toISOString();
  persist(job);
  return getJob(id);
}

// Batch jobs (kind "batch"): ordered per-unit records for one server job.
// units: [{index, status, sourcePath?, imageUrl?, error?}]. Additive: other
// kinds never carry the field.
function setUnits(id, units) {
  assertValidId(id);
  const job = cache.get(id) || loadFromDisk(id);
  if (!job) {
    throw new Error(`job not found: ${id}`);
  }
  job.units = Array.isArray(units) ? units.map((u) => ({ ...(u || {}) })) : [];
  job.updatedAt = new Date().toISOString();
  persist(job);
  return getJob(id);
}

function removeJob(id) {
  assertValidId(id);
  cache.delete(id);
  const dir = path.join(dataDir(), id);
  if (!fs.existsSync(dir)) return false;
  fs.rmSync(dir, { recursive: true, force: true });
  return true;
}

// Job output retention: delete only `done`/`failed` job dirs older than the
// cutoff. When more than `keepNewest` terminal jobs are older than the cutoff,
// the newest `keepNewest` survive regardless of age (so a returning user still
// has their latest outputs); smaller sets prune purely by age. Queued/running
// jobs are never touched. Best-effort; returns what was removed.
const PRUNE_KEEP_NEWEST_DEFAULT = 20;
const JOB_RETENTION_DAYS_DEFAULT = 7;

function pruneOldJobs({ olderThanMs, keepNewest = PRUNE_KEEP_NEWEST_DEFAULT } = {}) {
  const cutoff = olderThanMs === undefined || olderThanMs === null
    ? Number(process.env.JOB_RETENTION_DAYS || JOB_RETENTION_DAYS_DEFAULT) * 24 * 3600 * 1000
    : Number(olderThanMs);
  const keep = Number.isFinite(Number(keepNewest)) ? Math.max(0, Math.floor(Number(keepNewest))) : PRUNE_KEEP_NEWEST_DEFAULT;
  const now = Date.now();
  // Newest terminal first (newest = creation order via createdAt; updatedAt only ages the cutoff below).
  const terminal = listJobs()
    .filter((j) => j && (j.status === "done" || j.status === "failed"))
    .sort((a, b) => String(b.createdAt || b.updatedAt || "").localeCompare(String(a.createdAt || a.updatedAt || "")));
  const old = terminal.filter((j) => {
    const ts = Date.parse(j.updatedAt || j.createdAt || "");
    return Number.isFinite(ts) && now - ts >= cutoff;
  });
  // No timestamp (unprovably old) or younger than the cutoff: keep.
  const exempt = new Set(old.length > keep ? old.slice(0, keep).map((j) => j.id) : []);
  const removed = [];
  for (const job of old) {
    if (!job || !isValidId(job.id) || exempt.has(job.id)) continue;
    try {
      fs.rmSync(path.join(dataDir(), job.id), { recursive: true, force: true });
      cache.delete(job.id);
      removed.push(job.id);
    } catch { /* best effort */ }
  }
  return { removed };
}

module.exports = {
  createJob,
  getJob,
  listJobs,
  setStatus,
  nextQueued,
  queueStats,
  recoverRunningJobs,
  setFiles,
  setUnits,
  removeJob,
  pruneOldJobs,
  jobDir,
  jobStlPath,
  RUN_TIMEOUT_MS,
};
