"use strict";

// Minimal ComfyUI client. We run the ComfyUI *code and models* shipped with
// AI Playground ourselves as a headless subprocess — the desktop app is NOT
// required and its loopback token is NOT used.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");
const jobLog = require("./job-log");

const BASE = process.env.COMFY_URL || "http://127.0.0.1:49001";

function loadToken() {
  const envPath = path.join(__dirname, ".env");
  try {
    const text = fs.readFileSync(envPath, "utf8");
    const m = text.match(/^COMFY_TOKEN=([0-9a-f]+)$/im);
    if (m) return m[1];
  } catch { /* create below */ }
  const t = crypto.randomBytes(16).toString("hex");
  try { fs.appendFileSync(envPath, `\nCOMFY_TOKEN=${t}\n`); } catch { /* read-only */ }
  return t;
}
const TOKEN = process.env.COMFY_TOKEN || loadToken();
const PY = process.env.COMFY_PYTHON ||
  "C:\\Users\\Public\\AI Playground\\resources\\ComfyUI\\.venv\\Scripts\\python.exe";
const DIR = process.env.COMFY_DIR ||
  "C:\\Users\\Public\\AI Playground\\resources\\ComfyUI";
const ROOT = path.join(__dirname, "data", "comfy");
let child = null;
let progressSocket = null;
let progressWatch = null;
let lastProgress = null;
// Resident-preset tracking (perf): signature of the preset whose models are
// currently loaded in ComfyUI VRAM, or null when unknown/unloaded. Lets
// consecutive jobs with the SAME preset (e.g. a multi-image batch) skip the
// pre-gen /free; preset switches still clear caches/offload for >14GB models.
let residentPresetSignature = null;

// Signature for resident-preset matching. Prefer `preset.id` (server passes
// full catalog preset objects; generate() call sites in server.js/runner.js
// supply id-bearing presets); fall back to a workflow/model-filename signature
// if id is unreliable.
function presetSignature(preset) {
  if (!preset) return null;
  if (preset.id) return "id:" + String(preset.id);
  try {
    const files = [];
    for (const m of preset.requiredModels || []) { if (m && m.model) files.push(String(m.model)); }
    const MODEL_KEYS = ["unet_name", "ckpt_name", "clip_name", "clip_name1", "clip_name2", "vae_name", "lora_name", "model_name"];
    for (const n of Object.values(preset.workflow || {})) {
      const inp = (n && n.inputs) || {};
      for (const k of MODEL_KEYS) { if (inp[k]) files.push(String(inp[k])); }
    }
    const name = String(preset.name || "");
    const sig = [name, ...files.sort()].join("|");
    return sig ? "workflow:" + sig : "workflow:unknown";
  } catch (_) { return String((preset && (preset.id || preset.name)) || "unknown"); }
}

// ---- Idle VRAM release -------------------------------------------------------
// Once the generation queue has been idle for COMFY_IDLE_FREE_MS (default
// 300_000 ms = 5 minutes; read at arm time; `0` disables entirely), release
// VRAM once per idle stretch: freeMemory({ unloadModels: true }) (ComfyUI's
// /free records unload_models=true — the value its post-prompt check reads).
// Cancels + re-arms on any generate() start; re-arms once on every generate()
// completion (success or throw; finally). Fires only while generateInFlight===0;
// does NOT re-arm after firing — only the next generate() completion re-arms.
// Fire-once per idle stretch. Shares resident-preset invalidation inside
// freeMemory (no duplicate state). timer.unref?.() keeps process/tests unblocked;
// no explicit shutdown needed. COMFY_FREE_BEFORE_GEN=0 does NOT affect this.
const IDLE_FREE_DEFAULT_MS = 300000;
let idleFreeTimer = null;
let generateInFlight = 0;

function idleFreeMs() {
  const raw = process.env.COMFY_IDLE_FREE_MS;
  if (raw === undefined || raw === null || String(raw).trim() === "") return IDLE_FREE_DEFAULT_MS;
  const v = Number(raw);   // parse int-style; 0 disables; invalid -> default
  if (!Number.isFinite(v)) return IDLE_FREE_DEFAULT_MS;
  return Math.max(0, Math.floor(v));
}

function cancelIdleFree() {
  if (idleFreeTimer) { try { clearTimeout(idleFreeTimer); } catch (_) { /* noop */ } idleFreeTimer = null; }
}

function armIdleFree() {
  cancelIdleFree();
  const ms = idleFreeMs();
  if (ms <= 0) return;   // disabled
  idleFreeTimer = setTimeout(async () => {
    idleFreeTimer = null;
    if (generateInFlight > 0) return;   // no re-arm; next generate() completion re-arms
    await freeMemory({ unloadModels: true });   // release VRAM; invalidates resident-preset
  }, ms);
  if (idleFreeTimer && typeof idleFreeTimer.unref === "function") idleFreeTimer.unref();
}

function noteGenerateStart() {
  generateInFlight++;
  cancelIdleFree();   // any generate() start cancels pending idle-free
}

function noteGenerateEnd() {
  generateInFlight = Math.max(0, generateInFlight - 1);
  if (generateInFlight === 0) armIdleFree();   // re-arm; only arm after ComfyUI has actually been used
}

async function alive() {
  try {
    const r = await fetch(BASE + "/system_stats", {
      headers: { Authorization: "Bearer " + TOKEN },
      signal: AbortSignal.timeout(2000),
    });
    return r.ok;
  } catch { return false; }
}

