"use strict";

// เว็บรับอัปโหลดรูป + คิวงาน serial + status API (Node CommonJS + Express 5)

const express = require("express");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const { execFile } = require("node:child_process");
const crypto = require("node:crypto");
const multer = require("multer");

const jobs = require("./jobs");
const chatSessions = require("./chat-sessions");
const assistantChats = require("./assistant-chats");
const { runJob, startRunner } = require("./runner");
const modelCatalog = require("./model-catalog");
const presetCatalog = require("./preset-catalog");
const comfy = require("./comfy");
const downloads = require("./model-downloads");
const jobLog = require("./job-log");
const { select_engine } = require("./worker/engines");

const app = express();
// Chat histories embed small JPEG data URLs; the 100kb default truncates them.
app.use(express.json({ limit: "10mb" }));

const ROOT = __dirname;
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, "data");
const STAGING_DIR = path.join(DATA_DIR, "_staging");
const activeDownloads = new Set(); // model ids with a live downloader in this server

fs.mkdirSync(STAGING_DIR, { recursive: true });

const IMAGE_EXT = new Set([".jpg", ".jpeg", ".png", ".webp", ".bmp", ".gif", ".tif", ".tiff", ".heic"]);

// Allowlist กัน path traversal สำหรับ :id (ต้องเป็น UUID เท่านั้น) — ตรวจก่อนแตะ fs
const ID_RE = /^[0-9a-f-]{8,36}$/i;
function isValidId(id) {
  return typeof id === "string" && ID_RE.test(id);
}

// queued jobs are picked up by the serial runner within ~2s
const QUEUED_HINT = "ยังอยู่ในคิว — runner จะเริ่มทำอัตโนมัติในไม่กี่วินาที";

// User-cancelled jobs settle as `failed` with this text (never a new status,
// so every existing failed surface — chat retry, PC list — works unchanged).
const CANCEL_TEXT = "ยกเลิกงานโดยผู้ใช้";
// Job ids the user cancelled while running. The serial dispatcher runs one
// job at a time, so interrupting ComfyUI here interrupts this job's prompt.
// runImageJob consults this set to (a) pass an isCancelled predicate into
// comfy.generate so the retry logic never resubmits, and (b) store the
// cancel text as the final failure instead of the interrupt error. Entries
// are cleared when the job settles.
const cancelledJobIds = new Set();

// queue hint for a job against a queueStats() snapshot.
// position: 1-based position among QUEUED jobs sorted by createdAt; null when not queued.
// remaining: number of jobs ahead of it in the queue —
// `position === null ? 0 : (position - 1) + stats.running`:
// (position - 1) queued jobs ahead PLUS any currently running job(s)
// (the serial dispatcher runs one job at a time); 0 when not queued.
// I.e. jobs ahead incl. the running one.
function queueHintFor(job, stats) {
  const position = stats.positionById[job.id] ?? null;
  return {
    position,
    remaining: position === null ? 0 : (position - 1) + stats.running,
    queued: stats.queued,
    running: stats.running,
  };
}

function withQueuedHint(job) {
  if (!job) return job;
  const stats = jobs.queueStats();
  job.queue = queueHintFor(job, stats);
  if (job.status === "queued") job.hint = QUEUED_HINT;
  return job;
}

// Cross-session queue visibility: jobs carry no sessionId; a job is tied to a
// session through session messages' jobIds. A session's activeJobs lists
// {jobId, status, preset, queue} for referenced jobs whose status is
// "queued" or "running", sorted by job createdAt ascending; queue uses the
// same hint logic as withQueuedHint (against one queueStats snapshot shared
// across the request). Empty array when none.
const ACTIVE_JOB_STATUSES = new Set(["queued", "running"]);

function activeJobsForSession(session, stats) {
  const out = [];
  if (!session || !Array.isArray(session.messages)) return out;
  for (const message of session.messages) {
    if (!message || typeof message !== "object") continue;
    const jobId = typeof message.jobId === "string" && message.jobId ? message.jobId : null;
    if (!jobId) continue;
    const job = jobs.getJob(jobId);
    if (!job || !ACTIVE_JOB_STATUSES.has(job.status)) continue;
    const queue = queueHintFor(job, stats);
    out.push({
      jobId: job.id,
      status: job.status,
      preset: job.preset ?? null,
      queue,
      createdAt: typeof job.createdAt === "string" ? job.createdAt : "",
    });
  }
  // ISO timestamps sort lexicographically; stable sort keeps message order on ties.
  out.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  return out.map((entry) => ({
    jobId: entry.jobId,
    status: entry.status,
    preset: entry.preset,
    queue: entry.queue,
  }));
}

// Additive field only: summaries stay otherwise byte-compatible. Full session
// records are loaded (chatSessions.get) + jobs.getJob per message jobId;
// local scale, fine. `stats` is one jobs.queueStats() snapshot per request.
function summaryWithActiveJobs(summary, stats) {
  const session = chatSessions.get(summary.id);
  return Object.assign({}, summary, { activeJobs: activeJobsForSession(session, stats) });
}

const upload = multer({
  dest: STAGING_DIR,
  limits: { fileSize: 15 * 1024 * 1024, files: 6 },
  fileFilter: (_req, file, cb) => {
    // ต้องผ่านทั้งคู่ (AND): นามสกุลรูป + mimetype image/*
    // กันไฟล์ .exe ที่ปลอม mimetype เป็น image/*
    const ext = path.extname(file.originalname || "").toLowerCase();
    if (IMAGE_EXT.has(ext) && file.mimetype && file.mimetype.startsWith("image/")) {
      cb(null, true);
    } else {
      cb(new Error("only image files are allowed"));
    }
  },
});

const uploadFields = upload.fields([
  { name: "fullBody", maxCount: 1 },
  { name: "face", maxCount: 1 },
  { name: "extra", maxCount: 4 },
]);

// Single-prompt multi-image batch: ordered source images + one params JSON.
// Same per-file rules as chat attachments (image/*, 15MB each, max 10).
const uploadBatch = multer({
  dest: STAGING_DIR,
  limits: { fileSize: 15 * 1024 * 1024, files: 10 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || "").toLowerCase();
    if (IMAGE_EXT.has(ext) && file.mimetype && file.mimetype.startsWith("image/")) {
      cb(null, true);
    } else {
      cb(new Error("only image files are allowed"));
    }
  },
}).array("images[]", 10);

// Image-to-prompt caption: one image, generous 25MB cap, HEIC/HEIF accepted
// (worker/caption.py reads them via pillow-heif). No auto-download.
const CAPTION_IMAGE_EXT = new Set([
  ".jpg", ".jpeg", ".png", ".webp", ".bmp", ".gif", ".tif", ".tiff", ".heic", ".heif",
]);
const uploadCaption = multer({
  dest: STAGING_DIR,
  limits: { fileSize: 25 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || "").toLowerCase();
    if (CAPTION_IMAGE_EXT.has(ext)) cb(null, true);
    else cb(new Error("only image files are allowed"));
  },
});

const uploadGlb = multer({
  dest: STAGING_DIR,
  limits: { fileSize: 100 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || "").toLowerCase();
    if (ext === ".glb" || ext === ".gltf") cb(null, true);
    else cb(new Error("only .glb / .gltf files are allowed"));
  },
});

function recordEvent(type, message, extra = {}) {
  const record = {
    kind: "event",
    id: `event:${Date.now()}:${crypto.randomBytes(4).toString("hex")}`,
    type, status: "failed", message: String(message || "").slice(0, 2000), ...extra,
  };
  if (typeof record.message === "string" && record.message.length > 2000) {
    record.message = record.message.slice(0, 2000);
  }
  jobLog.appendEvent(record);
}

const isValidLogId = (id) => typeof id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(id) ||
  (typeof id === "string" && id.startsWith("event:"));
