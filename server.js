"use strict";

// เว็บรับอัปโหลดรูป + คิวงาน serial + status API (Node CommonJS + Express 5)

const express = require("express");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const multer = require("multer");

const jobs = require("./jobs");
const { startRunner } = require("./runner");
const { select_engine } = require("./worker/engines");

const app = express();
app.use(express.json());

const ROOT = __dirname;
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, "data");
const STAGING_DIR = path.join(DATA_DIR, "_staging");

fs.mkdirSync(STAGING_DIR, { recursive: true });

const IMAGE_EXT = new Set([".jpg", ".jpeg", ".png", ".webp", ".bmp", ".gif", ".tif", ".tiff", ".heic"]);

// Allowlist กัน path traversal สำหรับ :id (ต้องเป็น UUID เท่านั้น) — ตรวจก่อนแตะ fs
const ID_RE = /^[0-9a-f-]{8,36}$/i;
function isValidId(id) {
  return typeof id === "string" && ID_RE.test(id);
}

// ข้อจำกัดที่รู้แล้ว (I1): งานค้าง queued จนกว่าจะรัน worker เอง (ยังไม่มี auto-runner)
// ส่ง hint กลับไปพร้อม status queued เพื่อให้ UI อธิบายขั้นตอน manual ต่อได้
const QUEUED_HINT =
  "ยังอยู่ในคิว — อัปโหลดแล้วรัน worker เอง: python worker/make_figurine.py --mock --height <cm> --input data/<jobId>/ --out data/<jobId>/model.stl (ยังไม่มี auto-runner)";

function withQueuedHint(job) {
  if (job && job.status === "queued") job.hint = QUEUED_HINT;
  return job;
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

function parseConsentOnline(value) {
  return value === true || value === "true" || value === "1" || value === "on";
}

function safeName(prefix, original) {
  const base = path.basename(original || "upload.jpg").replace(/[^\w.\-ก-๙]/g, "_");
  return `${prefix}-${crypto.randomUUID().slice(0, 8)}-${base}`;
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

app.get("/api/jobs/:id", (req, res) => {
  if (!isValidId(req.params.id)) return res.status(400).json({ error: "invalid id" });
  const job = jobs.getJob(req.params.id);
  if (!job) return res.status(404).json({ error: "job not found" });
  return res.json(withQueuedHint(job));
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
  const stlPath = path.join(DATA_DIR, job.id, "model.stl");
  if (!fs.existsSync(stlPath)) return res.status(404).json({ error: "model not ready" });
  res.setHeader("Content-Type", "model/stl");
  res.setHeader("Content-Disposition", `attachment; filename="figurine-${job.id}.stl"`);
  return res.sendFile(stlPath);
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

function start(port = PORT) {
  return app.listen(port, "127.0.0.1", () => {
    // eslint-disable-next-line no-console
    console.log(`figurine-design listening on http://127.0.0.1:${port}`);
  });
}

if (require.main === module) {
  start();
  startRunner({ jobs });
}

module.exports = { app, start, startRunner };