// Runtime low-VRAM switch (off by default; user-pickable). Persisted to disk
// so a server restart never silently drops the choice back to the env
// default (that already happened once: an in-memory flag vanished and the
// old ComfyUI kept running without --lowvram). Precedence: explicit choice
// on disk wins; otherwise the COMFY_LOWVRAM env flag; default off.
// Takes effect on the next ComfyUI (re)start since launch args are fixed.
function lowVramFlagPath() {
  try {
    return path.join(comfyDataDir(), "comfy", "lowvram.json");
  } catch (_) {
    return path.join(ROOT, "lowvram.json");
  }
}

function readLowVramFlag() {
  try {
    const data = JSON.parse(fs.readFileSync(lowVramFlagPath(), "utf8"));
    if (data && typeof data.lowVram === "boolean") return data.lowVram;
  } catch (_) { /* absent or corrupt -> fall through to env */ }
  return null;
}

function isLowVram() {
  const file = readLowVramFlag();
  if (file !== null) return file;
  return process.env.COMFY_LOWVRAM === "1";
}

function setLowVram(value) {
  if (value === undefined || value === null) {
    try { fs.rmSync(lowVramFlagPath(), { force: true }); } catch (_) { /* noop */ }
    return isLowVram();
  }
  const on = !!value;
  try {
    fs.mkdirSync(path.dirname(lowVramFlagPath()), { recursive: true });
    fs.writeFileSync(lowVramFlagPath(), JSON.stringify({ lowVram: on }) + "\n", "utf8");
  } catch (_) { /* best effort; falls back to env default */ }
  return on;
}

function comfyArgs(port) {
  const args = [
    "main.py", "--port", String(port || new URL(BASE).port || 49001),
    "--preview-method", "auto",
  ];
  // --lowvram pushes large text encoders onto CPU in this XPU build and
  // triggers an access violation. Normal VRAM + ComfyUI offloading works.
  if (isLowVram()) args.push("--lowvram", "--reserve-vram", "6");
  // Cache mode: classic (old aggressive output cache) keeps loader outputs
  // (ModelPatcher refs incl. loaded weights' cache entries) referenced across
  // prompts when node ids + inputs repeat — consecutive same-preset jobs
  // (multi-image batch) skip RAM→VRAM reload. Root cause verified in
  // ComfyUI source: headless default cache_type=RAM_PRESSURE (main.py ~331,
  // cli_args ~140); per-node `ram_release_callback` runs + `free_active=True`
  // evicts ACTIVE entries under RAM shortfall; `cache.clean_unused()` at next
  // prompt drops outputs not in the new prompt; ComfyUI `load_models_gpu`
  // reloads when absent (`Requested to load ...`, model_management ~976).
  // Classic trades RAM for speed; `cache.clean_unused()` still bounds growth.
  // Opt out: COMFY_CACHE_CLASSIC=0 (previous RAM-pressure default); default/1/any
  // other value includes it.
  if (process.env.COMFY_CACHE_CLASSIC !== "0") args.push("--cache-classic");
  args.push("--output-directory", path.join(ROOT, "output"),
    "--user-directory", path.join(ROOT, "user"),
    "--temp-directory", path.join(ROOT, "temp"),
    "--input-directory", path.join(ROOT, "input"));
  return args;
}

async function ensure() {
  if (await alive()) return true;
  if (!fs.existsSync(PY) || !fs.existsSync(path.join(DIR, "main.py"))) return false;
  // ComfyUI (re)started: nothing is resident in VRAM anymore.
  residentPresetSignature = null;
  fs.mkdirSync(ROOT, { recursive: true });
  for (const d of ["output", "user", "temp", "input"]) fs.mkdirSync(path.join(ROOT, d), { recursive: true });
  rotateComfyLog();   // keep one comfy.log.1 backup; best-effort before spawning
  const env = {
    ...process.env,
    PYTHONNOUSERSITE: "true",
    SYCL_ENABLE_DEFAULT_CONTEXTS: "1",
    SYCL_CACHE_PERSISTENT: "1",
    UV_TORCH_BACKEND: "xpu",
    ONEAPI_DEVICE_SELECTOR: "level_zero:0",
    AIPG_LOOPBACK_TOKEN: TOKEN,
  };
  child = spawn(PY, comfyArgs(new URL(BASE).port || 49001),
    { cwd: DIR, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  const log = fs.createWriteStream(path.join(ROOT, "comfy.log"), { flags: "a" });
  child.stdout.on("data", (d) => log.write(String(d)));
  child.stderr.on("data", (d) => log.write(String(d)));
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    if (await alive()) return true;
  }
  return false;
}

function stop() {
  if (child && !child.killed) child.kill();
  child = null;
  residentPresetSignature = null;   // process gone; VRAM no longer holds our models
}

// Pure helper (unit-tested): listener PIDs on a port from `netstat -ano`
// output. Only LISTENING rows count — established client connections on the
// same port must never be killed.
function parseComfyPids(netstatText, port) {
  let want = null;
  try {
    want = ":" + String(port !== undefined && port !== null ? port : new URL(BASE).port || 49001);
  } catch (_) {
    want = ":49001";
  }
  const out = [];
  for (const line of String(netstatText || "").split(/\r?\n/)) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 5) continue;
    if (String(parts[0]).toUpperCase() !== "TCP") continue;
    if (!String(parts[1] || "").endsWith(want)) continue;
    if (String(parts[3]).toUpperCase() !== "LISTENING") continue;
    const pid = Number(parts[4]);
    if (Number.isFinite(pid) && pid > 0 && !out.includes(pid)) out.push(pid);
  }
  return out;
}