const ANSI_RE = /\u001b\[[0-9;]*m/g;
const stripAnsi = (text) => String(text || "").replace(ANSI_RE, "");

function listJobRecords() {
  const out = [];
  try {
    for (const entry of fs.readdirSync(DATA_DIR, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const file = path.join(DATA_DIR, entry.name, "job.json");
      try { out.push(JSON.parse(fs.readFileSync(file, "utf8"))); } catch { /* skip broken record */ }
    }
  } catch { /* no data dir */ }
  out.sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
  return out;
}

function comfyLogSlice(log) {
  const starts = [...String(log || "").matchAll(/comfy_log_offset=start=(\d+)/g)];
  const ends = [...String(log || "").matchAll(/comfy_log_offset=end=(\d+)/g)];
  if (!starts.length) return null;
  const start = Number(starts[starts.length - 1][1]);
  const end = ends.length ? Number(ends[ends.length - 1][1]) : null;
  const maxBytes = 256 * 1024;
  try {
    const fd = fs.openSync(path.join(DATA_DIR, "comfy", "comfy.log"), "r");
    const length = Math.min(end == null ? maxBytes : Math.max(0, end - start), maxBytes);
    const buf = Buffer.alloc(length);
    const bytesRead = fs.readSync(fd, buf, 0, length, start);
    fs.closeSync(fd);
    return stripAnsi(buf.subarray(0, bytesRead).toString("utf8"));
  } catch { return null; }
}

function parseConsentOnline(value) {
  return value === true || value === "true" || value === "1" || value === "on";
}

function safeName(prefix, original) {
  const base = path.basename(original || "upload.jpg").replace(/[^\w.\-ก-๙]/g, "_");
  return `${prefix}-${crypto.randomUUID().slice(0, 8)}-${base}`;
}

// ComfyUI and the Python workers read images through Pillow; HEIC needs
// pillow-heif, so convert uploads to PNG before staging them.
function normalizeImage(file) {
  if (!file || !/\.(heic|heif)$/i.test(file.originalname || "")) return file && file.path;
  const out = path.join(path.dirname(file.path), safeName("heic", "converted") + ".png");
  const py = process.env.PLAYGROUND_PYTHON || process.env.COMFY_PYTHON ||
    "C:\\Users\\Public\\AI Playground\\resources\\ComfyUI\\.venv\\Scripts\\python.exe";
  const result = spawnSync(py, [path.join(ROOT, "worker", "heic_to_png.py"), file.path, out],
    { windowsHide: true, encoding: "utf8" });
  if (result.error || result.status !== 0 || !fs.existsSync(out)) {
    throw new Error(`HEIC แปลงไม่สำเร็จ: ${String(result.stderr || result.error || "").trim().slice(0, 300)}`);
  }
  return out;
}

function cleanup(files) {
  for (const f of files || []) {
    try {
      fs.rmSync(f.path, { force: true });
    } catch {
      // ignore
    }
  }
}

// Full-BLACK inpaint mask (value 0) at source dimensions via Pillow in the
// ComfyUI venv. Black = repaint nothing; used when no mask upload is provided.
// Paired with denoise below 1 (see /api/generate-edit) the source latent is
// preserved, so a no-mask request behaves like source-anchored img2img instead
// of a full repaint. White regions in an explicit upload still repaint.
function ensureBlackMask(sourcePath, outPath) {
  const py = process.env.PLAYGROUND_PYTHON || process.env.COMFY_PYTHON ||
    "C:\\Users\\Public\\AI Playground\\resources\\ComfyUI\\.venv\\Scripts\\python.exe";
  const script =
    "import sys; from PIL import Image; " +
    "src = Image.open(sys.argv[1]); w, h = src.size; " +
    "Image.new('L', (w, h), 0).save(sys.argv[2])";
  const result = spawnSync(py, ["-c", script, sourcePath, outPath], { windowsHide: true, encoding: "utf8" });
  if (result.error || result.status !== 0 || !fs.existsSync(outPath)) {
    throw new Error(`black mask failed: ${String(result.stderr || result.error || "").trim().slice(0, 300)}`);
  }
  return outPath;
}

function allStaged(req) {
  const out = [];
  for (const arr of Object.values(req.files || {})) out.push(...arr);
  return out;
}

// สร้างงาน: multipart fullBody (บังคับ), face/extra (เสริม), heightCm, consentOnline
app.post("/api/jobs", uploadFields, (req, res) => {
  const staged = allStaged(req);
  let job = null;
  try {
    const fullBody = (req.files && req.files.fullBody && req.files.fullBody[0]) || null;
    if (!fullBody) {
      cleanup(staged);
      return res.status(400).json({ error: "fullBody is required" });
    }
    const heightCm = req.body.heightCm === undefined || req.body.heightCm === "" ? 10 : Number(req.body.heightCm);
    const consentOnline = parseConsentOnline(req.body.consentOnline);
    // Engine selector (Task 3): default local mock; engine=online ต้องมี
    // consentOnline===true เป็นงานๆ ไม่งั้น 400 consent required (กันรูปหลุดขึ้นคลาวด์)
    const rawEngine = req.body.engine === undefined || req.body.engine === "" ? "mock" : req.body.engine;
    let engine = "mock";
    try {
      engine = select_engine({
        hasFace: !!(req.files && req.files.face),
        extraCount: req.files && req.files.extra ? req.files.extra.length : 0,
        consentOnline,
        engine: rawEngine,
      });
    } catch (err) {
      cleanup(staged);
      const msg = err && err.message ? err.message : "invalid engine";
      if (/consent required/.test(msg)) {
        return res.status(400).json({ error: "consent required for online engine" });
      }
      return res.status(400).json({ error: msg });
    }

    job = jobs.createJob({
      fullBodyPath: fullBody.path,
      facePath: req.files && req.files.face ? req.files.face[0].path : null,
      extraPaths: req.files && req.files.extra ? req.files.extra.map((f) => f.path) : [],
      heightCm,
      consentOnline,
      engine,
      numChunks: req.body.numChunks || 8000,
      octree: req.body.octree || 256,
      steps: req.body.steps || 20,
      cfg: req.body.cfg || 8,
      voxelAlgo: req.body.voxelAlgo || "surface net",
      preset: req.body.preset || null,
      params: (() => {
        try { return JSON.parse(req.body.params || "{}"); } catch { return {}; }
      })(),
    });

    // ย้ายไฟล์เข้า data/<jobId>/
    const jobDir = path.join(DATA_DIR, job.id);
    fs.mkdirSync(jobDir, { recursive: true });
    const moveIn = (file, prefix) => {
      const dest = path.join(jobDir, safeName(prefix, file.originalname));
      fs.renameSync(file.path, dest);
      return dest;
    };
    const finalFull = moveIn(fullBody, "fullbody");
    const finalFace = req.files && req.files.face ? moveIn(req.files.face[0], "face") : null;
    const finalExtra = req.files && req.files.extra ? req.files.extra.map((f) => moveIn(f, "extra")) : [];
    jobs.setFiles(job.id, { fullBodyPath: finalFull, facePath: finalFace, extraPaths: finalExtra });
    jobLog.beginJobLog(job.id, {
      preset: req.body.preset || null,
      engine: engine,
      heightCm,
      steps: req.body.steps || 20,
      octree: req.body.octree || 256,
      cfg: req.body.cfg || 8,
    });

    // เก็บไฟล์ staging ที่เหลือ (ถ้ามี)
    cleanup(staged.filter((f) => fs.existsSync(f.path) && f.path.startsWith(STAGING_DIR)));

    return res.status(201).json(withQueuedHint(jobs.getJob(job.id)));
  } catch (err) {
    cleanup(staged);
    // ถ้าสร้าง job แล้วแต่ย้ายไฟล์ล้มเหลว ลบ record ทิ้งกัน orphan ชี้ path staging ที่หายไป
    if (job && job.id) {
      try {
        jobs.removeJob(job.id);
      } catch {
        // ignore
      }
    }
    if (err && err.message && /heightCm|fullBodyPath|engine|consent/.test(err.message)) {
      return res.status(400).json({ error: err.message });
    }
    return res.status(500).json({ error: "failed to create job" });
  }
});

// นำเข้าโมเดล GLB ที่ export จาก AI Playground -> STL พร้อมพิมพ์
app.post("/api/import-glb", uploadGlb.single("glb"), async (req, res) => {
  const file = req.file;
  if (!file) return res.status(400).json({ error: "glb file required" });
  const h = req.body.heightCm === undefined || req.body.heightCm === ""
    ? 10 : Number(req.body.heightCm);
  if (!Number.isFinite(h) || h < 5 || h > 30) {
    fs.rmSync(file.path, { force: true });
    return res.status(400).json({ error: "heightCm must be between 5 and 30" });
  }
  let job;
  try {
    job = jobs.createJob({ fullBodyPath: file.path, heightCm: h, engine: "mock" });
    jobs.setStatus(job.id, "running", "importing Playground GLB");
    const dir = jobs.jobDir(job.id);
    fs.mkdirSync(dir, { recursive: true });
    const src = path.join(dir, "model" + path.extname(file.originalname || ".glb").toLowerCase());
    fs.renameSync(file.path, src);
    const out = jobs.jobStlPath(job.id);
    const child = spawn(process.env.PYTHON || "python", [
      path.join(ROOT, "worker", "import_glb.py"),
      "--input", src, "--height", String(h), "--out", out,
    ], { cwd: ROOT, windowsHide: true });
    const r = await new Promise((resolve) => {
      let stdout = "", stderr = "";
      if (child.stdout) child.stdout.on("data", (d) => { stdout += String(d); });
      if (child.stderr) child.stderr.on("data", (d) => { stderr += String(d); });
      child.on("error", (e) => resolve({ status: 1, stdout, stderr: String(e) }));
      child.on("close", (code) => resolve({ status: code, stdout, stderr }));
    });
    const log = `${r.stdout || ""}\n${r.stderr || ""}`.trim();
    if (r.status !== 0 || !fs.existsSync(out)) {
      jobs.setStatus(job.id, "failed", (log || `exit ${r.status}`).slice(-800));
      return res.status(500).json({ error: "GLB import failed", log: log.slice(-400) });
    }
    jobs.setStatus(job.id, "done", (log || "GLB imported").slice(-800));
    return res.status(201).json(jobs.getJob(job.id));
  } catch (err) {
    fs.rmSync(file.path, { force: true });
    const msg = err && err.message ? err.message : "GLB import failed";
    if (job) jobs.setStatus(job.id, "failed", msg);
    return res.status(400).json({ error: msg });
  }
});

// Model Manager: catalog from presets + on-demand Hugging Face downloads.
// Translation cache: identical (text,from,to) is served without burning the
// daily provider quota (MyMemory anonymous quota exhausts fast on this IP).
const translateCache = new Map();
const TRANSLATE_CACHE_MAX = 200;
app.post("/api/translate", async (req, res) => {
  const text = String((req.body && req.body.text) || "").trim();
  if (!text) return res.status(400).json({ error: "text required" });
  const from = String((req.body && req.body.from) || "th");
  const to = String((req.body && req.body.to) || "en");
  const cacheKey = from + "|" + to + "|" + text;
  if (translateCache.has(cacheKey)) {
    return res.json({ text: translateCache.get(cacheKey), from, to, provider: "cache" });
  }

  function decodeEntities(value) {
    return String(value || "")
      .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
      .replace(/&quot;/g, '"')
      .replace(/&(?:#39|apos);/g, "'")
      .replace(/&amp;/g, "&");
  }
  // MyMemory rejects queries over 500 chars (returning the literal error
  // text as the "translation"), so long prompts are chunked per service.
  function splitChunks(value, max) {
    const chunks = [];
    let rest = String(value);
    while (rest.length > max) {
      let cut = rest.lastIndexOf("\n", max);
      if (cut <= 0) cut = rest.lastIndexOf(" ", max);
      if (cut <= 0) cut = rest.lastIndexOf(".", max);
      if (cut <= 0) cut = max;
      const code = rest.charCodeAt(cut - 1);
      if (code >= 0xd800 && code <= 0xdbff) cut--;
      chunks.push(rest.slice(0, cut));
      rest = rest.slice(cut);
    }
    if (rest) chunks.push(rest);
    return chunks;
  }
  const curlText = (url) => new Promise((resolve, reject) => {
    execFile("curl.exe", ["-s", "--max-time", "15", url],
      { windowsHide: true, maxBuffer: 2 * 1024 * 1024 },
      (err, out) => err ? reject(err) : resolve(out));
  });

  const services = [
    {
      name: "mymemory",
      maxChunk: 450,
      url: (chunk) => {
        const u = new URL("https://api.mymemory.translated.net/get");
        u.searchParams.set("q", chunk);
        u.searchParams.set("langpair", `${from}|${to}`);
        return u.toString();
      },
      parse: (out) => {
        const data = JSON.parse(out);
        const value = data && data.responseData && data.responseData.translatedText;
        if (!value || /MYMEMORY WARNING|INVALID LANGUAGE PAIR|MAX ALLOWED QUERY/i.test(value)) return "";
        return decodeEntities(value).trim();
      },
    },
    {
      name: "google",
      maxChunk: 1800,
      url: (chunk) => {
        const u = new URL("https://translate.googleapis.com/translate_a/single");
        u.searchParams.set("client", "gtx");
        u.searchParams.set("sl", from);
        u.searchParams.set("tl", to);
        u.searchParams.set("dt", "t");
        u.searchParams.set("q", chunk);
        return u.toString();
      },
      parse: (out) => {
        const data = JSON.parse(out);
        return (data[0] || []).map((part) => part[0] || "").join("").trim();
      },
    },
  ];

  for (const service of services) {
    try {
      const parts = [];
      for (const chunk of splitChunks(text, service.maxChunk)) {
        const stdout = await curlText(service.url(chunk));
        let translated;
        if (process.env.TRANSLATE_MOCK === "ECHO500") {
          translated = chunk.length > 500 ? "MAX ALLOWED QUERY : 500 CHARS" : chunk;
        } else {
          translated = process.env.TRANSLATE_MOCK || service.parse(stdout);
        }
        if (!translated || /MAX ALLOWED QUERY/i.test(translated)) throw new Error("service rejected chunk");
        parts.push(translated);
      }
      const joined = parts.join("").trim();
      if (joined) {
        translateCache.set(cacheKey, joined);
        if (translateCache.size > TRANSLATE_CACHE_MAX) {
          const oldest = translateCache.keys().next();
          if (!oldest.done) translateCache.delete(oldest.value);
        }
        return res.json({ text: joined, from, to, provider: service.name });
      }
    } catch (_) { /* try the next service */ }
  }
  return res.status(502).json({ error: "translation unavailable" });
});

// Image-to-prompt caption. Local uncensored JoyCaption GGUF sidecar; nothing
// in a request triggers model downloads. CAPTION_MOCK short-circuits inference
// for tests while still requiring an uploaded image and a non-empty result.
const CAPTION_MODEL_FILES = [
  "llama-joycaption-beta-one-hf-llava.Q4_K_M.gguf",
  "llama-joycaption-beta-one-llava-mmproj-model-f16.gguf",
];
const CAPTION_TIMEOUT_MS = 10 * 60 * 1000;

// Intel Arc GPU offload for the local LLM/VLM sidecars. Layers default to -1
// (all layers on GPU); 0 (or unparsable) disables GPU and keeps the CPU path.
// DLL directories for SYCL/MKL live outside the venvs, so sidecar children
// get them on PATH; nothing here touches the ComfyUI venv or installed code.
const XPU_DLL_DIRS = [
  "D:\\Intel\\oneAPI\\dpcpp-2026\\Library\\bin",
  "C:\\Program Files (x86)\\Intel\\oneAPI\\mkl\\latest\\bin",
];

function gpuLayers(varName) {
  const raw = process.env[varName];
  if (raw === undefined || raw === null || String(raw).trim() === "") return -1;
  const n = Number.parseInt(String(raw).trim(), 10);
  return Number.isInteger(n) ? n : -1;
}

function xpuRuntimeEnv(pythonPath) {
  const env = { ...process.env };
  try {
    const venvRoot = path.dirname(path.dirname(String(pythonPath || "")));
    const wheelLib = path.join(venvRoot, "Lib", "site-packages", "llama_cpp", "lib");
    const extra = [...XPU_DLL_DIRS, wheelLib].filter((d) => { try { return fs.existsSync(d); } catch { return false; } });
    if (extra.length) env.PATH = [...extra, env.PATH || ""].join(path.delimiter);
  } catch { /* PATH stays untouched on any error */ }
  return env;
}

// Best-effort VRAM release before a GPU sidecar runs: unloads diffusion
// models via ComfyUI /free ONLY when nothing is running or queued. Never
// interrupts, never stops generation, never throws into caption/chat.
async function releaseDiffusionVramForLocalGpu() {
  try {
    const stats = jobs.queueStats();
    if (stats && (Number(stats.running) > 0 || Number(stats.queued) > 0)) return false;
  } catch { return false; /* fail-open: leave diffusion alone */ }
  try {
    if (comfy && typeof comfy.alive === "function" && !comfy.alive()) return false;
    await comfy.freeMemory({ unloadModels: true });
    return true;
  } catch { return false; }
}

function captionModelDir() {
  return process.env.CAPTION_MODEL_DIR ||
    "D:\\figurine-models\\llm\\vision";
}

function captionPython() {
  return process.env.CAPTION_PYTHON || process.env.LLM_PYTHON ||
    "D:\\llm-venvs\\.venv-xpu\\Scripts\\python.exe";
}

function missingCaptionFiles(modelDir) {
  return CAPTION_MODEL_FILES.filter((name) => {
    try {
      const p = path.join(modelDir, name);
      return !fs.existsSync(p) || !fs.statSync(p).isFile() || fs.statSync(p).size === 0;
    } catch { return true; }
  });
}

function runCaptionSidecar(imagePath, modelDir) {
  const ready = gpuLayers("CAPTION_N_GPU_LAYERS") !== 0
    ? releaseDiffusionVramForLocalGpu()
    : Promise.resolve();
  return ready.then(() => new Promise((resolve, reject) => {
    const child = spawn(captionPython(), [
      path.join(ROOT, "worker", "caption.py"),
      "--image", imagePath,
      "--model-dir", modelDir,
    ], { cwd: ROOT, windowsHide: true, env: xpuRuntimeEnv(captionPython()) });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (err) reject(err); else resolve(value);
    };
    const timeout = setTimeout(() => {
      try { child.kill(); } catch { /* child already exited */ }
      finish(new Error("caption timed out after 10 minutes"));
    }, CAPTION_TIMEOUT_MS);
    if (timeout.unref) timeout.unref();
    if (child.stdout) child.stdout.on("data", (d) => { stdout += String(d); });
    if (child.stderr) child.stderr.on("data", (d) => { stderr += String(d); });
    child.on("error", (err) => finish(err));
    child.on("close", (code) => {
      const diagnostic = (stderr || stdout || "").trim();
      if (code !== 0) {
        finish(new Error((diagnostic || `caption sidecar exited ${code}`).slice(-1200)));
        return;
      }
      const text = String(stdout || "").trim();
      if (!text) {
        const err = new Error(diagnostic || "caption model returned empty output");
        err.statusCode = 400;
        finish(err);
        return;
      }
      finish(null, text);
    });
  }));
}

// Caption cache per uploaded image SHA-256; mock test runs bypass it. Clients
// also cache per file hash; retries must not re-caption an unchanged image.
const captionCache = new Map(); // sha256 -> caption text
const CAPTION_CACHE_MAX = 200;

// ---------------- Conversational LLM (separate assistant tab) ----------------
function llmPython() {
  return process.env.LLM_PYTHON ||
    "D:\\llm-venvs\\.venv-xpu\\Scripts\\python.exe";
}

function llmModelPath() {
  return process.env.LLM_MODEL_PATH ||
    "D:\\figurine-models\\llm\\Qwen2.5-7B-Instruct-Q4_K_M.gguf";
}

function runLlmSidecar(payload) {
  const ready = gpuLayers("LLM_N_GPU_LAYERS") !== 0
    ? releaseDiffusionVramForLocalGpu()
    : Promise.resolve();
  return ready.then(() => new Promise((resolve, reject) => {
    const child = spawn(llmPython(), [path.join(ROOT, "worker", "llm-server.py")], { cwd: ROOT, windowsHide: true, env: xpuRuntimeEnv(llmPython()) });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (err) reject(err); else resolve(value);
    };
    const timeout = setTimeout(() => {
      try { child.kill(); } catch { /* child already exited */ }
      finish(new Error("LLM timed out after 10 minutes"));
    }, 10 * 60 * 1000);
    if (timeout.unref) timeout.unref();
    if (child.stdout) child.stdout.on("data", (d) => { stdout += String(d); });
    if (child.stderr) child.stderr.on("data", (d) => { stderr += String(d); });
    child.on("error", (err) => finish(err));
    child.on("close", (code) => {
      if (code !== 0) {
        const err = new Error((stderr || stdout || `LLM sidecar exited ${code}`).trim().slice(-1200));
        err.statusCode = /model.*missing|not installed|llama-cpp-python/i.test(err.message) ? 503 : 500;
        finish(err);
        return;
      }
      try {
        const data = JSON.parse(stdout.trim());
        const text = String(data && data.text || "").trim();
        if (!text) throw new Error("LLM returned empty output");
        finish(null, text);
      } catch (err) {
        err.message = `invalid LLM sidecar output: ${err.message}; stderr=${stderr.slice(-300)}`;
        finish(err);
      }
    });
    child.stdin.end(JSON.stringify(payload));
  }));
}

// Shared caption core: the /api/caption route and the background assistant
// attach pipeline funnel here, so both use the same mock/cache/HEIC/model
// handling. Throws (statusCode 400/503) instead of responding.
async function captionImageToPrompt(stagedPath, originalName) {
  if (process.env.CAPTION_MOCK !== undefined) return String(process.env.CAPTION_MOCK).trim();
  let cacheKey = null;
  try {
    cacheKey = crypto.createHash("sha256").update(fs.readFileSync(stagedPath)).digest("hex");
  } catch { /* sidecar will fail clearly if image cannot be read */ }
  if (cacheKey && captionCache.has(cacheKey)) return captionCache.get(cacheKey);
  const modelDir = captionModelDir();
  const missing = missingCaptionFiles(modelDir);
  if (missing.length) {
    const err = new Error("caption model files missing in " + modelDir);
    err.statusCode = 503;
    err.missing = missing;
    throw err;
  }
  let captionImagePath = stagedPath;
  let convertedPath = null;   // HEIC/HEIF -> PNG temporary; removed below
  try {
    if (/\.(heic|heif)$/i.test(originalName || "")) {
      captionImagePath = normalizeImage({ path: stagedPath, originalname: originalName });
      if (captionImagePath && captionImagePath !== stagedPath) convertedPath = captionImagePath;
    }
    const text = await runCaptionSidecar(captionImagePath || stagedPath, modelDir);
    if (cacheKey && String(text || "").trim()) {
      captionCache.set(cacheKey, String(text).trim());
      if (captionCache.size > CAPTION_CACHE_MAX) {
        const oldest = captionCache.keys().next();
        if (!oldest.done) captionCache.delete(oldest.value);
      }
    }
    return String(text || "").trim();
  } finally {
    if (convertedPath) { try { fs.rmSync(convertedPath, { force: true }); } catch { /* ignore */ } }
  }
}

// Shared conversational-LLM core: the /api/chat-reply route and the
// background assistant attach pipeline funnel here (same mock/model checks).
// Throws (statusCode 400/503) instead of responding.
async function chatReplyText({ sessionId = null, messages = [], imageContext = [], quotedText = "", draft = "" } = {}) {
  const rawMessages = Array.isArray(messages) ? messages : [];
  const context = imageContext.slice(-12).map((v) => {
    if (v && typeof v === "object") return String(v.caption || v.context || v.text || "").slice(0, 2000);
    return String(v || "").slice(0, 2000);
  }).filter(Boolean);
  if (!rawMessages.length && !context.length) {
    const err = new Error("messages required");
    err.statusCode = 400;
    throw err;
  }
  const quoted = String(quotedText || "").slice(0, 8000);
  const draftText = String(draft || "").slice(0, 2000);
  const history = rawMessages.slice(-30).map((m) => ({
    role: String((m && m.role) || "user").toLowerCase() === "assistant" ? "assistant" : "user",
    text: String((m && (m.text != null ? m.text : m.content)) || "").slice(0, 8000),
  }));
  if (process.env.LLM_MOCK !== undefined) {
    const text = String(process.env.LLM_MOCK);
    if (!text.trim()) {
      const err = new Error("LLM returned empty output");
      err.statusCode = 400;
      throw err;
    }
    return text;
  }
  if (!fs.existsSync(llmModelPath())) {
    const err = new Error("LLM model file missing in " + llmModelPath() + "; no auto-download. Put Qwen2.5-7B-Instruct-Q4_K_M.gguf on D:.");
    err.statusCode = 503;
    throw err;
  }
  if (!fs.existsSync(llmPython())) {
    const err = new Error("LLM Python venv missing; create it with llama-cpp-python.");
    err.statusCode = 503;
    throw err;
  }
  return runLlmSidecar({ sessionId, messages: history, imageContext: context, quotedText: quoted, draft: draftText });
}

// PROMPT-block extractor shared with the browser assistant page: the page is
// a plain script, so require it and use its tested implementation; a tiny
// local mirror is the fallback if that ever stops loading cleanly in node.
function extractAssistantPrompt(replyText) {
  try {
    const assistantPage = require("./public/assistant.js");
    if (assistantPage && typeof assistantPage.extractPromptDraft === "function") {
      return assistantPage.extractPromptDraft(replyText);
    }
  } catch (_) { /* fall through to the local mirror */ }
  const text = String(replyText || "");
  let last = "";
  const fenceRe = /```(?:[a-zA-Z0-9_-]+)?[ \t]*\r?\n([\s\S]*?)```/g;
  let match;
  while ((match = fenceRe.exec(text)) !== null) {
    const lines = String(match[1] || "").split(/\r?\n/);
    const firstIdx = lines.findIndex((l) => l.trim() !== "");
    if (firstIdx < 0) continue;
    const head = lines[firstIdx].match(/^PROMPT:\s*([\s\S]*)$/i);
    if (!head) continue;
    const value = [head[1]].concat(lines.slice(firstIdx + 1)).join(" ").replace(/\s+/g, " ").trim();
    if (value) last = value;
  }
  if (!last) {
    const unfenced = text.replace(/```[\s\S]*?```/g, " ");
    const paras = unfenced.split(/\n\s*\n/).map((p) => String(p || "").trim()).filter(Boolean);
    const run = [];
    for (let i = paras.length - 1; i >= 0; i--) {
      if (/[\u0E00-\u0E7F]/.test(paras[i])) break;
      run.unshift(paras[i]);
    }
    const joined = run.join(" ").replace(/\s+/g, " ").trim();
    if (joined.replace(/[^A-Za-z]/g, "").length >= 80) last = joined;
  }
  return last;
}

app.post("/api/chat-reply", async (req, res) => {
  try {
    const body = req.body || {};
    const text = await chatReplyText({
      sessionId: typeof body.sessionId === "string" ? body.sessionId : null,
      messages: body.messages,
      imageContext: body.imageContext,
      quotedText: body.quotedText,
      draft: typeof body.draft === "string" ? body.draft : "",
    });
    return res.json({ text });
  } catch (err) {
    const status = err && err.statusCode ? Number(err.statusCode) : 500;
    return res.status(Number.isInteger(status) && status >= 400 && status < 600 ? status : 500)
      .json({ error: err && err.message ? err.message : "LLM chat failed" });
  }
});

app.post("/api/caption", uploadCaption.single("image"), async (req, res) => {
  const file = req.file;
  let stagedPath = null;
  try {
    if (!file) return res.status(400).json({ error: "image required" });
    stagedPath = file.path;
    let text;
    try {
      text = await captionImageToPrompt(stagedPath, file.originalname);
    } catch (err) {
      if (err && err.missing) {
        return res.status(503).json({
          error: "caption model files missing in " + captionModelDir(),
          missing: err.missing,
        });
      }
      throw err;
    }
    text = String(text || "").trim();
    if (!text) return res.status(400).json({ error: "caption model returned empty output" });
    return res.json({ text });
  } catch (err) {
    const status = err && err.statusCode ? Number(err.statusCode) : 500;
    return res.status(Number.isInteger(status) && status >= 400 && status < 600 ? status : 500)
      .json({ error: err && err.message ? err.message : "caption failed" });
  } finally {
    if (stagedPath) { try { fs.rmSync(stagedPath, { force: true }); } catch { /* ignore */ } }
  }
});

// Server-side batch attach pipeline (assistant tab): the client uploads once
// and polls the session; caption + draft derivation run here so closing the
// page never kills the work. One background task per session at a time;
// a second upload while one runs gets 409 busy (client shows a notice).
const ATTACH_IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".heic", ".heif"]);
const ATTACH_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const ATTACH_STALE_MS = 5 * 60 * 1000;   // resume: older pending work is treated as dead
const attachTasks = new Map();   // sessionId -> true while its background attach runs
const ATTACH_DRAFT_INSTRUCTION = "จากรูปนี้ เขียน PROMPT ภาษาอังกฤษแบบละเอียดหลายประโยคสำหรับสั่ง gen ภาพ ใส่รายละเอียดภาพให้มากที่สุด";

