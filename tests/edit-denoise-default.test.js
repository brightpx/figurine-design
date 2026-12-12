// tests/edit-denoise-default.test.js — mask-less edit presets must default to
// a source-anchored denoise instead of the workflow's full repaint (1.0).
// A caller-provided denoise always wins.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");

async function waitForDone(base, id) {
  for (let i = 0; i < 200; i++) {
    const res = await fetch(base + "/api/jobs/" + id);
    if (res.ok) {
      const job = await res.json();
      if (job.status === "done" || job.status === "failed") return job;
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("job did not settle: " + id);
}

function editForm(presetId, params) {
  const form = new FormData();
  form.append("fullBody", new Blob(["edit-src-bytes"], { type: "image/png" }), "src.png");
  form.append("presetId", presetId);
  form.append("params", JSON.stringify({ prompt: "remove the person", resolution: 1024, ...(params || {}) }));
  return form;
}

async function main() {
  const DATA_DIR = path.join(os.tmpdir(), "figurine-edit-denoise-" + process.pid);
  const comfyPath = path.join(ROOT, "comfy.js");
  const catalogPath = require.resolve("../model-catalog");
  const GB = 1024 ** 3;
  const realComfyEntry = require.cache[comfyPath];
  const realCatalogEntry = require.cache[catalogPath];
  const realCatalog = require("../model-catalog");
  const presetCatalog = require("../preset-catalog");
  const installedNames = new Set();
  for (const r of (presetCatalog.get("qwen-image-21-edit-bf16").requiredModels || [])) {
    installedNames.add(r.model);
  }
  const stubList = () => realCatalog.all().map((e) => ({
    ...e,
    installed: installedNames.has(e.name),
    localPath: realCatalog.installedPath(e),
    sizeMB: 0,
  }));
  require.cache[catalogPath] = {
    id: catalogPath, filename: catalogPath, loaded: true,
    exports: { ...realCatalog, list: stubList, get: (id) => stubList().find((m) => m.id === id) },
    children: [], paths: [],
  };
  const genCalls = [];
  require.cache[comfyPath] = {
    id: comfyPath, filename: comfyPath, loaded: true,
    exports: {
      ensure: async () => true,
      systemStats: async () => ({
        devices: [{ name: "xpu:0", torch_vram_total: 32 * GB, torch_vram_free: 16 * GB }],
      }),
      generate: async (preset, opts) => {
        genCalls.push({ presetId: preset && preset.id, opts: { ...(opts || {}) } });
        return { filename: "image.png", buffer: Buffer.from("png-bytes-edit") };
      },
    },
    children: [], paths: [],
  };
  delete require.cache[path.join(ROOT, "server.js")];
  delete require.cache[path.join(ROOT, "jobs.js")];
  process.env.DATA_DIR = DATA_DIR;
  const server = require("../server");
  const listener = server.start(0);
  await new Promise((resolve) => listener.once("listening", resolve));
  const base = `http://127.0.0.1:${listener.address().port}`;
  try {
    // No caller denoise on a mask-less edit preset: source-anchored default.
    const res = await fetch(base + "/api/generate-edit", {
      method: "POST", body: editForm("qwen-image-21-edit-bf16"),
    });
    assert.equal(res.status, 202, "edit job accepted, got " + res.status);
    const created = await res.json();
    const done = await waitForDone(base, created.id);
    assert.equal(done.status, "done", "edit job settles done");
    assert.equal(genCalls.length, 1, "one ComfyUI prompt submitted");
    assert.equal(genCalls[0].opts.denoise, 0.6,
      "mask-less edit defaults to source-anchored denoise 0.6, got " + genCalls[0].opts.denoise);
    // Explicit caller denoise wins over the default.
    const res2 = await fetch(base + "/api/generate-edit", {
      method: "POST", body: editForm("qwen-image-21-edit-bf16", { denoise: 0.9 }),
    });
    assert.equal(res2.status, 202);
    const created2 = await res2.json();
    await waitForDone(base, created2.id);
    assert.equal(genCalls[1].opts.denoise, 0.9, "explicit denoise wins, got " + genCalls[1].opts.denoise);
  } finally {
    await new Promise((resolve) => listener.close(resolve));
    if (typeof listener.stopRunner === "function") listener.stopRunner();
    delete process.env.DATA_DIR;
    if (realComfyEntry) require.cache[comfyPath] = realComfyEntry;
    else delete require.cache[comfyPath];
    if (realCatalogEntry) require.cache[catalogPath] = realCatalogEntry;
    else delete require.cache[catalogPath];
    try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch (_) {}
  }
}

main().then(
  () => console.log("figurine-edit-denoise tests PASS"),
  (err) => { console.error(err); process.exit(1); },
);