// Kill every ComfyUI on our port: our own child handle plus stale listeners
// from previous server processes (a stale one keeps the port AND its old
// launch flags, which ensure() would otherwise adopt silently). `portOverride`
// exists for tests so they never touch the real backend. Resolves true when
// anything was torn down, so the next ensure() boots fresh.
function stopAllComfy(portOverride) {
  let tornDown = false;
  try {
    if (child && !child.killed) { try { child.kill(); } catch (_) { /* noop */ } tornDown = true; }
  } catch (_) { /* noop */ }
  child = null;
  residentPresetSignature = null;
  let want = null;
  try {
    want = portOverride !== undefined && portOverride !== null ? Number(portOverride) : new URL(BASE).port || 49001;
  } catch (_) {
    want = 49001;
  }
  const safety = new Promise((resolve) => {
    const timer = setTimeout(() => resolve(tornDown), 15000);
    if (timer && typeof timer.unref === "function") timer.unref();
    let proc;
    try {
      proc = spawn("netstat", ["-ano"], { windowsHide: true });
    } catch (_) {
      resolve(tornDown);
      return;
    }
    let out = "";
    if (proc.stdout) proc.stdout.on("data", (d) => { out += String(d); });
    proc.on("error", () => resolve(tornDown));
    proc.on("close", () => {
      let pids = [];
      try { pids = parseComfyPids(out, want); } catch (_) { pids = []; }
      pids = pids.filter((pid) => pid !== process.pid);
      if (!pids.length) { resolve(tornDown); return; }
      tornDown = true;
      let pending = pids.length;
      const done = () => { if (--pending <= 0) resolve(true); };
      for (const pid of pids) {
        try {
          const killer = spawn("taskkill", ["/F", "/PID", String(pid)], { windowsHide: true });
          killer.on("error", done);
          killer.on("close", done);
        } catch (_) { done(); }
      }
    });
  });
  return safety;
}