async function processAssistantAttach(sessionId, attachId, absPath, originalName) {
  const delayMs = Number(process.env.ASSISTANT_ATTACH_DELAY_MS || 0);
  if (Number.isFinite(delayMs) && delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
  if (!fs.existsSync(absPath)) {
    try {
      const gone = assistantChats.get(sessionId);
      if (gone) assistantChats.save(sessionId, { pendingAttach: null, attachError: "แนบภาพไม่สำเร็จ" });
    } catch (_) { /* best effort */ }
    return;
  }
  const stillCurrent = () => {
    try {
      const s = assistantChats.get(sessionId);
      return !!(s && s.pendingAttach && String(s.pendingAttach.attachId || "") === String(attachId));
    } catch { return false; }
  };
  // Caption stage (same helper as /api/caption: mock/cache/HEIC/models).
  let caption = "";
  try {
    caption = await captionImageToPrompt(absPath, originalName);
  } catch (_) { caption = ""; }
  if (!String(caption || "").trim()) {
    try { assistantChats.save(sessionId, { pendingAttach: null, attachError: "อ่านภาพไม่สำเร็จ" }); } catch (_) { /* best effort */ }
    try { fs.rmSync(absPath, { force: true }); } catch (_) { /* ignore */ }
    return;
  }
  const line = "ผู้ใช้อัปโหลดรูป: " + String(caption).trim();
  if (stillCurrent()) {
    try {
      const fresh = assistantChats.get(sessionId);
      const imageContext = [...(fresh.imageContext || [])];
      if (!imageContext.includes(line)) imageContext.push(line);
      assistantChats.save(sessionId, {
        imageContext: imageContext.slice(-50),
        pendingAttach: { attachId, fileName: originalName || "", phase: "draft", updatedAt: new Date().toISOString() },
      });
    } catch (_) { /* best effort; draft step re-checks */ }
  }
  // Draft stage (same LLM core as /api/chat-reply + shared PROMPT extractor).
  let draft = "";
  try {
    let existingDraft = "";
    try { existingDraft = String((assistantChats.get(sessionId) || {}).draftPrompt || ""); } catch (_) { /* ignore */ }
    const reply = await chatReplyText({
      sessionId,
      messages: [{ role: "user", text: ATTACH_DRAFT_INSTRUCTION }],
      imageContext: [line],
      quotedText: "",
      draft: existingDraft,
    });
    draft = extractAssistantPrompt(reply);
  } catch (_) { draft = ""; }
  try { fs.rmSync(absPath, { force: true }); } catch (_) { /* ignore */ }
  if (!String(draft || "").trim()) {
    try { assistantChats.save(sessionId, { pendingAttach: null, attachError: "เตรียม prompt ไม่สำเร็จ" }); } catch (_) { /* best effort */ }
    return;
  }
  draft = String(draft).trim();
  try {
    const fresh = assistantChats.get(sessionId);
    if (!fresh) return;
    if ((fresh.messages || []).some((m) => m && m.attachId === attachId && m.draftSnapshot)) {
      assistantChats.save(sessionId, { pendingAttach: null });   // idempotent: already posted
      return;
    }
    const message = {
      id: crypto.randomUUID(),
      role: "assistant",
      text: "เตรียม prompt จากภาพนี้แล้ว 👇",
      createdAt: Date.now(),
      hasDraft: true,
      draftSnapshot: draft,
      attachId,
      source: "assistant",
    };
    const imageContext = [...(fresh.imageContext || [])];
    if (!imageContext.includes(line)) imageContext.push(line);
    const patch = {
      messages: [...(fresh.messages || []), message],
      imageContext: imageContext.slice(-50),
      pendingAttach: null,
      attachError: "",
    };
    if (!String(fresh.draftPrompt || "").trim()) patch.draftPrompt = draft;   // newer user-driven draft wins
    assistantChats.save(sessionId, patch);
  } catch (_) { /* best effort */ }
}

app.post("/api/assistant-chats/:id/attach", uploadCaption.single("image"), async (req, res) => {
  try {
    const id = req.params.id;
    if (!assistantChats.isValidId(id)) return res.status(400).json({ error: "invalid id" });
    const session = assistantChats.get(id);
    if (!session) return res.status(404).json({ error: "assistant chat not found" });
    const file = req.file;
    if (!file) return res.status(400).json({ error: "image required" });
    const clientAttachId = String((req.body && req.body.clientAttachId) || "");
    if (!ATTACH_ID_RE.test(clientAttachId)) return res.status(400).json({ error: "invalid clientAttachId" });
    const ext = path.extname(file.originalname || "").toLowerCase();
    if (!ATTACH_IMAGE_EXTS.has(ext)) return res.status(400).json({ error: "unsupported image type" });
    if ((session.messages || []).some((m) => m && m.attachId === clientAttachId && m.draftSnapshot)) {
      try { fs.rmSync(file.path, { force: true }); } catch (_) { /* ignore */ }
      return res.json({ duplicate: true, attachId: clientAttachId });
    }
    if (attachTasks.has(id)) return res.status(409).json({ error: "busy" });
    let dest = null;
    try {
      dest = path.join(assistantChats.sessionDir(id), "attach-" + clientAttachId + ext);
      fs.renameSync(file.path, dest);
    } catch {
      try { fs.rmSync(file.path, { force: true }); } catch (_) { /* ignore */ }
      return res.status(500).json({ error: "cannot store upload" });
    }
    const now = new Date().toISOString();
    assistantChats.save(id, {
      pendingAttach: { attachId: clientAttachId, fileName: file.originalname || "", phase: "caption", updatedAt: now },
      attachError: "",
    });
    attachTasks.set(id, true);
    void processAssistantAttach(id, clientAttachId, dest, file.originalname || "").catch(() => {}).finally(() => { attachTasks.delete(id); });
    return res.status(202).json({ accepted: true, attachId: clientAttachId });
  } catch (err) {
    return res.status(500).json({ error: err && err.message ? err.message : "attach failed" });
  }
});

app.post("/api/generate-image", async (req, res) => {
  const id = req.body && req.body.presetId;
  const preset = id ? presetCatalog.get(id) : undefined;
  if (!preset || !preset.workflow || preset.unsupported) {
    recordEvent("generate-image", `unknown preset: ${id || ""}`, { presetId: id });
    return res.status(404).json({ error: "preset has no image workflow" });
  }
  // Same missing-models gate as /api/generate-edit: never queue a job whose
  // files are absent (ComfyUI would 400 value_not_in_list on the loader node).
  const missing = missingModels(preset).missing;
  if (missing.length) {
    recordEvent("generate-image", `missing models: ${missing.map((m) => m.name).join(", ")}`, { presetId: id });
    return res.status(409).json({ error: "missing models", missing });
  }
  // No VRAM gate: every runnable preset is admitted; the serial dispatcher
  // plus ComfyUI-side memory management own OOM safety.
  if (!(await comfy.ensure())) {
    recordEvent("generate-image", "ComfyUI backend could not start", { presetId: id });
    return res.status(503).json({ error: "ComfyUI จากโค้ด AI Playground ไม่สามารถสตาร์ทได้" });
  }
  let job;
  try {
    job = jobs.createJob({
      fullBodyPath: "generated-image", heightCm: 10, engine: "mock",
      kind: "image",
      preset: preset.id,
      params: { ...(req.body || {}), ...imageParams(preset.id, req.body) },
    });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
  const queued = withQueuedHint(jobs.getJob(job.id));
  return res.status(202).json({ id: queued.id, status: "queued", queue: queued.queue });
});

// Single-prompt multi-image batch: one server job, serial per-unit loop.
// Multipart images[] (ordered) + params JSON {presetId, prompt, resolution,
// steps?, sessionId, batchTotal}. Same pre-flight gates as single sends,
// once per batch before the first prompt: missing-models 409, then VRAM 409.
app.post("/api/generate-batch", uploadBatch, async (req, res) => {
  const files = Array.isArray(req.files) ? req.files : [];
  let params = {};
  try { params = JSON.parse(req.body.params || "{}"); } catch { /* empty */ }
  const id = params.presetId || req.body.presetId;
  const preset = id ? presetCatalog.get(id) : undefined;
  if (!preset) {
    recordEvent("generate-batch", `unknown preset: ${id || ""}`, { presetId: id });
    cleanup(files); return res.status(404).json({ error: "preset has no image workflow" });
  }
  // 3D presets stay on the legacy per-unit path (worker engines, not ComfyUI).
  if (String(preset.mediaType || "").toLowerCase() === "model3d") {
    recordEvent("generate-batch", `model3d preset rejected: ${preset.id}`, { presetId: id });
    cleanup(files);
    return res.status(400).json({ error: "โมเดล 3D ส่งทีละรูปเท่านั้น" });
  }
  if (!preset.workflow || preset.unsupported) {
    recordEvent("generate-batch", `unknown preset: ${id || ""}`, { presetId: id });
    cleanup(files); return res.status(404).json({ error: "preset has no image workflow" });
  }
  if (!files.length) {
    return res.status(400).json({ error: "images required" });
  }
  // Same missing-models gate as the single routes: never queue a batch whose
  // files are absent (ComfyUI would 400 value_not_in_list on the loader node).
  // It stays ahead of the imageless-preset guard so absent files 409 first.
  const missing = missingModels(preset).missing;
  if (missing.length) {
    recordEvent("generate-batch", `missing models: ${missing.map((m) => m.name).join(", ")}`, { presetId: id });
    cleanup(files);
    return res.status(409).json({ error: "missing models", missing });
  }
  // Attached images with a preset that cannot consume them would be
  // silently dropped downstream (runBatchUnit only stages a source when the
  // workflow has a LoadImage). Refuse with a Thai message instead.
  if (String(preset.mediaType || "").toLowerCase() !== "model3d" &&
    preset.category !== "edit-images" && !hasLoadImage(preset)) {
    recordEvent("generate-batch", `imageless preset with images: ${preset.id}`, { presetId: id });
    cleanup(files);
    return res.status(400).json({ error: "โมเดลนี้รับรูปแนบไม่ได้ กรุณาเลือกโมเดลแก้ภาพ" });
  }
  // VRAM pre-check removed (see /api/generate-image): admission is
  // unconditional once models resolve.
  if (!(await comfy.ensure())) {
    recordEvent("generate-batch", "ComfyUI backend could not start", { presetId: id });
    cleanup(files);
    return res.status(503).json({ error: "ComfyUI จากโค้ด AI Playground ไม่สามารถสตาร์ทได้" });
  }
  let job;
  try {
    job = jobs.createJob({
      fullBodyPath: "generated-batch", heightCm: 10, engine: "mock",
      kind: "batch",
      preset: preset.id,
      params: { ...params, ...imageParams(preset.id, params) },
    });
  } catch (err) {
    cleanup(files);
    return res.status(400).json({ error: err.message });
  }
  // Move ordered sources into data/<jobId>/; units reference them by index.
  try {
    const jobDir = path.join(DATA_DIR, job.id);
    fs.mkdirSync(jobDir, { recursive: true });
    const units = files.map((file, index) => {
      const ext = path.extname(file.originalname || ".png").toLowerCase() || ".png";
      const dest = path.join(jobDir, `source-${index}${ext}`);
      fs.renameSync(file.path, dest);
      return { index, status: "queued", sourcePath: dest };
    });
    jobs.setUnits(job.id, units);
    cleanup(files.filter((f) => fs.existsSync(f.path) && f.path.startsWith(STAGING_DIR)));
  } catch (err) {
    cleanup(files);
    try { jobs.removeJob(job.id); } catch { /* ignore */ }
    return res.status(500).json({ error: "cannot stage batch images" });
  }
  const created = jobs.getJob(job.id);
  return res.status(201).json({
    id: created.id, status: "queued",
    units: (created.units || []).map((u) => ({ index: u.index, status: u.status })),
  });
});

// Image-to-image edit: upload a source photo, run a ComfyUI edit workflow,
// save the result like a normal generated image.
// Optional inpaint mask upload (second image) for presets whose workflow has a
// mask LoadImage (mask-consuming presets); existing single-image requests
// are unchanged. Field name "mask"; PC's second image input ("extra") is
// forwarded to it. Dual-reference outfit edit: an optional second `refImage`
// upload is staged next to the source and passed as params.refImage;
// buildWorkflow maps it onto the second non-mask LoadImage node.
app.post("/api/generate-edit", upload.fields([{ name: "fullBody", maxCount: 1 }, { name: "mask", maxCount: 1 }, { name: "refImage", maxCount: 1 }, { name: "sceneImage", maxCount: 1 }]), async (req, res) => {
  const id = req.body && req.body.presetId;
  const preset = id ? presetCatalog.get(id) : undefined;
  const fullBody = req.files && req.files.fullBody && req.files.fullBody[0];
  const maskFile = req.files && req.files.mask && req.files.mask[0];
  const refFile = req.files && req.files.refImage && req.files.refImage[0];
  const sceneFile = req.files && req.files.sceneImage && req.files.sceneImage[0];
  const staged = [fullBody, maskFile, refFile, sceneFile].filter(Boolean);
  if (!preset || !preset.workflow || preset.unsupported) {
    recordEvent("generate-edit", `unknown edit preset: ${id || ""}`, { presetId: id });
    cleanup(staged); return res.status(404).json({ error: "edit preset not found" });
  }
  if (!fullBody) { cleanup(staged); return res.status(400).json({ error: "source image required" }); }
  const missing = missingModels(preset).missing;
  if (missing.length) {
    recordEvent("generate-edit", `missing models: ${missing.map((m) => m.name).join(", ")}`, { presetId: id });
    cleanup(staged);
    return res.status(409).json({ error: "missing models", missing });
  }
  // VRAM pre-check removed (see /api/generate-image): admission is
  // unconditional once models resolve.
  if (!(await comfy.ensure())) {
    recordEvent("generate-edit", "ComfyUI backend could not start", { presetId: id });
    cleanup(staged); return res.status(503).json({ error: "ComfyUI ไม่สามารถสตาร์ทได้" });
  }
  const inputDir = path.join(DATA_DIR, "comfy", "input");
  fs.mkdirSync(inputDir, { recursive: true });
  let sourcePath;
  try {
    sourcePath = normalizeImage(fullBody);
  } catch (err) {
    cleanup(staged);
    return res.status(400).json({ error: err.message });
  }
  const ext = path.extname(sourcePath || ".png").toLowerCase() || ".png";
  const inputName = safeName("edit", "source" + ext);
  let params = {};
  try { params = JSON.parse(req.body.params || "{}"); } catch { /* empty */ }
  // Accept denoise both nested in params (PC form) and top-level body.denoise.
  if (req.body.denoise !== undefined && params.denoise === undefined) params.denoise = req.body.denoise;
  params = editParams(preset.id, params);
  try {
    fs.copyFileSync(sourcePath, path.join(inputDir, inputName));
  } catch (err) {
    cleanup(staged);
    return res.status(500).json({ error: "cannot stage source image" });
  }
  // Inpaint mask: staged separately; never overwrites the source. With no
  // mask upload on a mask-consuming preset, default to a full-BLACK mask at
  // source dims = repaint nothing, and default denoise to 0.6 (unless the
  // caller already gave a finite denoise, clamped above in editParams) so the
  // source latent is preserved — source-anchored img2img, not a full repaint.
  // An explicit mask upload keeps whatever denoise the caller gave (workflow
  // denoise 1 otherwise); white mask regions still repaint at full strength.
  let maskName = null;
  const hasMaskNode = Object.values(preset.workflow).some((n) =>
    n.class_type === "LoadImage" && /mask/i.test(String((n._meta && n._meta.title) || "")));
  if (maskFile) {
    let maskSrc;
    try { maskSrc = normalizeImage(maskFile); }
    catch (err) { cleanup(staged); return res.status(400).json({ error: err.message }); }
    const mext = path.extname(maskSrc || ".png").toLowerCase() || ".png";
    maskName = safeName("edit", "mask" + mext);
    try { fs.copyFileSync(maskSrc, path.join(inputDir, maskName)); }
    catch { cleanup(staged); return res.status(500).json({ error: "cannot stage mask image" }); }
  } else if (hasMaskNode) {
    maskName = safeName("edit", "mask.png");
    const maskPath = path.join(inputDir, maskName);
    try { ensureBlackMask(sourcePath, maskPath); }
    catch {
      // best-effort remove any partially written generated mask (not in `staged`)
      try { fs.rmSync(maskPath, { force: true }); } catch { /* ignore */ }
      cleanup(staged); return res.status(500).json({ error: "cannot generate default mask" });
    }
    // Safe chat default: only apply when the caller didn't already provide a
    // finite denoise (editParams already dropped non-finite + clamped 0.1-1).
    if (params.denoise === undefined || params.denoise === null || !Number.isFinite(Number(params.denoise))) {
      params.denoise = 0.6;
    }
  }
  // Second reference image (outfit edit): staged next to the source, never
  // overwrites it; flows via job.params.refImage into comfy.generate opts.
  // Absent on single-image requests — that path is unchanged.
  let refName = null;
  if (refFile) {
    let refSrc;
    try { refSrc = normalizeImage(refFile); }
    catch (err) { cleanup(staged); return res.status(400).json({ error: err.message }); }
    const rext = path.extname(refSrc || ".png").toLowerCase() || ".png";
    refName = safeName("edit", "refimage" + rext);
    try { fs.copyFileSync(refSrc, path.join(inputDir, refName)); }
    catch { cleanup(staged); return res.status(500).json({ error: "cannot stage reference image" }); }
  }
  // Third reference image (scene, two-people preset): staged like the ref and
  // passed as params.sceneImage; buildWorkflow maps it onto the third
  // non-mask LoadImage. Absent on 1-2 image requests — those paths unchanged.
  let sceneName = null;
  if (sceneFile) {
    let sceneSrc;
    try { sceneSrc = normalizeImage(sceneFile); }
    catch (err) { cleanup(staged); return res.status(400).json({ error: err.message }); }
    const sext = path.extname(sceneSrc || ".png").toLowerCase() || ".png";
    sceneName = safeName("edit", "scene" + sext);
    try { fs.copyFileSync(sceneSrc, path.join(inputDir, sceneName)); }
    catch { cleanup(staged); return res.status(500).json({ error: "cannot stage scene image" }); }
  }
  // Qwen-Image-2.1 reference edits break exactly at a 1024x1024 reference
  // (64x64 latent) on this XPU box (verified across denoise/steps/cache
  // variants); steer just that case to the verified-clean 768 budget.
  if (hasQwen21Node(preset)) {
    const dims = readImageDims(sourcePath);
    const safeRes = qwenSafeResolution(dims, params.resolution);
    if (safeRes === 768 && String(params.resolution ?? 1024) !== "768") {
      params.resolution = safeRes;
      recordEvent("generate-edit", "qwen 1024x1024 reference steered to 768", { presetId: id });
    }
  }
  cleanup(staged);
  let job;
  try {
    job = jobs.createJob({
      fullBodyPath: "edited-image", heightCm: 10, engine: "mock", kind: "edit",
      preset: preset.id, params: { ...params, inputImage: inputName, ...(maskName ? { maskImage: maskName } : {}), ...(refName ? { refImage: refName } : {}), ...(sceneName ? { sceneImage: sceneName } : {}) },
    });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
  const queued = withQueuedHint(jobs.getJob(job.id));
  return res.status(202).json({ id: queued.id, status: "queued", queue: queued.queue });
});

app.get("/api/jobs/:id/media", (req, res) => {
  if (!isValidId(req.params.id)) return res.status(400).json({ error: "invalid id" });
  const job = jobs.getJob(req.params.id);
  if (!job) return res.status(404).json({ error: "job not found" });
  const dir = jobs.jobDir(job.id);
  const found = fs.readdirSync(dir).find((f) => /^(image|video)\.(png|jpg|jpeg|gif|mp4|webm|mov)$/i.test(f));
  if (!found) return res.status(404).json({ error: "media not ready" });
  return res.sendFile(path.join(dir, found));
});

app.get("/api/jobs/:id/image", (req, res) => {
  if (!isValidId(req.params.id)) return res.status(400).json({ error: "invalid id" });
  const job = jobs.getJob(req.params.id);
  if (!job) return res.status(404).json({ error: "job not found" });
  // Batch per-unit fetch: ?index=N serves image-{N}.png. No index keeps the
  // exact legacy single behavior (image.png or 404).
  if (req.query && req.query.index !== undefined) {
    // Empty/whitespace-only index is not an index (?index= would Number() to
    // unit 0); refuse it like any other unknown unit.
    const raw = req.query.index;
    const n = (typeof raw === "string" && raw.trim() === "") ? NaN : Number(raw);
    const units = Array.isArray(job.units) ? job.units : [];
    if (!Number.isInteger(n) || n < 0 || n >= units.length) {
      return res.status(404).json({ error: "image not ready" });
    }
    const p = batchUnitPath(job.id, n);
    if (!fs.existsSync(p)) return res.status(404).json({ error: "image not ready" });
    return res.sendFile(p);
  }
  const p = path.join(jobs.jobDir(job.id), "image.png");
  if (!fs.existsSync(p)) return res.status(404).json({ error: "image not ready" });
  return res.sendFile(p);
});

// Staged source image for refresh-proof retry: the in-memory upload blob is
// gone after a reload, but the staged file persists server-side. Batch:
// ?index=N serves the unit's staged source from the job dir (containment
// checked). Single edit: no index serves params.inputImage from the shared
// ComfyUI input dir (basename + extension allowlist — never a path).
app.get("/api/jobs/:id/source", (req, res) => {
  if (!isValidId(req.params.id)) return res.status(400).json({ error: "invalid id" });
  const job = jobs.getJob(req.params.id);
  if (!job) return res.status(404).json({ error: "job not found" });
  const raw = req.query && req.query.index;
  if (raw !== undefined) {
    const n = (typeof raw === "string" && raw.trim() === "") ? NaN : Number(raw);
    const units = Array.isArray(job.units) ? job.units : [];
    if (!Number.isInteger(n) || n < 0 || n >= units.length) {
      return res.status(404).json({ error: "source not ready" });
    }
    const stored = String((units[n] || {}).sourcePath || "");
    const dir = path.resolve(jobs.jobDir(job.id));
    const resolved = path.resolve(stored);
    if (!stored || (resolved !== dir && !resolved.startsWith(dir + path.sep))) {
      return res.status(404).json({ error: "source not ready" });
    }
    if (!fs.existsSync(resolved)) return res.status(404).json({ error: "source not ready" });
    return res.sendFile(resolved);
  }
  if (job.kind !== "edit") return res.status(404).json({ error: "source not ready" });
  const name = path.basename(String((job.params || {}).inputImage || ""));
  if (!/^[A-Za-z0-9][\w\-. ]*\.(png|jpg|jpeg|webp|gif|heic|heif)$/i.test(name)) {
    return res.status(404).json({ error: "source not ready" });
  }
  const p = path.join(DATA_DIR, "comfy", "input", name);
  if (!fs.existsSync(p)) return res.status(404).json({ error: "source not ready" });
  return res.sendFile(p);
});

// Same name+type then name-only lookup as the requirements UI, but resolved
// against the catalog without list()'s side effects (list() can re-import a
// missing file from the HF cache just before we delete it).
function presetModelIds(preset) {
  const installed = modelCatalog.all();
  const ids = [];
  const skipped = [];
  const seen = new Set();
  for (const reqModel of preset.requiredModels || []) {
    if (reqModel.type === "openvino-image") {
      skipped.push({ name: reqModel.model, reason: "ไม่มีไฟล์ให้ลบ (openvino-image)" });
      continue;
    }
    const m = installed.find((x) => x.name === reqModel.model && x.type === reqModel.type) ||
      installed.find((x) => x.name === reqModel.model);
    if (!m) {
      skipped.push({ name: reqModel.model, reason: "ไม่พบใน catalog" });
      continue;
    }
    if (!seen.has(m.id)) {
      seen.add(m.id);
      ids.push(m.id);
    }
  }
  return { ids, skipped };
}

function sharedModelMap(ids) {
  const result = {};
  const presets = presetCatalog.all();
  for (const id of ids) {
    const m = modelCatalog.all().find((x) => x.id === id);
    if (!m) continue;
    const usedBy = presets
      .filter((p) => (p.requiredModels || []).some((r) => r.model === m.name))
      .map((p) => p.id);
    if (usedBy.length > 1) result[id] = usedBy;
  }
  return result;
}

function missingModels(preset, installedList) {
  const installed = installedList || modelCatalog.list();
  const missing = [];
  const seen = new Set();
  for (const reqModel of preset.requiredModels || []) {
    // OpenVINO repackagings have no downloadable file and are not used by
    // the ComfyUI workflows this web app runs.
    if (reqModel.type === "openvino-image") continue;
    const m = installed.find((x) => x.name === reqModel.model && x.type === reqModel.type) ||
      installed.find((x) => x.name === reqModel.model);
    if (m && !m.installed && !seen.has(m.id)) {
      seen.add(m.id);
      missing.push({ id: m.id, name: m.name, type: m.type, gb: m.gb || null });
    }
  }
  const totalGB = Math.round(missing.reduce((s, m) => s + (m.gb || 0), 0) * 10) / 10;
  return { presetId: preset.id, missing, totalGB };
}

// VRAM pre-check: a preset's VRAM cost is its required models' catalog sizes
// plus headroom for activations + ComfyUI overhead. Same name+type then
// name-only lookup as missingModels; openvino-image entries have no file.
const VRAM_HEADROOM_GB = 4;
const VRAM_BYTES_PER_GB = 1024 ** 3;

function estimateVramGB(preset) {
  const catalog = modelCatalog.all();
  let sum = 0;
  for (const reqModel of (preset && preset.requiredModels) || []) {
    if (reqModel.type === "openvino-image") continue;
    const m = catalog.find((x) => x.name === reqModel.model && x.type === reqModel.type) ||
      catalog.find((x) => x.name === reqModel.model);
    if (m && Number.isFinite(Number(m.gb))) sum += Number(m.gb);
  }
  return Math.round((sum + VRAM_HEADROOM_GB) * 10) / 10;
}

// Free XPU VRAM in GB from ComfyUI system_stats. Null when ComfyUI is down
// or the stats are unusable — callers fail OPEN (never gate on unknown).
async function vramFreeGB() {
  try {
    const stats = await comfy.systemStats();
    const d = stats && stats.devices && stats.devices[0];
    if (!d) return null;
    const bytes = Number(d.torch_vram_free ?? d.vram_free);
    if (!Number.isFinite(bytes) || bytes < 0) return null;
    return Math.round((bytes / VRAM_BYTES_PER_GB) * 10) / 10;
  } catch {
    return null;
  }
}

app.get("/api/presets/:id/requirements", (req, res) => {
  const preset = presetCatalog.get(req.params.id);
  if (!preset) return res.status(404).json({ error: "preset not found" });
  return res.json(missingModels(preset));
});

app.get("/api/presets", async (_req, res) => {
  // Additive `downloaded` flag per preset: true iff every required model
  // file is present (same missing-files logic as the requirements endpoint,
  // computed against one catalog snapshot for the whole response).
  // Presets with empty requiredModels (legacy node pipelines, nothing to
  // download) are NOT downloaded — nothing to download is not a downloaded
  // model, and showing the icon for them would be misleading.
  // Additive VRAM annotations: numeric `vramGB` cost per preset (sum-based,
  // conservative; drives the smart-picker default) and `fitsNow` against
  // current free XPU VRAM — null when stats are unavailable. The stats call
  // is best-effort and never 500s the catalog.
  const installed = modelCatalog.list();
  let freeGB = null;
  try {
    freeGB = await vramFreeGB();
  } catch {
    freeGB = null;
  }
  const presets = presetCatalog.all().map((preset) => {
    const downloaded = (preset.requiredModels || []).length > 0 &&
      missingModels(preset, installed).missing.length === 0;
    const vramGB = estimateVramGB(preset);
    return { ...preset, downloaded, vramGB, fitsNow: freeGB === null ? null : vramGB <= freeGB };
  });
  return res.json({ presets });
});

app.get("/api/presets/:id", (req, res) => {
  const p = presetCatalog.get(req.params.id);
  if (!p) return res.status(404).json({ error: "preset not found" });
  return res.json(p);
});

app.get("/api/logs", (_req, res) => {
  const pruned = jobLog.pruneJobLogs();
  return res.json({ jobs: listJobRecords(), events: jobLog.readEvents(), pruned });
});

app.get("/api/logs/:id/download", (req, res) => {
  const id = req.params.id;
  if (!isValidLogId(id)) {
    return res.status(400).json({ error: "invalid id" });
  }
  if (String(id).startsWith("event:")) {
    const event = jobLog.readEvents().find((e) => e.id === id);
    if (!event) return res.status(404).json({ error: "log not found" });
    const text = JSON.stringify(event, null, 2);
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="event-${id.replace(/[^A-Za-z0-9_-]/g, "_")}.log"`);
    return res.send(text);
  }
  const text = stripAnsi(jobLog.readJobLog(id));
  if (!text) return res.status(404).json({ error: "log not found" });
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="job-${id}.log"`);
  return res.send(text);
});

app.get("/api/logs/:id", (req, res) => {
  const id = req.params.id;
  if (!isValidLogId(id)) {
    return res.status(400).json({ error: "invalid id" });
  }
  if (String(id).startsWith("event:")) {
    const event = jobLog.readEvents().find((e) => e.id === id);
    if (!event) return res.status(404).json({ error: "log not found" });
    return res.json({ job: event, log: JSON.stringify(event, null, 2), comfyLog: null, error: null });
  }
  const job = listJobRecords().find((j) => j.id === id);
  if (!job) return res.status(404).json({ error: "log not found" });
  const raw = jobLog.readJobLog(id);
  return res.json({
    job,
    log: raw ? stripAnsi(raw) : "ไม่มี log.txt",
    comfyLog: comfyLogSlice(raw),
    error: raw ? null : "no log file",
  });
});

app.get("/api/models", (_req, res) => {
  const models = modelCatalog.list().map((m) => ({ ...m, cachePaths: modelCatalog.cachePaths(m) }));
  return res.json({ models, root: modelCatalog.PLAYGROUND_MODELS });
});

app.get("/api/models/:id/status", (req, res) => {
  const s = downloads.get(req.params.id);
  if (!s) return res.status(404).json({ error: "download not found" });
  return res.json(s);
});

// img2img strength: only a finite number passes through, clamped to 0.1–1.
function clampDenoise(value) {
  if (value === null || value === undefined || value === "") return undefined;
  const n = Number(value);
  if (!Number.isFinite(n)) return undefined;
  return Math.min(1, Math.max(0.1, n));
}

// Qwen-Image-2.1 uses a 4-step Lightning schedule at cfg 1. Legacy clients
// still send 20 steps / cfg 7, which builds an oversized graph and OOMs XPU.
// Other presets keep their workflow steps/cfg: turbo models are designed for
// few steps at cfg 1, and forcing 20 steps/cfg 7 makes them slow and mushy.
// NOTE: only "qwen-image-21" is force-corrected. The BF16 preset
// "qwen-image-21-bf16" is NOT added to the Lightning 4/1 case: it has no
// Lightning LoRA and runs the official Comfy-Org template (25 steps / cfg 1 /
// euler / simple); body steps/cfg pass through as a generic preset and the
// workflow template defaults rule when absent.
// Server mirror of the chat client's workflowHasLoadImage: a preset consumes
// a per-unit source image when its workflow has a LoadImage node (the
// generate-edit route uses the same rule for its inpaint mask default).
// Pixel dimensions of a staged PNG/JPEG (no deps: IHDR + JPEG SOF scan).
// Null when unknown — callers fail open (never touch the request).
function readImageDims(filePath) {
  try {
    const b = fs.readFileSync(filePath);
    if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) {
      return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
    }
    if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
      let i = 2;
      while (i + 8 < b.length) {
        if (b[i] !== 0xff) break;
        const m = b[i + 1];
        const sof = (m >= 0xc0 && m <= 0xc3) || (m >= 0xc5 && m <= 0xc7) || (m >= 0xc9 && m <= 0xcb) || (m >= 0xcd && m <= 0xcf);
        const len = b.readUInt16BE(i + 2);
        if (!Number.isFinite(len) || len < 2) break;
        if (sof) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) };
        i += 2 + len;
      }
    }
  } catch { /* unknown dims */ }
  return null;
}

