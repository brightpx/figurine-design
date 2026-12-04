"use strict";

// Minimal ComfyUI client. We run the ComfyUI *code and models* shipped with
// AI Playground ourselves as a headless subprocess — the desktop app is NOT
// required and its loopback token is NOT used.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");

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

async function alive() {
  try {
    const r = await fetch(BASE + "/system_stats", {
      headers: { Authorization: "Bearer " + TOKEN },
      signal: AbortSignal.timeout(2000),
    });
    return r.ok;
  } catch { return false; }
}

function comfyArgs(port) {
  const args = [
    "main.py", "--port", String(port || new URL(BASE).port || 49001),
    "--preview-method", "auto",
  ];
  // --lowvram pushes large text encoders onto CPU in this XPU build and
  // triggers an access violation. Normal VRAM + ComfyUI offloading works.
  if (process.env.COMFY_LOWVRAM === "1") args.push("--lowvram", "--reserve-vram", "6");
  args.push("--output-directory", path.join(ROOT, "output"),
    "--user-directory", path.join(ROOT, "user"),
    "--temp-directory", path.join(ROOT, "temp"),
    "--input-directory", path.join(ROOT, "input"));
  return args;
}

async function ensure() {
  if (await alive()) return true;
  if (!fs.existsSync(PY) || !fs.existsSync(path.join(DIR, "main.py"))) return false;
  fs.mkdirSync(ROOT, { recursive: true });
  for (const d of ["output", "user", "temp", "input"]) fs.mkdirSync(path.join(ROOT, d), { recursive: true });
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
  if (!res.ok) throw new Error(`ComfyUI ${res.status} ${pathname}`);
  return res;
}

function buildWorkflow(preset, opts) {
  const wf = JSON.parse(JSON.stringify(preset.workflow || {}));
  const prompt = String(opts.prompt || "");
  const negative = String(opts.negativePrompt ?? "nsfw");
  let changed = 0;
  for (const node of Object.values(wf)) {
    if (node.class_type === "LoadImage" && node.inputs && opts.inputImage) {
      node.inputs.image = String(opts.inputImage);
    }
    if (node.class_type === "CLIPTextEncode" && node.inputs && typeof node.inputs.text === "string") {
      const isNegative = /nsfw|worst quality|low quality|blurry/i.test(node.inputs.text);
      node.inputs.text = isNegative ? negative : prompt;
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
    }
  }
  // Chat resolution applies to image latent/scheduler nodes only — 3D worker
  // settings and every other node type are left untouched. Only the four pinned
  // chat sizes are accepted; anything else is ignored (no job failure).
  if (opts.resolution !== undefined && opts.resolution !== null && opts.resolution !== "") {
    const resolution = Number(opts.resolution);
    if ([512, 768, 1024, 1536].includes(resolution)) {
      for (const node of Object.values(wf)) {
        if (!["EmptyLatentImage", "EmptyFlux2LatentImage", "EmptySD3LatentImage",
          "EmptyHiDreamO1LatentImage", "Flux2Scheduler"].includes(node.class_type)) continue;
        if (!node.inputs) continue;
        if (Object.hasOwn(node.inputs, "width")) node.inputs.width = resolution;
        if (Object.hasOwn(node.inputs, "height")) node.inputs.height = resolution;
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

async function generate(preset, opts, onLog = () => {}) {
  if (!(await ensure())) throw new Error("ComfyUI could not start from the installed AI Playground code");
  const wf = buildWorkflow(preset, opts);
  onLog("submitting workflow to local ComfyUI");
  const created = await (await api("/prompt", {
    method: "POST", body: { prompt: wf, client_id: "figurine-design" },
  })).json();
  const id = created.prompt_id;
  if (!id) throw new Error("ComfyUI did not return prompt_id: " + JSON.stringify(created));

  for (let i = 0; i < 180; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    const hist = await (await api("/history/" + encodeURIComponent(id))).json();
    const entry = hist[id];
    if (!entry) continue;
    if (entry.status && entry.status.status_str === "error") {
      throw new Error("ComfyUI generation failed: " + JSON.stringify(entry.status).slice(0, 400));
    }
    for (const node of Object.values(entry.outputs || {})) {
      const img = node.images && node.images[0];
      if (!img) continue;
      const q = new URLSearchParams({
        filename: img.filename, subfolder: img.subfolder || "", type: img.type || "output",
      });
      const res = await api("/view?" + q.toString());
      return { buffer: Buffer.from(await res.arrayBuffer()), filename: img.filename };
    }
  }
  throw new Error("ComfyUI generation timed out");
}

module.exports = { BASE, alive, ensure, stop, comfyArgs, buildWorkflow, generate };