async function api(pathname, { method = "GET", body } = {}) {
  const res = await fetch(BASE + pathname, {
    method,
    headers: {
      Authorization: "Bearer " + TOKEN,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!res.ok) {
    const detail = (await res.text().catch(() => "")).trim().slice(0, 500);
    throw new Error(`ComfyUI ${res.status} ${pathname}${detail ? ": " + detail : ""}`);
  }
  return res;
}

function vividnessSuffix(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return "";
  if (n >= 1.5) return ", very vivid and highly saturated colors";
  if (n >= 0.75) return ", vivid saturated colors";
  return ", slightly more vivid colors";
}

function buildWorkflow(preset, opts) {
  const wf = JSON.parse(JSON.stringify(preset.workflow || {}));
  const prompt = String(opts.prompt || "");
  let changed = 0;
  // A LoadImage whose title marks it as an inpaint mask receives the separate
  // mask upload, never the source image; a reference-titled second LoadImage
  // receives opts.refImage when present, everything else gets opts.inputImage.
  const isMaskLoadImage = (node) =>
    /mask/i.test(String((node._meta && node._meta.title) || ""));
  // Dual-reference outfit edit: the second non-mask LoadImage (the one whose
  // title matches /reference/i, else the second LoadImage overall) is the
  // outfit-reference slot — it takes opts.refImage, never the source image.
  const sourceLoadNodes = Object.values(wf).filter((n) =>
    n.class_type === "LoadImage" && n.inputs && !isMaskLoadImage(n));
  const refLoadNode = sourceLoadNodes.find((n) =>
    /reference/i.test(String((n._meta && n._meta.title) || ""))) ||
    (sourceLoadNodes.length > 1 ? sourceLoadNodes[1] : null);
  // Third slot (two-people preset): the scene image goes to the /scene/-titled
  // LoadImage, else the third non-mask LoadImage overall.
  const sceneLoadNode = sourceLoadNodes.find((n) =>
    n !== refLoadNode && /scene/i.test(String((n._meta && n._meta.title) || ""))) ||
    (sourceLoadNodes.length > 2 ? sourceLoadNodes[2] : null);
  for (const node of Object.values(wf)) {
    if (node.class_type === "LoadImage" && node.inputs) {
      if (isMaskLoadImage(node)) {
        if (opts.maskImage) node.inputs.image = String(opts.maskImage);
      } else if (node === refLoadNode) {
        if (opts.refImage) node.inputs.image = String(opts.refImage);
        else if (opts.inputImage) node.inputs.image = String(opts.inputImage);
      } else if (node === sceneLoadNode) {
        if (opts.sceneImage) node.inputs.image = String(opts.sceneImage);
        else if (opts.inputImage) node.inputs.image = String(opts.inputImage);
      } else if (opts.inputImage) {
        node.inputs.image = String(opts.inputImage);
      }
    }
    // Negative conditioning stays exactly as authored in the workflow — it is
    // no longer a user-editable setting. Detect it by node title, not by text:
    // its text is now empty, so a text-based check would inject the prompt.
    if (node.class_type === "CLIPTextEncode" && node.inputs && typeof node.inputs.text === "string") {
      const isNegative = Boolean(node._meta && node._meta.fixedNegative) ||
        /negative/i.test(String((node._meta && node._meta.title) || ""));
      if (!isNegative) {
        node.inputs.text = prompt;
        changed++;
      }
    }
    // Qwen-Image-2.1 uses its own conditioning node, not CLIPTextEncode.
    if (node.class_type === "TextEncodeQwenImage21" && node.inputs) {
      if (typeof node.inputs.prompt === "string") {
        node.inputs.prompt = prompt + vividnessSuffix(opts.vividness);
      }
      changed++;
    }
    // Qwen-Image-Edit-2511 (Rapid AIO v23) uses TextEncodeQwenImageEditPlus;
    // its prompt is plain text (images are separate inputs) — no <image1>
    // suffix, no vividness. Same injection as CLIPTextEncode/TextEncodeQwenImage21.
    if (node.class_type === "TextEncodeQwenImageEditPlus" && node.inputs &&
        typeof node.inputs.prompt === "string") {
      node.inputs.prompt = prompt;
      changed++;
    }
    // Keep the workflow's own UNETLoader dtype ("default"). This ComfyUI
    // build only accepts default/fp8_* — forcing "fp16" fails validation.
    if (["KSampler", "Flux2Scheduler", "BasicScheduler", "SamplerCustom",
      "CFGGuider", "Krea2ImageNode", "Flux2ImageNode"].includes(node.class_type) && node.inputs) {
      if (opts.steps !== undefined && Object.hasOwn(node.inputs, "steps")) {
        node.inputs.steps = Number(opts.steps);
      }
      if (opts.cfg !== undefined && Object.hasOwn(node.inputs, "cfg")) {
        node.inputs.cfg = Number(opts.cfg);
      }
      // img2img strength: explicit override only; clamp 0.1–1, ignore non-finite.
      if (opts.denoise !== undefined && opts.denoise !== null && Object.hasOwn(node.inputs, "denoise")) {
        const denoise = Number(opts.denoise);
        if (Number.isFinite(denoise)) {
          node.inputs.denoise = Math.min(1, Math.max(0.1, denoise));
        }
      }
    }
  }
  // Chat/PC resolution applies to image latent nodes and to Qwen-Image-2.1's
  // reference conditioning (its 64-channel latent comes from that node, not
  // from EmptyLatentImage). Both "768" and "768x768" are accepted; other sizes
  // are ignored so a bad client value cannot fail the job.
  if (opts.resolution !== undefined && opts.resolution !== null && opts.resolution !== "") {
    // Chat sends one square size ("768"); PC sends "768x1024". Each component
    // is validated against the allowed sizes; anything else is ignored.
    const parts = String(opts.resolution).split("x").map((s) => Number(s.trim()));
    const allowed = new Set([512, 768, 1024, 1536]);
    let resW = null;
    let resH = null;
    if (parts.length === 2 && allowed.has(parts[0]) && allowed.has(parts[1])) {
      resW = parts[0];
      resH = parts[1];
    } else if (parts.length === 1 && allowed.has(parts[0])) {
      resW = parts[0];
      resH = parts[0];
    }
    if (resW && resH) {
      // Qwen-Image-2.1 takes a single pixel budget; rectangular sizes map to
      // the equivalent square budget rounded to its 32px step.
      const budget = parts.length === 2 ? Math.round(Math.sqrt(resW * resH) / 32) * 32 : resW;
      for (const node of Object.values(wf)) {
        if (!node.inputs) continue;
        if (node.class_type === "TextEncodeQwenImage21" && Object.hasOwn(node.inputs, "resolution")) {
          node.inputs.resolution = budget;
        }
        if (node.class_type === "IntMathOperation" && typeof node.inputs.a === "number") {
          const title = String((node._meta && node._meta.title) || "").toLowerCase();
          if (title === "width") node.inputs.a = resW;
          else if (title === "height") node.inputs.a = resH;
        }
        // Legacy inpaint scale-to-resolution uses PrimitiveInt width/height
        // (linked into ImageScale); literal values may be overridden, links
        // are left alone. Resolution applies W/H separately, never squares.
        if (node.class_type === "PrimitiveInt" && typeof node.inputs.value === "number") {
          const title = String((node._meta && node._meta.title) || "").toLowerCase();
          if (title === "width") node.inputs.value = resW;
          else if (title === "height") node.inputs.value = resH;
        }
        if (!["EmptyLatentImage", "EmptyFlux2LatentImage", "EmptySD3LatentImage",
          "EmptyHiDreamO1LatentImage", "EmptyLTXVLatentVideo", "LTXVImgToVideo",
          "Flux2Scheduler"].includes(node.class_type)) continue;
        // Only literal dims may be overridden. Linked dims ([node, slot])
        // derive size from the reference image (Flux Kontext/Klein edit) —
        // overwriting them with a square forces wrong proportions.
        if (typeof node.inputs.width === "number") node.inputs.width = resW;
        if (typeof node.inputs.height === "number") node.inputs.height = resH;
      }
    }
  }
  if (opts.seed !== undefined && opts.seed !== null && opts.seed !== "") {
    let seed = Number(opts.seed);
    if (!Number.isFinite(seed) || seed < 0) seed = Math.floor(Math.random() * 2 ** 53);
    for (const node of Object.values(wf)) {
      if (!node.inputs) continue;
      if (Object.hasOwn(node.inputs, "seed")) node.inputs.seed = seed;
      if (Object.hasOwn(node.inputs, "noise_seed")) node.inputs.noise_seed = seed;
    }
  }
  // SafetyChecker returns a black image on false positives (e.g. "astronaut").
  // Bypass it by reconnecting its consumers to the original image source.
  const bypass = new Map();
  for (const [id, node] of Object.entries(wf)) {
    if (node.class_type === "SafetyChecker" && node.inputs && node.inputs.image) {
      bypass.set(id, node.inputs.image);
    }
  }
  for (const node of Object.values(wf)) {
    for (const [key, value] of Object.entries(node.inputs || {})) {
      if (Array.isArray(value) && bypass.has(String(value[0]))) {
        node.inputs[key] = bypass.get(String(value[0]));
      }
    }
  }
  return wf;
}

// Cold load (ComfyUI boot + large model loads under RAM pressure, 10min)
// plus ~60s per step at 1024x1024, scaled by the workflow's actual
// resolution/batch. Large BF16 models can legitimately take >9min for early
// steps on this box, so 8 steps get 18min and 20 steps get 30min (cfg1).
function generationTimeoutMs(preset, opts = {}) {
  const allowedResolutions = new Set([512, 768, 1024, 1536]);
  const resParts = String(opts.resolution ?? "").split("x").map((s) => Number(s.trim()));
  let width = 1024;
  let height = 1024;
  let hasCustomRes = false;
  if (resParts.length === 2 && allowedResolutions.has(resParts[0]) && allowedResolutions.has(resParts[1])) {
    width = resParts[0];
    height = resParts[1];
    hasCustomRes = true;
  } else if (resParts.length === 1 && allowedResolutions.has(resParts[0])) {
    width = resParts[0];
    height = resParts[0];
    hasCustomRes = true;
  }
  let batch = 1;
  let steps = 0;
  let workflowCfg = 0;
  for (const node of Object.values((preset && preset.workflow) || {})) {
    if (["EmptyLatentImage", "EmptySD3LatentImage", "EmptyFlux2LatentImage",
      "EmptyHiDreamO1LatentImage", "Flux2Scheduler"].includes(node.class_type) && node.inputs) {
      if (!hasCustomRes) {
        width = Number(node.inputs.width) || width;
        height = Number(node.inputs.height) || height;
      }
      batch = Number(node.inputs.batch_size) || batch;
    }
    if (["KSampler", "Flux2Scheduler", "BasicScheduler", "SamplerCustom"].includes(node.class_type) &&
      node.inputs && node.inputs.steps != null) {
      steps = Math.max(steps, Number(node.inputs.steps) || 0);
    }
    if (["KSampler", "CFGGuider"].includes(node.class_type) &&
      node.inputs && node.inputs.cfg != null) {
      workflowCfg = Math.max(workflowCfg, Number(node.inputs.cfg) || 0);
    }
  }
  steps = Math.max(1, Number(opts.steps) || steps || 8);
  // buildWorkflow lets opts.cfg override the workflow value; cfg > 1 runs a
  // second (unconditional) pass per step, so budget for both passes.
  const cfgNumber = Number(opts.cfg);
  const cfg = Number.isFinite(cfgNumber) && cfgNumber > 0 ? cfgNumber : workflowCfg;
  const passes = cfg > 1 ? 2 : 1;
  const scale = (width * height * batch) / (1024 * 1024);
  const raw = 600000 + steps * passes * 60000 * scale;
  return Math.min(90 * 60 * 1000, Math.max(10 * 60 * 1000, Math.ceil(raw / 1000) * 1000));
}

// Stall-based generation timeout. A fixed total deadline punishes slow-but-
// progressing generations (e.g. severe RAM pressure slowing a legit run); a
// generation is aborted only when it stops making progress.
// - First-step allowance: from prompt submit, `budgetMs` to reach the first
//   progress advance (ComfyUI boot + model loads can take minutes cold).
// - Stall detection: once any advance is observed, abort if no advance for
//   `stallMs = clamp(round(budgetMs/3), 180_000, 900_000)`; each advance
//   resets the stall clock. Advance = value/max/prompt_id change in progress().
// - Hard cap: absolute abort at submit + HARD_CAP_MS regardless of advances.
const HARD_CAP_MS = 5400000; // 90 min absolute ceiling
const STALL_MIN_MS = 180000;
const STALL_MAX_MS = 900000;

function stallMsForBudget(budgetMs) {
  const budget = Number.isFinite(budgetMs) ? budgetMs : 0;
  return Math.min(STALL_MAX_MS, Math.max(STALL_MIN_MS, Math.round(budget / 3)));
}

// Pure: did `next` progress sample advance vs `prev`? A change in
// value/max/prompt_id counts; timestamps, pct, or a null `next` do not.
// `prev == null` + non-null `next` = first observed progress = advance.
function progressAdvanced(prev, next) {
  if (!next) return false;
  if (!prev) return true;
  // Object.is so a NaN field can't count as a fresh change every tick.
  return !Object.is(next.prompt_id, prev.prompt_id) ||
    !Object.is(Number(next.max), Number(prev.max)) ||
    !Object.is(Number(next.value), Number(prev.value));
}

// Pure deadline computation for the wait loop. `lastAdvanceAt` is the ms
// timestamp of the most recent progress advance, or null if none observed.
// Returns { abort, cause, elapsedMs, stallMs, stallElapsedMs, budgetMs,
// hardCapMs, firstStepDeadlineAt, stallDeadlineAt, hardCapAt }.
// cause: null | "first-step" | "stall" | "hard-cap". Hard cap wins ties.
function timeoutState({ submittedAt, budgetMs, lastAdvanceAt = null, now = Date.now(), hardCapMs = HARD_CAP_MS } = {}) {
  const elapsedMs = Math.max(0, now - submittedAt);
  const stallMs = stallMsForBudget(budgetMs);
  const firstStepDeadlineAt = submittedAt + budgetMs;
  const stallElapsedMs = lastAdvanceAt == null ? null : Math.max(0, now - lastAdvanceAt);
  const stallDeadlineAt = lastAdvanceAt == null ? null : lastAdvanceAt + stallMs;
  const hardCapAt = submittedAt + hardCapMs;
  let abort = false;
  let cause = null;
  if (elapsedMs >= hardCapMs) {
    abort = true;
    cause = "hard-cap";
  } else if (lastAdvanceAt == null && elapsedMs >= budgetMs) {
    abort = true;
    cause = "first-step";
  } else if (lastAdvanceAt != null && now - lastAdvanceAt >= stallMs) {
    abort = true;
    cause = "stall";
  }
  return {
    abort, cause, elapsedMs, stallMs, stallElapsedMs,
    budgetMs, hardCapMs, firstStepDeadlineAt, stallDeadlineAt, hardCapAt,
  };
}

// ComfyUI publishes real sampler progress over its websocket to clients using
// the same client_id as the submitted prompt. The HTTP API has no /progress.
function applyProgressMessage(raw) {
  try {
    const msg = JSON.parse(raw);
    if (msg.type === "progress_state" && msg.data && msg.data.nodes) {
      for (const node of Object.values(msg.data.nodes)) {
        if (Number(node.max) > 1 && node.value != null) {
          lastProgress = {
            prompt_id: msg.data.prompt_id || "",
            value: Number(node.value),
            max: Number(node.max),
            ts: Date.now(),
          };
          return lastProgress;
        }
      }
    }
    if (msg.type === "progress" && msg.data && Number(msg.data.max) > 0) {
      lastProgress = {
        prompt_id: msg.data.prompt_id || "",
        value: Number(msg.data.value),
        max: Number(msg.data.max),
        ts: Date.now(),
      };
    }
  } catch { /* ignore non-JSON messages */ }
  return lastProgress;
}

function progress() {
  if (!lastProgress || Date.now() - lastProgress.ts > 60000) return null;
  return {
    ...lastProgress,
    pct: Math.min(100, Math.max(0, Math.round((lastProgress.value / lastProgress.max) * 100))),
  };
}

function startProgressWatch() {
  if (progressWatch || typeof WebSocket === "undefined") return;
  const url = new URL(BASE);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.pathname = "/ws";
  url.searchParams.set("clientId", "figurine-design");
  url.searchParams.set("token", TOKEN);
  const endpoint = url.toString();
  const connect = () => {
    if (progressSocket && progressSocket.readyState === WebSocket.OPEN) return;
    try {
      const socket = new WebSocket(endpoint);
      socket.onmessage = (e) => applyProgressMessage(String(e.data));
      socket.onclose = () => { progressSocket = null; };
      socket.onerror = () => { try { socket.close(); } catch { /* ignore */ } };
      progressSocket = socket;
    } catch { /* retry on next tick */ }
  };
  connect();
  progressWatch = setInterval(connect, 2000);
  progressWatch.unref?.();
}

async function systemStats() {
  try {
    const r = await fetch(BASE + "/system_stats", {
      headers: { Authorization: "Bearer " + TOKEN },
      signal: AbortSignal.timeout(2000),
    });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}

async function interrupt() {
  try {
    await api("/interrupt", { method: "POST" });
    return true;
  } catch {
    return false;
  }
}

// Krea 2 Turbo loads >14GB on a 16GB Arc; leftover models cause an XPU OOM on
// the next run. /free unloads them and empties PyTorch's cached memory.
//
// ComfyUI flag truth (verified in installed source):
//   server.py post_free: `if unload_models: set_flag(..., "unload_models", True)` —
//     a FALSE value is NEVER recorded as a flag; `free_memory:true` IS recorded.
//   main.py per-prompt end: `flags.get("unload_models", free_memory)` — key
//     absent → defaults to free_memory=True → `unload_all_models()` +
//     `soft_empty_cache()`. Sending `unload_models:false` alone does NOT keep
//     models in VRAM! (comfy.js ~520 pre-gen free passes unloadModels:false but
//     can only avoid `unload_all_models` by skipping this call entirely.)
async function freeMemory({ unloadModels = true } = {}) {
  // Any /free (unload or cache-free) invalidates the resident-preset claim;
  // conservative. Callers (generate pre-gen, idle release, stopGeneration,
  // server free route) rely on this single reset.
  residentPresetSignature = null;
  try {
    await api("/free", { method: "POST", body: { unload_models: unloadModels, free_memory: true } });
    return true;
  } catch {
    return false;
  }
}

async function stopGeneration() {
  return { interrupted: await interrupt(), freed: await freeMemory() };
}

function extractHistoryError(entry) {
  const status = entry && entry.status;
  if (!status || status.status_str !== "error") return null;
  for (const item of Array.isArray(status.messages) ? status.messages : []) {
    const data = Array.isArray(item) ? item[1] : null;
    if (!data) continue;
    if (data.exception_message || data.exception_type) {
      return {
        message: String(data.exception_message || data.exception_type || "ComfyUI execution error"),
        detail: String(data.traceback || JSON.stringify(data)).slice(0, 4000),
      };
    }
  }
  // An interrupted prompt (global /interrupt — e.g. a cross-session stop or
  // a cancel that missed the cancel flag) carries no exception payload.
  // Surface a human-readable message instead of the raw "error" status.
  for (const item of Array.isArray(status.messages) ? status.messages : []) {
    const type = Array.isArray(item) ? String(item[0] || "") : "";
    if (/interrupt/i.test(type)) {
      return {
        message: "งานถูกขัดจังหวะกลางคัน กรุณาลองอีกครั้ง",
        detail: JSON.stringify(status).slice(0, 4000),
      };
    }
  }
  return {
    message: String(status.status_str),
    detail: JSON.stringify(status).slice(0, 4000),
  };
}

function comfyDataDir() {
  return process.env.DATA_DIR || path.join(__dirname, "data");
}
function comfyLogSize() {
  try { return fs.statSync(path.join(comfyDataDir(), "comfy", "comfy.log")).size; }
  catch { return 0; }
}

// Pure: rotate `comfy.log` once it exceeds `maxBytes` (default 20MiB via
// COMFY_LOG_MAX_BYTES). Missing/unreadable log never rotates.
function shouldRotateComfyLog(logPath, maxBytes) {
  try {
    const size = fs.statSync(String(logPath)).size;
    const max = Number(maxBytes);
    return Number.isFinite(max) && size > max;
  } catch {
    return false;
  }
}

// Single-backup rotation: comfy.log -> comfy.log.1 (any older .1 is dropped).
// Best-effort; never throws into ensure().
function rotateComfyLog() {
  try {
    const logPath = path.join(ROOT, "comfy.log");
    const maxBytes = Number(process.env.COMFY_LOG_MAX_BYTES || 20971520);
    if (!shouldRotateComfyLog(logPath, maxBytes)) return false;
    try { fs.rmSync(logPath + ".1", { force: true }); } catch { /* noop */ }
    fs.renameSync(logPath, logPath + ".1");
    return true;
  } catch {
    return false;
  }
}

// ComfyUI can die mid-generation (e.g. XPU access violation while unloading
// quantized models). A dropped connection is the only failure worth an
// automatic restart + resubmit; timeouts and execution errors are final.
function isConnectionFailure(err) {
  if (!err) return false;
  const code = String((err.cause && err.cause.code) || "");
  const msg = String(err.message || "");
  return err.name === "TypeError" ||
    /ECONNREFUSED|ECONNRESET|ETIMEDOUT|fetch failed|socket hang up|UND_ERR_SOCKET/i.test(code + " " + msg);
}

// ---- Crash watchdog ----------------------------------------------------------
// Sliding 1h window of ComfyUI crash timestamps (connection failures that
// reached the withComfyRetry resubmit path). Module state; pruned on read.
// GET /api/comfy/health exposes crashStats() and the chat/assistant pages
// show #comfyHealth while degraded (count >= 3).
const CRASH_WINDOW_MS = 3600000;
let crashTimestamps = [];

function pruneCrashes(now) {
  const cutoff = now - CRASH_WINDOW_MS;
  crashTimestamps = crashTimestamps.filter((t) => Number.isFinite(t) && t > cutoff);
}

function recordCrash() {
  const now = Date.now();
  pruneCrashes(now);
  crashTimestamps.push(now);
}

function crashStats() {
  const now = Date.now();
  pruneCrashes(now);
  return { count: crashTimestamps.length, windowStart: now - CRASH_WINDOW_MS };
}

async function withComfyRetry(fn, onRetry, isCancelled) {
  try {
    return await fn();
  } catch (err) {
    // A user-cancelled job must never resubmit: after an interrupt the
    // prompt is gone from history, which looks exactly like a ComfyUI crash
    // (connection failure) — the predicate wins over the retry heuristic.
    if (typeof isCancelled === "function" && isCancelled()) throw err;
    if (!isConnectionFailure(err)) throw err;
    recordCrash();   // every retried connection failure is one observed crash
    if (onRetry) await onRetry();
    return fn();
  }
}

async function generate(preset, opts, onLog = () => {}) {
  const isCancelled = opts && typeof opts.isCancelled === "function" ? opts.isCancelled : null;
  // idle-release timer (if any) cancels; in-flight tracked; re-armed in finally
  noteGenerateStart();
  try {
  if (!(await ensure())) throw new Error("ComfyUI could not start from the installed AI Playground code");
  const presetSig = presetSignature(preset);
  if (process.env.COMFY_FREE_BEFORE_GEN !== "0") {
    // Keep models resident between consecutive jobs on the SAME preset
    // (e.g. multi-image batch). Preset switch → /free (offload + empty cache)
    // for >14GB-model safety on 16GB. COMFY_FREE_BEFORE_GEN=0 skips entirely.
    if (residentPresetSignature === presetSig && presetSig) {
      onLog(" keeping models resident (same preset; skipping pre-gen free)");
    } else {
      onLog(" emptying XPU cache before generation");
      await freeMemory({ unloadModels: false });   // NOTE: frees VRAM anyway unless we skip; see freeMemory comment
      // resident invalidated inside freeMemory
    }
  }
  const wf = buildWorkflow(preset, opts);
  const jobId = opts && opts.jobId ? String(opts.jobId) : null;
  const comfyLogStart = comfyLogSize();
  if (jobId) jobLog.logJob(jobId, `comfy_log_offset=start=${comfyLogStart}`);

  async function submitAndPoll() {
  onLog("submitting workflow to local ComfyUI");
  const submittedAt = Date.now(); // prompt submitted; hard cap counts from here
  let created;
  try {
    created = await (await api("/prompt", {
      method: "POST", body: { prompt: wf, client_id: "figurine-design" },
    })).json();
  } catch (error) {
    if (jobId) jobLog.logJob(jobId, "ComfyUI prompt error: " + String(error && error.message ? error.message : error));
    if (jobId) jobLog.logJob(jobId, `comfy_log_offset=end=${comfyLogSize()}`);
    throw error;
  }
  const id = created.prompt_id;
  if (!id) throw new Error("ComfyUI did not return prompt_id: " + JSON.stringify(created));
  if (jobId) jobLog.logJob(jobId, `ComfyUI prompt ${id}`);
  onLog(`ComfyUI prompt ${id}`);
  lastProgress = null;
  startProgressWatch();

  const timeoutMs = Number(opts.timeoutMs) || generationTimeoutMs(preset, opts);
  let missingStreak = 0;
  // Progress-aware timeout (see timeoutState): first-step allowance of
  // timeoutMs to the first advance, then stall detection on progress()
  // value/max/prompt_id advances, plus an absolute hard cap. Polling cadence
  // and history/error handling are unchanged.
  let lastAdvanceAt = null;
  let lastSeenProgress = null;
  let timeoutInfo = null;
  while (true) {
    // User cancel: the server interrupts the prompt out-of-band; bail out of
    // the poll loop promptly instead of waiting for history/timeout. The
    // retry predicate in withComfyRetry keeps this from resubmitting.
    if (isCancelled && isCancelled()) {
      if (jobId) jobLog.logJob(jobId, `comfy_log_offset=end=${comfyLogSize()}`);
      throw new Error("ComfyUI generation cancelled by user");
    }
    // progress() is the source of truth; each advance resets the stall clock.
    const p = progress();
    if (progressAdvanced(lastSeenProgress, p)) {
      lastSeenProgress = { prompt_id: p.prompt_id, value: Number(p.value), max: Number(p.max) };
      lastAdvanceAt = Date.now();
    }
    const state = timeoutState({ submittedAt, budgetMs: timeoutMs, lastAdvanceAt, now: Date.now() });
    if (state.abort) { timeoutInfo = state; break; }
    await new Promise((r) => setTimeout(r, 2000));
    const hist = await (await api("/history/" + encodeURIComponent(id))).json();
    const entry = hist[id];
    if (!entry) {
      // A ComfyUI restarted underneath us forgets in-flight prompts: absent
      // from both history and its own queue means this prompt is gone.
      // Treat it as a connection failure so the retry resubmits the workflow.
      missingStreak++;
      if (missingStreak >= 5) {
        let known = false;
        try {
          const q = await (await api("/queue")).json();
          const rows = [...(q.queue_running || []), ...(q.queue_pending || [])];
          known = rows.some((row) => Array.isArray(row) && row[1] === id);
        } catch { /* queue probe failed; treat as lost below */ }
        if (!known) {
          throw new TypeError("fetch failed: prompt " + id + " not found (ComfyUI restarted?)");
        }
        missingStreak = 0;
      }
      continue;
    }
    missingStreak = 0;
    if (entry.status && entry.status.status_str === "error") {
      const failure = extractHistoryError(entry) || { message: "ComfyUI generation failed", detail: "" };
      if (jobId) {
        jobLog.logJob(jobId, `ComfyUI history error: ${failure.message}`);
        if (failure.detail) jobLog.logJob(jobId, failure.detail);
        jobLog.logJob(jobId, `comfy_log_offset=end=${comfyLogSize()}`);
      }
      throw new Error(`ComfyUI generation failed: ${failure.message}`);
    }
    for (const node of Object.values(entry.outputs || {})) {
      const img = node.images && node.images[0];
      if (!img) continue;
      const q = new URLSearchParams({
        filename: img.filename, subfolder: img.subfolder || "", type: img.type || "output",
      });
      const res = await api("/view?" + q.toString());
      if (jobId) {
        jobLog.logJob(jobId, `ComfyUI image saved: ${img.filename}`);
        jobLog.logJob(jobId, `comfy_log_offset=end=${comfyLogSize()}`);
      }
      return { buffer: Buffer.from(await res.arrayBuffer()), filename: img.filename };
    }
  }
  // Timed out: same interrupt + VRAM-free path + log lines as before, with
  // the cause distinguished: first-step timeout vs stall timeout vs hard-cap.
  await stopGeneration();
  const elapsedS = Math.round(timeoutInfo.elapsedMs / 1000);
  let causeText;
  if (timeoutInfo.cause === "first-step") {
    causeText = `first-step timeout: no progress advance within ${Math.round(timeoutInfo.budgetMs / 1000)}s budget`;
  } else if (timeoutInfo.cause === "stall") {
    causeText = `stall timeout: no progress advance for ${Math.round((timeoutInfo.stallElapsedMs ?? timeoutInfo.stallMs) / 1000)}s ` +
      `(stall budget ${Math.round(timeoutInfo.stallMs / 1000)}s)`;
  } else {
    causeText = `hard-cap timeout: ${Math.round(timeoutInfo.hardCapMs / 1000)}s absolute limit reached`;
  }
  if (jobId) {
    jobLog.logJob(jobId, `ComfyUI timeout after ${elapsedS}s (${causeText})`);
    jobLog.logJob(jobId, `comfy_log_offset=end=${comfyLogSize()}`);
  }
  throw new Error(`ComfyUI generation timed out after ${elapsedS}s (${causeText}; prompt ${id} interrupted, VRAM freed)`);
  }

    const result = await withComfyRetry(submitAndPoll, async () => {
      onLog("ComfyUI crashed mid-generation — restarting and retrying once");
      if (jobId) jobLog.logJob(jobId, "ComfyUI crashed mid-generation (connection lost); restarting ComfyUI and retrying once");
      stop();   // invalidates resident-preset signature
      if (!(await ensure())) throw new Error("ComfyUI could not restart after crash");
      // pre-gen /free for THIS job already happened; after a restart nothing is
      // resident; conservative reset (signature would mismatch anyway).
      residentPresetSignature = null;
    }, isCancelled);
    // Success: models for `presetSig` remain loaded in ComfyUI VRAM
    // (ComfyUI would otherwise unload_all_models; we intentionally skipped/let
    // it happen on preset switch, and this job loaded THIS preset).
    residentPresetSignature = presetSig;
    return result;
  } catch (err) {
    // Conservative: ComfyUI unloads all on OOM/exceptions; unknown state.
    residentPresetSignature = null;
    throw err;
  } finally {
    noteGenerateEnd();   // re-arm idle-free timer
  }
}

module.exports = {
  BASE, alive, ensure, stop, comfyArgs, isLowVram, setLowVram, buildWorkflow,
  generationTimeoutMs, extractHistoryError, applyProgressMessage, progress, systemStats,
  interrupt, freeMemory, stopGeneration, stopAllComfy, parseComfyPids, generate, withComfyRetry, isConnectionFailure,
  timeoutState, progressAdvanced, stallMsForBudget, HARD_CAP_MS, recordCrash, crashStats,
  shouldRotateComfyLog,
};