// Qwen-Image-2.1 reference size for a (w,h) source at a pixel budget — the
// same math as comfy_extras/nodes_qwen.py (ratio-preserving, 32px grid).
// Exported for tests; the generate routes use qwenSafeResolution below.
function qwenReferenceDims(sourceW, sourceH, budget) {
  const ratio = Number(sourceW) / Number(sourceH);
  if (!Number.isFinite(ratio) || ratio <= 0 || !Number.isFinite(Number(budget)) || Number(budget) <= 0) return null;
  return {
    w: Math.max(32, Math.round(Math.sqrt(Number(budget) * Number(budget) * ratio) / 32) * 32),
    h: Math.max(32, Math.round(Math.sqrt(Number(budget) * Number(budget) / ratio) / 32) * 32),
  };
}

function qwenBudgetForResolution(resolution) {
  const parts = String(resolution ?? "").split("x").map((s) => Number(String(s).trim()));
  const allowed = new Set([512, 768, 1024, 1536]);
  if (parts.length === 2 && allowed.has(parts[0]) && allowed.has(parts[1])) {
    return Math.round(Math.sqrt(parts[0] * parts[1]) / 32) * 32;
  }
  if (parts.length === 1 && allowed.has(parts[0])) return parts[0];
  return 1024;
}

function hasQwen21Node(preset) {
  const workflow = preset && preset.workflow && typeof preset.workflow === "object" ? preset.workflow : {};
  return Object.values(workflow).some((n) => n && n.class_type === "TextEncodeQwenImage21");
}

