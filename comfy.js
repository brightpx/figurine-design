"use strict";

// Minimal ComfyUI client for the AI Playground backend installed on this PC.
// The loopback token is written to the newest aip-*.log on each app start.
const fs = require("node:fs");
const path = require("node:path");

const BASE = "http://127.0.0.1:49000";
const LOG_DIR = "C:\\Users\\Possawee\\AppData\\Local\\ai-playground\\config";

function token() {
  let files = [];
  try {
    files = fs.readdirSync(LOG_DIR).filter((f) => /^aip-.*\.log$/.test(f))
      .map((f) => ({ f, t: fs.statSync(path.join(LOG_DIR, f)).mtimeMs }))
      .sort((a, b) => b.t - a.t);
  } catch { return null; }
  for (const { f } of files) {
    try {
      const text = fs.readFileSync(path.join(LOG_DIR, f), "utf8");
      const m = text.match(/AIPG_LOOPBACK_TOKEN=([0-9a-f]+)/i);
      if (m) return m[1];
    } catch { /* keep looking */ }
  }
  return null;
}

async function api(pathname, { method = "GET", body } = {}) {
  const t = token();
  if (!t) throw new Error("AI Playground loopback token not found — open the app first");
  const res = await fetch(BASE + pathname, {
    method,
    headers: {
      "Authorization": "Bearer " + t,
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
    if (node.class_type === "CLIPTextEncode" && node.inputs && typeof node.inputs.text === "string") {
      const isNegative = /nsfw|worst quality|low quality|blurry/i.test(node.inputs.text);
      node.inputs.text = isNegative ? negative : prompt;
      changed++;
    }
    if (node.class_type === "KSampler" && node.inputs) {
      if (opts.steps !== undefined) node.inputs.steps = Number(opts.steps);
      if (opts.cfg !== undefined) node.inputs.cfg = Number(opts.cfg);
      if (Number(node.inputs.seed) < 0) node.inputs.seed = Math.floor(Math.random() * 2 ** 53);
    }
  }
  if (!changed) throw new Error("workflow has no CLIPTextEncode prompt node");
  return wf;
}

async function generate(preset, opts, onLog = () => {}) {
  const wf = buildWorkflow(preset, opts);
  onLog("submitting workflow to ComfyUI");
  const created = await (await api("/prompt", {
    method: "POST",
    body: { prompt: wf, client_id: "figurine-design" },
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

module.exports = { token, buildWorkflow, generate, BASE };