// Qwen-Image-2.1 reference edits break exactly at a 1024x1024 reference
// (64x64 latent) on this XPU box — verified across denoise/steps/cache
// variants, while every other size is clean (and the VAE roundtrips fine).
// Steer just that degenerate case to the verified-clean 768 budget; the
// resolution param is only a pixel budget for the Qwen node.
function qwenSafeResolution(sourceDims, resolution) {
  if (!sourceDims || !Number.isFinite(Number(sourceDims.w)) || !Number.isFinite(Number(sourceDims.h))) return resolution;
  const budget = qwenBudgetForResolution(resolution === undefined || resolution === null || resolution === "" ? 1024 : resolution);
  const d = qwenReferenceDims(Number(sourceDims.w), Number(sourceDims.h), budget);
  if (d && d.w === 1024 && d.h === 1024) return 768;
  return resolution;
}

function hasLoadImage(preset) {
  const workflow = preset && preset.workflow && typeof preset.workflow === "object" ? preset.workflow : {};
  return Object.values(workflow).some((node) => node && node.class_type === "LoadImage");
}

function imageParams(presetId, body = {}) {
  const prompt = String(body.prompt || "");
  if (presetId === "qwen-image-21") return { prompt, steps: 4, cfg: 1 };
  const out = { prompt };
  if (body.steps !== undefined) out.steps = body.steps;
  if (body.cfg !== undefined) out.cfg = body.cfg;
  const denoise = clampDenoise(body.denoise);
  if (denoise !== undefined) out.denoise = denoise;
  return out;
}

function editParams(presetId, params = {}) {
  // Qwen edit prompts must reference the image explicitly (<image1>), and the
  // base 25-step model needs cfg > 1 or short instructions are ignored.
  const withRef = (p) => {
    const text = String(p || "");
    if (!text) return "<image1>";
    return text.includes("<image1>") ? text : text + " <image1>";
  };
  // Users may pick CFG 1 (standard) or 2.5 (stronger instruction following);
  // anything else falls back to the preset default.
  const pickCfg = (fallback) => {
    const n = Number(params.cfg);
    return n === 1 || n === 2.5 ? n : fallback;
  };
  // Base (non-Lightning) edit models tolerate a user-chosen step count;
  // default 25, honor any positive finite choice (clamped to a sane range).
  // Lightning 4-step presets stay pinned (trained step count; off-count
  // sampling degrades and risks XPU OOM).
  const pickSteps = (fallback) => {
    const n = Number(params.steps);
    if (!Number.isFinite(n) || n <= 0) return fallback;
    return Math.min(100, Math.max(1, Math.floor(n)));
  };
  if (presetId === "qwen-image-21-edit") return { ...params, prompt: withRef(params.prompt), steps: 4, cfg: pickCfg(1) };
  if (presetId === "qwen-image-21-edit-25") return { ...params, prompt: withRef(params.prompt), steps: pickSteps(25), cfg: pickCfg(1) };
  // Qwen-Image-2.1 BF16 edit (official Comfy-Org template
  // image_qwen_image_2_1_image_edit.json): template cfg 1 / 25 steps / euler /
  // simple. NO forcing (unlike edit-25 no pickCfg 1|2.5, no steps pin): body
  // steps/cfg pass through; workflow template defaults rule when absent.
  // Same TextEncodeQwenImage21 edit flow as edit-25, so mirror the withRef
  // <image1> handling. Chat (public/chat.js isQwenEdit) deliberately does NOT
  // include this id, so chat sends no cfg 1/2.5 override; template cfg 1 holds.
  if (presetId === "qwen-image-21-edit-bf16") return { ...params, prompt: withRef(params.prompt) };
  // Outfit swap (dual reference + Outfit Swap Consistency LoRA, ported from
  // AusBoss's Qwen 2.1 workflow): the author's fixed template keeps the first
  // photo's identity/pose/background and only replaces the clothes. The user's
  // text is the outfit description; empty falls back to the second image.
  // Idempotent (includes-check): the retry path re-applies to stored params.
  const OUTFIT_TEMPLATE = (outfit) =>
    `Dress the person in image 1 in ${outfit}. Keep their face, hair, hands, pose and the background exactly the same. Replace everything they wear.`;
  const withOutfitSwap = (p) => {
    const text = String(p || "").trim();
    if (text.startsWith("Dress the person in image 1 in ") && text.includes("Replace everything they wear.")) return text;
    return OUTFIT_TEMPLATE(text || "the outfit shown in image 2");
  };
  if (presetId === "qwen-image-21-outfit-edit") {
    return { ...params, prompt: withOutfitSwap(params.prompt), steps: pickSteps(25), cfg: pickCfg(1) };
  }
  // Two people in one scene: both uploaded photos are subjects to keep. The
  // user's text leads; the fixed tail pins "both present, in one scene" so a
  // bare prompt cannot silently drop one person. Idempotent for retries.
  const TWO_PEOPLE_GUARD = "Show both people together in one scene: the person from image 1 and the person from image 2. " +
    "Keep each person's face and appearance. Use image 3 as the background when provided.";
  const withTwoPeople = (p) => {
    let text = String(p || "").trim();
    if (!text) text = "Put both people in one scene.";
    if (!text.includes("<image1>")) text += " <image1>";
    if (!text.includes("<image2>")) text += " <image2>";
    return text.includes(TWO_PEOPLE_GUARD) ? text : text + " " + TWO_PEOPLE_GUARD;
  };
  if (presetId === "qwen-image-21-two-people") {
    return { ...params, prompt: withTwoPeople(params.prompt), steps: pickSteps(25), cfg: pickCfg(1) };
  }
  // Qwen-Image-Edit-Rapid-AIO v23 NVFP4: author guidance CFG 1, 4-step Rapid;
  // cfg 1 or 2.5 selectable, default 1; EditPlus takes images as separate
  // inputs so NO <image1> prompt suffix is added. No vividness wiring.
  if (presetId === "qwen-image-21-edit-rapid-nvfp4") return { ...params, steps: 4, cfg: pickCfg(1) };
  // Generic img2img presets: clamp denoise; drop it when non-finite.
  const out = { ...params };
  const denoise = clampDenoise(params.denoise);
  if (denoise === undefined) delete out.denoise;
  else out.denoise = denoise;
  return out;
}

// Runs one queued image/edit job. The dispatcher calls this only while it is
// the single active job, so ComfyUI never receives two workflows at once.
async function runImageJob(job, preset = presetCatalog.get(job.preset), params = job.params || {}, kind = job.kind) {
  if (!preset || !preset.workflow) {
    cancelledJobIds.delete(job.id);
    jobs.setStatus(job.id, "failed", `preset has no image workflow: ${job.preset || ""}`);
    jobLog.endJobLog(job.id, false);
    return jobs.getJob(job.id);
  }
  jobLog.beginJobLog(job.id, {
    preset: preset.id, prompt: params.prompt, resolution: params.resolution, engine: "xpu",
  });
  try {
    // Cancelled while queued but picked up anyway (dispatcher race): never
    // submit the workflow.
    if (cancelledJobIds.has(job.id)) {
      jobs.setStatus(job.id, "failed", CANCEL_TEXT);
      jobLog.logJob(job.id, "ERROR: " + CANCEL_TEXT);
      jobLog.endJobLog(job.id, false);
      return jobs.getJob(job.id);
    }
    const out = await comfy.generate(preset, {
      ...params, jobId: job.id,
      isCancelled: () => cancelledJobIds.has(job.id),
    },
      (msg) => jobs.setStatus(job.id, "running", msg));
    // Cancelled mid-flight but ComfyUI still produced output: the user
    // asked to stop, so settle failed instead of saving a done image.
    if (cancelledJobIds.has(job.id)) {
      jobs.setStatus(job.id, "failed", CANCEL_TEXT);
      jobLog.logJob(job.id, "ERROR: " + CANCEL_TEXT);
      jobLog.endJobLog(job.id, false);
      return jobs.getJob(job.id);
    }
    const video = kind !== "edit" && /\.(mp4|webm|gif|mov)$/i.test(out.filename);
    const outPath = path.join(jobs.jobDir(job.id),
      video ? "video." + out.filename.split(".").pop() : "image.png");
    fs.mkdirSync(jobs.jobDir(job.id), { recursive: true });
    fs.writeFileSync(outPath, out.buffer);
    jobs.setStatus(job.id, "done", `image saved: ${out.filename}`);
    jobLog.endJobLog(job.id, true);
  } catch (err) {
    // A cancelled job reports the cancel text, never the interrupt/ComfyUI
    // error that the interruption produced.
    const msg = cancelledJobIds.has(job.id) ? CANCEL_TEXT : String(err && err.message ? err.message : err);
    jobs.setStatus(job.id, "failed", msg);
    jobLog.logJob(job.id, "ERROR: " + msg);
    jobLog.endJobLog(job.id, false);
  } finally {
    cancelledJobIds.delete(job.id);
  }
  return jobs.getJob(job.id);
}

// Batch per-unit output file (inside the job dir). Bare image.png is never
// written for batch jobs, so GET .../image without ?index= keeps legacy
// single behavior (404 until a single job writes it).
function batchUnitPath(jobId, index) {
  return path.join(jobs.jobDir(jobId), `image-${index}.png`);
}

// Runs exactly one batch unit: stage its source image (edit-style, only when
// the workflow consumes one), call the same comfy.generate path as single
// jobs, save image-{index}.png, patch that unit only. Returns the unit.
// Throws on failure after marking the unit failed (caller decides abort).
async function runBatchUnit(job, preset, baseParams, index) {
  const fresh = jobs.getJob(job.id);
  const units = Array.isArray(fresh.units) ? fresh.units.slice() : [];
  const unit = units[index] || { index, status: "queued" };
  const total = units.length;
  const setUnit = (patch) => {
    const current = (jobs.getJob(job.id).units || []).slice();
    current[index] = { ...current[index], index, ...patch };
    return jobs.setUnits(job.id, current);
  };
  if (cancelledJobIds.has(job.id)) {
    setUnit({ status: "failed", error: CANCEL_TEXT });
    throw new Error(CANCEL_TEXT);
  }
  setUnit({ status: "running", error: "" });
  const inputDir = path.join(DATA_DIR, "comfy", "input");
  let unitParams = { ...baseParams };
  try {
    // Per-unit source staging mirrors /api/generate-edit: normalize (HEIC),
    // copy into the ComfyUI input dir, pass inputImage only when the workflow
    // consumes a source image (same rule as the chat uploadGen branch).
    if (unit.sourcePath && hasLoadImage(preset)) {
      fs.mkdirSync(inputDir, { recursive: true });
      const staged = { path: unit.sourcePath, originalname: path.basename(unit.sourcePath) };
      const sourcePath = normalizeImage(staged);
      const ext = path.extname(sourcePath || ".png").toLowerCase() || ".png";
      const inputName = safeName("edit", `batch${index}-source` + ext);
      fs.copyFileSync(sourcePath, path.join(inputDir, inputName));
      if (sourcePath !== unit.sourcePath && sourcePath !== staged.path) {
        try { fs.rmSync(sourcePath, { force: true }); } catch { /* converted copy only */ }
      }
      unitParams.inputImage = inputName;
    }
    // No-mask default mirrors /api/generate-edit on mask-consuming presets:
    // full-BLACK mask at source dims + denoise 0.6 keeps the source anchored.
    const workflow = preset && preset.workflow && typeof preset.workflow === "object" ? preset.workflow : {};
    const hasMaskNode = Object.values(workflow).some((n) =>
      n.class_type === "LoadImage" && /mask/i.test(String((n._meta && n._meta.title) || "")));
    if (hasMaskNode) {
      const maskName = safeName("edit", `batch${index}-mask.png`);
      const maskPath = path.join(inputDir, maskName);
      const anchor = unit.sourcePath && fs.existsSync(unit.sourcePath) ? unit.sourcePath : null;
      if (anchor) {
        fs.mkdirSync(inputDir, { recursive: true });
        ensureBlackMask(anchor, maskPath);
        unitParams.maskImage = maskName;
      }
      if (unitParams.denoise === undefined || unitParams.denoise === null ||
        !Number.isFinite(Number(unitParams.denoise))) {
        unitParams.denoise = 0.6;
      }
    }
    // Qwen-Image-2.1 64x64-latent steering (see /api/generate-edit): the
    // staged unit source decides the reference size.
    if (preset.category === "edit-images" && hasQwen21Node(preset)) {
      const anchor = unit.sourcePath && fs.existsSync(unit.sourcePath) ? unit.sourcePath : null;
      const safeRes = qwenSafeResolution(anchor ? readImageDims(anchor) : null, unitParams.resolution);
      if (safeRes === 768 && String(unitParams.resolution ?? 1024) !== "768") {
        unitParams.resolution = safeRes;
        try { jobLog.logJob(job.id, `unit ${index}: qwen 1024x1024 reference steered to 768`); } catch (_) { /* best effort */ }
      }
    }
    // Same merge as the single routes (spread raw params, then overlay the
    // normalized ones) so resolution/sessionId survive into the workflow.
    unitParams = preset.category === "edit-images"
      ? { ...unitParams, ...editParams(preset.id, unitParams) }
      : { ...unitParams, ...imageParams(preset.id, unitParams) };
    const out = await comfy.generate(preset, {
      ...unitParams, jobId: job.id,
      isCancelled: () => cancelledJobIds.has(job.id),
    }, (msg) => jobs.setStatus(job.id, "running", msg));
    if (cancelledJobIds.has(job.id)) {
      setUnit({ status: "failed", error: CANCEL_TEXT });
      throw new Error(CANCEL_TEXT);
    }
    const outPath = batchUnitPath(job.id, index);
    fs.mkdirSync(jobs.jobDir(job.id), { recursive: true });
    fs.writeFileSync(outPath, out.buffer);
    jobLog.logJob(job.id, `unit ${index} saved: ${out.filename}`);
    setUnit({ status: "done", imageUrl: `/api/jobs/${job.id}/image?index=${index}`, error: "" });
    jobs.setStatus(job.id, "running", `รูปที่ ${index + 1}/${total} เสร็จแล้ว`);
    return (jobs.getJob(job.id).units || [])[index];
  } catch (err) {
    const msg = cancelledJobIds.has(job.id) ? CANCEL_TEXT : String(err && err.message ? err.message : err);
    setUnit({ status: "failed", error: msg });
    throw new Error(msg);
  }
}

// Runs one queued batch job: serial per-unit loop through runBatchUnit. A
// failed unit aborts the loop with that unit marked failed; later units stay
// queued, resumable via POST /api/jobs/:id/retry. The dispatcher calls this
// only while it is the single active job, so ComfyUI never gets two prompts.
async function runBatchJob(job, preset = presetCatalog.get(job.preset), params = job.params || {}) {
  if (!preset || !preset.workflow || preset.unsupported) {
    cancelledJobIds.delete(job.id);
    jobs.setStatus(job.id, "failed", `preset has no image workflow: ${job.preset || ""}`);
    jobLog.endJobLog(job.id, false);
    return jobs.getJob(job.id);
  }
  jobLog.beginJobLog(job.id, {
    preset: preset.id, prompt: params.prompt, resolution: params.resolution, engine: "xpu",
    batch: true, units: (job.units || []).length,
  });
  try {
    if (cancelledJobIds.has(job.id)) {
      jobs.setStatus(job.id, "failed", CANCEL_TEXT);
      jobLog.logJob(job.id, "ERROR: " + CANCEL_TEXT);
      jobLog.endJobLog(job.id, false);
      return jobs.getJob(job.id);
    }
    const total = (job.units || []).length;
    for (let index = 0; index < total; index++) {
      // Re-queued retries re-enter here with some units already done: keep
      // finished units, never regenerate them.
      const known = (((jobs.getJob(job.id) || {}).units) || [])[index];
      if (known && known.status === "done") continue;
      jobs.setStatus(job.id, "running", `รูปที่ ${index + 1}/${total} กำลังสร้าง...`);
      try {
        await runBatchUnit(job, preset, params, index);
      } catch (err) {
        const msg = String(err && err.message ? err.message : err);
        jobLog.logJob(job.id, `ERROR unit ${index}: ${msg}`);
        break;   // abort: later units stay queued, resumable via retry
      }
      if (cancelledJobIds.has(job.id)) break;
    }
    if (cancelledJobIds.has(job.id)) {
      jobs.setStatus(job.id, "failed", CANCEL_TEXT);
      jobLog.logJob(job.id, "ERROR: " + CANCEL_TEXT);
      jobLog.endJobLog(job.id, false);
      return jobs.getJob(job.id);
    }
    const end = jobs.getJob(job.id);
    const units = Array.isArray(end.units) ? end.units : [];
    if (units.length && units.every((u) => u && u.status === "done")) {
      jobs.setStatus(job.id, "done", `batch done: ${units.length} images`);
      jobLog.endJobLog(job.id, true);
    } else {
      const failedUnit = units.find((u) => u && u.status === "failed");
      jobs.setStatus(job.id, "failed",
        (failedUnit && failedUnit.error) || "บางรูปสร้างไม่สำเร็จ ลองอีกครั้งเฉพาะรูปที่พลาดได้");
      jobLog.endJobLog(job.id, false);
    }
  } catch (err) {
    const msg = cancelledJobIds.has(job.id) ? CANCEL_TEXT : String(err && err.message ? err.message : err);
    jobs.setStatus(job.id, "failed", msg);
    jobLog.logJob(job.id, "ERROR: " + msg);
    jobLog.endJobLog(job.id, false);
  } finally {
    cancelledJobIds.delete(job.id);
  }
  return jobs.getJob(job.id);
}

function diskFreeBytes() {
  try {
    const s = fs.statfsSync(ROOT);
    return s.bavail * s.bsize;
  } catch { return null; }
}

app.post("/api/models/delete", (req, res) => {
  const body = req.body || {};
  const catalog = modelCatalog.all();
  let entries = [];
  const skipped = [];
  if (typeof body.id === "string" && body.id) {
    const entry = catalog.find((m) => m.id === body.id);
    if (!entry) {
      recordEvent("model-delete", `unknown model id: ${body.id}`, { modelId: body.id });
      return res.status(404).json({ error: "unknown model id" });
    }
    entries = [entry];
  } else if (typeof body.presetId === "string" && body.presetId) {
    const preset = presetCatalog.get(body.presetId);
    if (!preset) {
      recordEvent("model-delete", `unknown preset: ${body.presetId}`, { presetId: body.presetId });
      return res.status(404).json({ error: "preset not found" });
    }
    const resolved = presetModelIds(preset);
    entries = resolved.ids.map((id) => catalog.find((m) => m.id === id)).filter(Boolean);
    skipped.push(...resolved.skipped);
  } else {
    return res.status(400).json({ error: "id or presetId is required" });
  }

  const freeBefore = diskFreeBytes();
  const deleted = [];
  const seen = new Set();
  let freedBytes = 0;
  for (const entry of entries) {
    if (!entry.filename) {
      skipped.push({ id: entry.id, name: entry.name, reason: "ไม่มีไฟล์ให้ลบ (openvino-image)" });
      continue;
    }
    // Every path comes from the catalog — never from client-supplied text.
    const installed = modelCatalog.installedPath(entry);
    const cache = modelCatalog.cachePaths(entry);
    if (!cache.blob && !cache.snapshot) {
      skipped.push({ id: entry.id, name: entry.name, reason: "ไม่พบ HF cache" });
    }
    const targets = [
      { path: installed, kind: "installed" },
      ...(cache.blob ? [{ path: cache.blob, kind: "HF blob" }] : []),
      ...(cache.snapshot ? [{ path: cache.snapshot, kind: "HF snapshot" }] : []),
    ];
    let installedRemoved = false;
    for (const target of targets) {
      let st;
      try { st = fs.statSync(target.path); } catch { continue; }
      // Hardlinked installed file + cache blob are one physical file.
      const key = `${st.dev}:${st.ino}`;
      if (st.isFile() && !seen.has(key)) {
        seen.add(key);
        freedBytes += st.size;
      }
      try {
        fs.rmSync(target.path, { force: true });
        if (target.kind === "installed" && !fs.existsSync(target.path)) installedRemoved = true;
      } catch {
        skipped.push({ id: entry.id, name: entry.name, reason: `ลบไม่ได้: ${target.kind}` });
      }
    }
    // Never claim success or forget download state when the real file survived.
    if (!installedRemoved) {
      recordEvent("model-delete", `could not delete ${entry.name}`, { modelId: entry.id, status: "failed" });
      continue;
    }
    downloads.forget(entry.id);
    deleted.push({
      id: entry.id, name: entry.name, gb: entry.gb || null, path: installed,
      cachePaths: [cache.blob, cache.snapshot].filter(Boolean),
    });
    recordEvent("model-delete", `deleted ${entry.name}`, {
      modelId: entry.id, presetId: body.presetId, status: "done",
    });
  }
  const freeAfter = diskFreeBytes();
  const result = {
    deleted, skipped, shared: sharedModelMap(deleted.map((d) => d.id)),
    freedBytes, freeBefore, freeAfter,
  };
  if (body.presetId && deleted.length) {
    recordEvent("model-delete", `deleted preset ${body.presetId} models`, { presetId: body.presetId, status: "done" });
  }
  return res.json(result);
});

function startDownload(m) {
  if (!m || m.installed || activeDownloads.has(m.id)) return null;
  fs.mkdirSync(path.dirname(m.localPath), { recursive: true });
  activeDownloads.add(m.id);
  downloads.start(m.id, {
    name: m.name, repoId: m.repoId, filename: m.filename,
    localPath: m.localPath, gb: m.gb || null,
  });
  const child = spawn(process.env.MODEL_PYTHON || process.env.PYTHON || "python", [
    path.join(ROOT, "worker", "fast_download.py"),
    "--repo-id", m.repoId, "--filename", m.filename, "--out", m.localPath,
    "--parts", String(Number(process.env.DOWNLOAD_PARTS || 16)),
  ], { cwd: ROOT, windowsHide: true });
  const consume = (d) => {
    const s = String(d);
    downloads.log(m.id, s);
    const pct = s.match(/(\d{1,3})%/);
    const speed = s.match(/([\d.]+)\s*(MB|KB|GB)\/s/i);
    if (pct || speed) downloads.progress(m.id, pct ? Number(pct[1]) : undefined, speed ? speed[0] : undefined);
  };
  child.stdout.on("data", consume);
  child.stderr.on("data", consume);
  child.on("error", (e) => {
    activeDownloads.delete(m.id);
    downloads.log(m.id, String(e));
    downloads.done(m.id, false);
    recordEvent("model-download", `download error: ${String(e && e.message ? e.message : e)}`, { modelId: m.id });
  });
  child.on("close", (code) => {
    activeDownloads.delete(m.id);
    if (code === 3) {
      // Another session owns the lock; leave its status/progress untouched.
      downloads.log(m.id, "another downloader is active; kept existing status");
      return;
    }
    if (code === 0 && fs.existsSync(m.localPath)) {
      downloads.progress(m.id, 100);
      downloads.done(m.id, true);
      recordEvent("model-download", `downloaded ${m.name}`, { modelId: m.id, status: "done" });
    } else {
      downloads.done(m.id, false);
      recordEvent("model-download", `download failed: ${m.name} (exit ${code})`, { modelId: m.id });
    }
  });
  return child;
}

function resumeDownloads() {
  for (const s of downloads.pending()) {
    if (fs.existsSync(s.localPath)) { downloads.progress(s.id, 100); downloads.done(s.id, true); continue; }
    const m = modelCatalog.get(s.id);
    if (m) startDownload(m);
  }
}

app.post("/api/models/download", (req, res) => {
  const id = req.body && req.body.id;
  const m = id ? modelCatalog.get(id) : undefined;
  if (!m) {
    recordEvent("model-download", `unknown model id: ${id || ""}`, { modelId: id });
    return res.status(404).json({ error: "unknown model id" });
  }
  if (m.installed) return res.status(200).json({ id: m.id, status: "done", alreadyInstalled: true });
  const existing = downloads.get(m.id);
  if (activeDownloads.has(m.id) || (existing && existing.status === "running")) {
    return res.status(202).json({ id: m.id, status: "running" });
  }
  startDownload(m);
  return res.status(202).json({ id: m.id, status: "running", path: m.localPath });
});

// CPU % from successive os.cpus() snapshots (sampled on each metrics request).
let cpuPrev = os.cpus().map((c) => c.times);
function cpuPercent() {
  const cur = os.cpus().map((c) => c.times);
  let idle = 0;
  let used = 0;
  for (let i = 0; i < cur.length; i++) {
    const a = cpuPrev[i] || {};
    const b = cur[i];
    idle += Math.max(0, (b.idle || 0) - (a.idle || 0));
    used += Math.max(0,
      ((b.user || 0) + (b.nice || 0) + (b.sys || 0) + (b.irq || 0)) -
      ((a.user || 0) + (a.nice || 0) + (a.sys || 0) + (a.irq || 0)));
  }
  cpuPrev = cur;
  const total = idle + used;
  return total > 0 ? Math.round((used * 1000) / total) / 10 : 0;
}

app.get("/api/metrics", async (_req, res) => {
  const total = os.totalmem();
  const free = os.freemem();
  const out = {
    cpu: cpuPercent(),
    mem: { total, free, usedPct: Math.round(((total - free) * 1000) / total) / 10 },
    gpu: null,
    ts: Date.now(),
  };
  const stats = await comfy.systemStats();
  const d = stats && stats.devices && stats.devices[0];
  if (d) {
    const vramTotal = Number(d.torch_vram_total || d.vram_total || 0);
    const vramFree = Number(d.torch_vram_free ?? d.vram_free ?? 0);
    out.gpu = {
      name: d.name || "",
      total: vramTotal,
      free: vramFree,
      usedPct: vramTotal ? Math.round(((vramTotal - vramFree) * 1000) / vramTotal) / 10 : 0,
    };
  }
  return res.json(out);
});

app.get("/api/comfy/progress", (_req, res) => res.json(comfy.progress() || {}));

app.post("/api/comfy/stop", async (_req, res) => {
  try {
    return res.json(await comfy.stopGeneration());
  } catch (err) {
    return res.status(500).json({ error: String(err && err.message ? err.message : err) });
  }
});

// Low-VRAM mode (off by default; user-pickable at runtime). Applies on the
// next ComfyUI (re)start since launch args are fixed at spawn: when idle the
// switch stops ComfyUI so the next job boots with the new mode; while a job
// runs the switch is refused (409) rather than killing active work.
app.get("/api/comfy/mode", (_req, res) => res.json({ lowVram: comfy.isLowVram() }));

// Crash watchdog: sliding 1h crash count from comfy.crashStats(); degraded
// when 3+ crashes landed in the window. `up` is best-effort and never
// throws (a dead backend reports up:false, not 500).
app.get("/api/comfy/health", async (_req, res) => {
  let up = false;
  try {
    up = await comfy.alive();
  } catch {
    up = false;
  }
  let lowVram = false;
  try {
    lowVram = comfy.isLowVram();
  } catch {
    lowVram = false;
  }
  let crashesLastHour = 0;
  try {
    crashesLastHour = Number(comfy.crashStats().count) || 0;
  } catch {
    crashesLastHour = 0;
  }
  return res.json({ up, lowVram, degraded: crashesLastHour >= 3, crashesLastHour });
});

app.post("/api/comfy/mode", async (req, res) => {
  const want = !!(req.body && req.body.lowVram);
  try {
    if (Number(jobs.queueStats().running) > 0) {
      return res.status(409).json({ error: "มีงานกำลังรันอยู่ เปลี่ยนโหมดตอนว่าง", lowVram: comfy.isLowVram() });
    }
  } catch (err) {
    return res.status(500).json({ error: String(err && err.message ? err.message : err) });
  }
  const lowVram = comfy.setLowVram(want);
  // Tear down every ComfyUI on our port (own child plus stale listeners from
  // previous server processes that keep the port AND their old launch flags);
  // the next job boots fresh with the new flags. Safe while idle:
  // queued-but-not-started jobs simply wait for ensure().
  let restarted = false;
  try {
    restarted = !!(await comfy.stopAllComfy());
  } catch {
    restarted = false;
  }
  return res.json({ lowVram, restarted });
});

// รายการงานทั้งหมด เรียงตาม createdAt เก่าสุดก่อน (รูปแบบเดียวกับ GET
// /api/jobs/:id ต่อชิ้น: job object + queue hint จาก queueStats snapshot เดียว)
// ?sessionId=<id> คืนเฉพาะงานที่ params.sessionId ตรง (chat แนบ sessionId
// ไว้ใน params ตอนสร้างงาน) — ใช้ heal ฟองแชทที่ jobId หายตอนสลับห้อง
// ต้องประกาศก่อน /api/jobs/:id ไม่งั้น "queue" จะถูกตีเป็น job id เช่นกัน
app.get("/api/jobs", (req, res) => {
  const stats = jobs.queueStats();
  let list = jobs.listJobs();
  if (req.query && Object.prototype.hasOwnProperty.call(req.query, "sessionId")) {
    const sessionId = String(req.query.sessionId || "");
    list = sessionId
      ? list.filter((job) => job && job.params && String(job.params.sessionId || "") === sessionId)
      : [];
  }
  return res.json(list.map((job) => {
    const out = Object.assign({}, job, { queue: queueHintFor(job, stats) });
    if (job.status === "queued") out.hint = QUEUED_HINT;
    return out;
  }));
});

// คิวปัจจุบัน: ids ของงาน queued เรียงตาม position (createdAt เก่าสุดก่อน)
// ต้องประกาศก่อน /api/jobs/:id ไม่งั้น "queue" จะถูกตีเป็น job id
app.get("/api/jobs/queue", (_req, res) => {
  const stats = jobs.queueStats();
  const ids = Object.entries(stats.positionById)
    .sort((a, b) => a[1] - b[1])
    .map(([id]) => id);
  return res.json({ queued: stats.queued, running: stats.running, ids });
});

app.get("/api/jobs/:id", (req, res) => {
  if (!isValidId(req.params.id)) return res.status(400).json({ error: "invalid id" });
  const job = jobs.getJob(req.params.id);
  if (!job) return res.status(404).json({ error: "job not found" });
  return res.json(withQueuedHint(job));
});

// Cancel a queued/running job from the chat generating bubble. Settled
// (done/failed) jobs are returned unchanged — idempotent, never resurrects
// or deletes files. Queued jobs fail immediately (the dispatcher only ever
// takes queued jobs, so a failed job is never picked up); running jobs are
// interrupted out-of-band and settle failed with the cancel text via
// runImageJob. Response shape mirrors GET /api/jobs/:id.
app.post("/api/jobs/:id/cancel", async (req, res) => {
  if (!isValidId(req.params.id)) return res.status(400).json({ error: "invalid id" });
  const job = jobs.getJob(req.params.id);
  if (!job) return res.status(404).json({ error: "job not found" });
  if (job.status === "queued") {
    jobs.setStatus(job.id, "failed", CANCEL_TEXT);
    return res.json(withQueuedHint(jobs.getJob(job.id)));
  }
  if (job.status === "running") {
    cancelledJobIds.add(job.id);
    try {
      await comfy.stopGeneration();
    } catch {
      // Interrupt is best-effort: the generate loop still settles failed
      // with the cancel text via the isCancelled predicate.
    }
    return res.json(withQueuedHint(jobs.getJob(job.id)));
  }
  return res.json(withQueuedHint(job));
});

// Batch per-unit retry: re-runs exactly one unit inline and patches that
// unit only. Refused while the job is running (409, Thai busy text), and
// refused while a *different* job runs (409, Thai busy text); the serial
// dispatcher owns running jobs. Re-settles done only when every unit
// is done, otherwise the job stays failed with the remaining units resumable.
app.post("/api/jobs/:id/retry", async (req, res) => {
  if (!isValidId(req.params.id)) return res.status(400).json({ error: "invalid id" });
  const job = jobs.getJob(req.params.id);
  if (!job) return res.status(404).json({ error: "job not found" });
  const units = Array.isArray(job.units) ? job.units : [];
  const index = Number(req.body && req.body.index);
  if (!Number.isInteger(index) || index < 0 || index >= units.length) {
    return res.status(404).json({ error: "unit not found" });
  }
  if (job.status === "running") {
    return res.status(409).json({ error: "งานกำลังรันอยู่ กรุณาลองใหม่หลังงานเสร็จ" });
  }
  if (job.status === "queued") {
    return res.status(409).json({ error: "งานอยู่ในคิว กรุณารอให้งานเสร็จก่อน" });
  }
  // Busy-queue: the dispatcher owns a running job now — the retried job
  // itself is settled (running/queued own status is refused above), so a
  // running job here is always a different one. Queue this retry instead of
  // refusing it: only the target unit re-queues and the job re-enters the
  // dispatcher, which skips done units — nothing regenerates, and an inline
  // retry never overlaps the dispatcher's generate call.
  if (Number(jobs.queueStats().running) > 0) {
    recordEvent("generate-batch", `retry queued while busy: unit ${index}`, { presetId: job.preset });
    const queued = ((jobs.getJob(job.id) || {}).units || []).slice();
    queued[index] = { ...queued[index], index, status: "queued", error: "" };
    jobs.setUnits(job.id, queued);
    jobs.setStatus(job.id, "queued", `รอคิว: รูปที่ ${index + 1}/${queued.length} จะสร้างต่อเมื่อคิวว่าง`);
    return res.json(withQueuedHint(jobs.getJob(job.id)));
  }
  const preset = job.preset ? presetCatalog.get(job.preset) : undefined;
  if (!preset || !preset.workflow || preset.unsupported) {
    recordEvent("generate-batch", `unknown preset on retry: ${job.preset || ""}`, { presetId: job.preset });
    return res.status(404).json({ error: "preset has no image workflow" });
  }
  // Same gates as creation: models may have been deleted since the batch ran.
  const missing = missingModels(preset).missing;
  if (missing.length) {
    recordEvent("generate-batch", `missing models on retry: ${missing.map((m) => m.name).join(", ")}`, { presetId: job.preset });
    return res.status(409).json({ error: "missing models", missing });
  }
  if (!(await comfy.ensure())) {
    recordEvent("generate-batch", "ComfyUI backend could not start on retry", { presetId: job.preset });
    return res.status(503).json({ error: "ComfyUI จากโค้ด AI Playground ไม่สามารถสตาร์ทได้" });
  }
  try {
    await runBatchUnit(job, preset, job.params || {}, index);
  } catch (err) {
    const after = jobs.getJob(job.id);
    const states = (after.units || []).map((u) => u && u.status);
    if (states.length && states.every((s) => s === "done")) {
      jobs.setStatus(job.id, "done", `batch done: ${states.length} images`);
      jobLog.endJobLog(job.id, true);
    } else {
      jobs.setStatus(job.id, "failed", String(err && err.message ? err.message : err));
      jobLog.endJobLog(job.id, false);
    }
    return res.json(withQueuedHint(jobs.getJob(job.id)));
  }
  const after = jobs.getJob(job.id);
  const states = (after.units || []).map((u) => u && u.status);
  if (states.length && states.every((s) => s === "done")) {
    jobs.setStatus(job.id, "done", `batch done: ${states.length} images`);
    jobLog.endJobLog(job.id, true);
  } else if (after.status !== "failed") {
    jobs.setStatus(job.id, "failed", "บางรูปสร้างไม่สำเร็จ ลองอีกครั้งเฉพาะรูปที่พลาดได้");
    jobLog.endJobLog(job.id, false);
  }
  return res.json(withQueuedHint(jobs.getJob(job.id)));
});

// ลบงาน + ไฟล์รูปทั้งหมดของงานนั้น
app.delete("/api/jobs/:id", (req, res) => {
  if (!isValidId(req.params.id)) return res.status(400).json({ error: "invalid id" });
  let ok = false;
  try {
    ok = jobs.removeJob(req.params.id);
  } catch (err) {
    return res.status(400).json({ error: err && err.message ? err.message : "invalid id" });
  }
  if (!ok) return res.status(404).json({ error: "job not found" });
  return res.json({ deleted: true, id: req.params.id });
});

// ดาวน์โหลด/พรีวิว STL ของงาน: data/<jobId>/model.stl (worker ผลิตไฟล์นี้ไว้)
// ถ้างานยังไม่เสร็จหรือยังไม่มีไฟล์ -> 404
app.get("/api/jobs/:id/model", (req, res) => {
  if (!isValidId(req.params.id)) return res.status(400).json({ error: "invalid id" });
  const job = jobs.getJob(req.params.id);
  if (!job) return res.status(404).json({ error: "job not found" });
  const stlPath = jobs.jobStlPath(job.id);
  if (!fs.existsSync(stlPath)) return res.status(404).json({ error: "model not ready" });
  res.setHeader("Content-Type", "model/stl");
  res.setHeader("Content-Disposition", `attachment; filename="figurine-${job.id}.stl"`);
  return res.sendFile(stlPath);
});

// Chat sessions: หลายห้องแชทที่ persist ฝั่งเซิร์ฟเวอร์ (data/chats/<id>.json)
app.get("/api/chats", (req, res) => {
  // owner query param present (even empty string) => filtered view.
  // absent => return all (back-compat).
  // Queue stats snapshot computed once per request, shared across summaries.
  const stats = jobs.queueStats();
  if (Object.prototype.hasOwnProperty.call(req.query || {}, "owner")) {
    return res.json(chatSessions.list(String(req.query.owner ?? "")).map((summary) => summaryWithActiveJobs(summary, stats)));
  }
  return res.json(chatSessions.list().map((summary) => summaryWithActiveJobs(summary, stats)));
});

app.get("/api/chats/:id", (req, res) => {
  if (!isValidId(req.params.id)) return res.status(400).json({ error: "invalid id" });
  const session = chatSessions.get(req.params.id);
  if (!session) return res.status(404).json({ error: "chat not found" });
  return res.json(session);
});

app.post("/api/chats", (req, res) => {
  const title = req.body ? req.body.title : undefined;
  const owner = req.body ? req.body.owner : undefined;
  return res.status(201).json(chatSessions.create(title, owner));
});

// Carry history on profile rename: move sessions owned by `from` to `to`.
// Registered before any /api/chats/:id route to keep it unambiguous.
app.post("/api/chats/claim-owner", (req, res) => {
  const body = req.body || {};
  const moved = chatSessions.reassignOwner(body.from, body.to);
  return res.json({
    moved,
    from: chatSessions.normalizeOwner(body.from),
    to: chatSessions.normalizeOwner(body.to),
  });
});

app.put("/api/chats/:id", (req, res) => {
  const id = req.params.id;
  if (!isValidId(id)) return res.status(400).json({ error: "invalid id" });
  const body = req.body || {};
  // Title-only rename: no messages required; messages/owner untouched.
  if (body.messages === undefined && typeof body.title === "string") {
    const session = chatSessions.rename(id, body.title);
    if (!session) return res.status(404).json({ error: "chat not found" });
    return res.json(session);
  }
  if (!Array.isArray(body.messages)) {
    return res.status(400).json({ error: "messages must be an array" });
  }
  const session = chatSessions.save(id, body.messages, body.title);
  if (!session) return res.status(404).json({ error: "chat not found" });
  return res.json(session);
});

// Separate assistant-tab session store + routes; `/api/chats` is untouched.
app.get("/api/assistant-chats", (req, res) => {
  const profile = String(req.query.profile || req.query.owner || "");
  return res.json({ sessions: assistantChats.list(profile) });
});

app.post("/api/assistant-chats", (req, res) => {
  const profile = String((req.body && (req.body.profile || req.body.owner)) || "");
  const session = assistantChats.create(profile, req.body && req.body.title);
  return res.status(201).json(session);
});

app.get("/api/assistant-chats/:id", (req, res) => {
  const id = req.params.id;
  if (!assistantChats.isValidId(id)) return res.status(400).json({ error: "invalid id" });
  const session = assistantChats.get(id);
  if (!session) return res.status(404).json({ error: "assistant chat not found" });
  // Per-profile access check when caller supplies a profile.
  const profile = String(req.query.profile || req.query.owner || "");
  if (profile && session.owner !== assistantChats.normalizeOwner(profile)) return res.status(404).json({ error: "assistant chat not found" });
  return res.json(session);
});

// Carry history on profile rename: move assistant sessions owned by `from` to `to`.
// Registered before any /api/assistant-chats/:id route to keep it unambiguous.
app.post("/api/assistant-chats/claim-owner", (req, res) => {
  const body = req.body || {};
  const moved = assistantChats.reassignOwner(body.from, body.to);
  return res.json({
    moved,
    from: assistantChats.normalizeOwner(body.from),
    to: assistantChats.normalizeOwner(body.to),
  });
});

app.put("/api/assistant-chats/:id", (req, res) => {
  const id = req.params.id;
  if (!assistantChats.isValidId(id)) return res.status(400).json({ error: "invalid id" });
  const body = req.body || {};
  // Title-only rename: no messages required; messages/owner untouched (like /api/chats).
  if (body.messages === undefined && typeof body.title === "string") {
    const renamed = assistantChats.rename(id, body.title);
    if (!renamed) return res.status(404).json({ error: "assistant chat not found" });
    return res.json(renamed);
  }
  const session = assistantChats.save(id, body);
  if (!session) return res.status(404).json({ error: "assistant chat not found" });
  return res.json(session);
});

app.delete("/api/assistant-chats/:id", (req, res) => {
  const id = req.params.id;
  if (!assistantChats.isValidId(id)) return res.status(400).json({ error: "invalid id" });
  const existing = assistantChats.get(id);
  if (!existing) return res.status(404).json({ error: "assistant chat not found" });
  const profile = String(req.query.profile || req.query.owner || "");
  if (profile && existing.owner !== assistantChats.normalizeOwner(profile)) return res.status(404).json({ error: "assistant chat not found" });
  if (!assistantChats.remove(id)) return res.status(404).json({ error: "assistant chat not found" });
  return res.json({ deleted: true, id });
});

app.delete("/api/chats/:id", (req, res) => {
  const id = req.params.id;
  if (!isValidId(id)) return res.status(400).json({ error: "invalid id" });
  if (!chatSessions.remove(id)) return res.status(404).json({ error: "chat not found" });
  return res.json({ deleted: true, id });
});

// บนมือถือให้เปิดหน้าแชทแทนหน้าหลัก (เดสก์ท็อปยังใช้หน้าเดิม)
app.get("/chat", (_req, res) => {
  res.sendFile("chat.html", { root: path.join(ROOT, "public") });
});
app.get("/assistant", (_req, res) => {
  res.sendFile("assistant.html", { root: path.join(ROOT, "public") });
});
app.use(express.static(path.join(ROOT, "public")));
app.get("/", (_req, res) => {
  res.sendFile(path.join(ROOT, "public", "index.html"));
});

// multer / validation errors -> 400 ภาษาไทยสั้นๆ
// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  return res.status(400).json({ error: err && err.message ? err.message : "คำขอไม่ถูกต้อง" });
});

const PORT = Number(process.env.PORT || 3000);

// One global dispatcher for every generation kind. `busy` stays true for the
// whole awaited run, so another tick can never start a second job.
function startQueue({ jobs: store, intervalMs = 1000, deps = {} } = {}) {
  const j = store || jobs;
  const runModel3d = (deps && deps.runModel3d) || ((job) => runJob(job, { jobs: j }));
  const runImage = (deps && deps.runImage) || ((job) => runImageJob(job));
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const job = j.nextQueued();
      if (!job) return;
      j.setStatus(job.id, "running", "queue started");
      try {
        if (job.kind === "model3d") await runModel3d(job);
        else if (job.kind === "batch") await runBatchJob(job);
        else await runImage(job);
      } catch (err) {
        // The run functions own their normal done/failed status; only rescue
        // jobs whose runner threw before recording an outcome.
        const current = j.getJob(job.id);
        if (current && current.status === "running") {
          j.setStatus(job.id, "failed", String(err && err.message ? err.message : err));
        }
      }
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error("queue dispatcher error:", err && err.message ? err.message : err);
    } finally {
      busy = false;
    }
  };
  const id = setInterval(tick, intervalMs);
  tick();
  return () => clearInterval(id);
}

function start(port = PORT) {
  resumeDownloads();
  try { jobLog.pruneJobLogs(); } catch { /* never block startup */ }
  try { jobs.recoverRunningJobs(); } catch { /* never block startup */ }
  // Job output retention (JOB_RETENTION_DAYS, default 7): prune once at boot,
  // then every 24h. Best-effort; never blocks startup or keeps the loop alive.
  const runRetentionPrune = () => {
    try { jobs.pruneOldJobs(); } catch { /* best effort */ }
  };
  runRetentionPrune();
  const retentionTimer = setInterval(runRetentionPrune, 24 * 3600 * 1000);
  if (retentionTimer && typeof retentionTimer.unref === "function") retentionTimer.unref();
  const stopRunner = startQueue({ jobs });
  const server = app.listen(port, "127.0.0.1", () => {
    // eslint-disable-next-line no-console
    console.log(`figurine-design listening on http://127.0.0.1:${port}`);
  });
  server.runnerId = stopRunner;
  server.stopRunner = stopRunner;
  return server;
}

if (require.main === module) {
  start();
}

module.exports = {
  app, start, startQueue, startRunner, imageParams, editParams, normalizeImage, runImageJob, runBatchJob, ensureBlackMask,
  VRAM_HEADROOM_GB, estimateVramGB, qwenSafeResolution, readImageDims,
};
