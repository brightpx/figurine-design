// tests/edit-denoise-default.test.js — mask-less edit presets pass no
// denoise unless the caller gives one (the workflow default of 1 applies).
// Caller-provided denoise always wins. Square-1024 Qwen references steer
// to the 768 budget.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const zlib = require("node:zlib");

const ROOT = path.join(__dirname, "..");

// Minimal valid PNG bytes with the given IHDR dims (header-only: the app
// reads dims, never decodes uploads in these tests).
function crc32Table() {
  const t = new Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
}
const CRC_TABLE = crc32Table();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([td, data])));
  return Buffer.concat([len, td, data, crc]);
}
function fakePng(w, h) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 2;
  const scan = Buffer.alloc(1 + w * 3, 0);
  const idat = zlib.deflateSync(Buffer.concat([scan]));
  return Buffer.concat([sig, chunk("IHDR", ihdr), chunk("IDAT", idat), chunk("IEND", Buffer.alloc(0))]);
}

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
  // Pure unit pins (no server): steering math + dims parsing.
  {
    delete require.cache[path.join(ROOT, "server.js")];
    const server = require("../server");
    assert.equal(server.qwenSafeResolution({ w: 1024, h: 1024 }, 1024), 768,
      "square-1024 Qwen reference steers to the clean 768 budget");
    assert.equal(server.qwenSafeResolution({ w: 672, h: 1024 }, 1024), 1024,
      "non-square reference keeps the requested budget");
    assert.equal(server.qwenSafeResolution({ w: 1024, h: 1024 }, 768), 768,
      "768 budget is already safe");
    assert.equal(server.qwenSafeResolution({ w: 1536, h: 1536 }, 1536), 1536,
      "only the proven-broken 1024x1024 case steers");
    assert.equal(server.qwenSafeResolution(null, 1024), 1024, "unknown dims fail open");
    const tmpIcon = path.join(os.tmpdir(), "figurine-dims-" + process.pid + ".png");
    fs.writeFileSync(tmpIcon, fakePng(1024, 1024));
    assert.deepEqual(server.readImageDims(tmpIcon), { w: 1024, h: 1024 }, "PNG dims parsed");
    fs.writeFileSync(tmpIcon, Buffer.from("not an image"));
    assert.equal(server.readImageDims(tmpIcon), null, "garbage fails open");
    assert.equal(server.readImageDims(tmpIcon + ".missing"), null, "missing file fails open");
    fs.rmSync(tmpIcon, { force: true });
  }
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
    // No caller denoise on a mask-less edit preset: no override, the
    // workflow default (1.0) applies.
    const res = await fetch(base + "/api/generate-edit", {
      method: "POST", body: editForm("qwen-image-21-edit-bf16"),
    });
    assert.equal(res.status, 202, "edit job accepted, got " + res.status);
    const created = await res.json();
    const done = await waitForDone(base, created.id);
    assert.equal(done.status, "done", "edit job settles done");
    assert.equal(genCalls.length, 1, "one ComfyUI prompt submitted");
    assert.equal(genCalls[0].opts.denoise, undefined,
      "mask-less edit passes no denoise (workflow default applies), got " + genCalls[0].opts.denoise);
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

  // Distilled presets (Kontext here) also pass no denoise: nothing overrides
  // the workflow default. Square-1024 Qwen sources steer to the 768 budget.
  {
    const DATA2_DIR = path.join(os.tmpdir(), "figurine-edit-distilled-" + process.pid);
    const installed2 = new Set();
    for (const r of (presetCatalog.get("flux-kontext").requiredModels || [])) {
      installed2.add(r.model);
    }
    const stubList2 = () => realCatalog.all().map((e) => ({
      ...e,
      installed: installed2.has(e.name),
      localPath: realCatalog.installedPath(e),
      sizeMB: 0,
    }));
    require.cache[catalogPath] = {
      id: catalogPath, filename: catalogPath, loaded: true,
      exports: { ...realCatalog, list: stubList2, get: (id) => stubList2().find((m) => m.id === id) },
      children: [], paths: [],
    };
    const genCalls2 = [];
    require.cache[comfyPath] = {
      id: comfyPath, filename: comfyPath, loaded: true,
      exports: {
        ensure: async () => true,
        systemStats: async () => ({ devices: [{ name: "xpu:0" }] }),
        generate: async (preset, opts) => {
          genCalls2.push({ presetId: preset && preset.id, opts: { ...(opts || {}) } });
          return { filename: "image.png", buffer: Buffer.from("png-bytes-kontext") };
        },
      },
      children: [], paths: [],
    };
    delete require.cache[path.join(ROOT, "server.js")];
    delete require.cache[path.join(ROOT, "jobs.js")];
    process.env.DATA_DIR = DATA2_DIR;
    const server2 = require("../server");
    const listener2 = server2.start(0);
    await new Promise((resolve) => listener2.once("listening", resolve));
    const base2 = `http://127.0.0.1:${listener2.address().port}`;
    try {
      const squareForm = () => {
        const form = new FormData();
        form.append("fullBody", new Blob([fakePng(1024, 1024)], { type: "image/png" }), "square.png");
        form.append("presetId", "flux-kontext");
        form.append("params", JSON.stringify({ prompt: "change it", resolution: 1024 }));
        return form;
      };
      const res = await fetch(base2 + "/api/generate-edit", { method: "POST", body: squareForm() });
      assert.equal(res.status, 202, "distilled edit accepted, got " + res.status);
      const created = await res.json();
      const done = await waitForDone(base2, created.id);
      assert.equal(done.status, "done", "distilled edit settles done");
      assert.equal(genCalls2.length, 1, "one ComfyUI prompt submitted");
      assert.equal(genCalls2[0].opts.denoise, undefined,
        "distilled preset keeps workflow denoise 1 (no 0.6 default), got " + genCalls2[0].opts.denoise);
    } finally {
      await new Promise((resolve) => listener2.close(resolve));
      if (typeof listener2.stopRunner === "function") listener2.stopRunner();
      delete process.env.DATA_DIR;
      if (realComfyEntry) require.cache[comfyPath] = realComfyEntry;
      else delete require.cache[comfyPath];
      if (realCatalogEntry) require.cache[catalogPath] = realCatalogEntry;
      else delete require.cache[catalogPath];
      try { fs.rmSync(DATA2_DIR, { recursive: true, force: true }); } catch (_) {}
    }
  }

  // Square-1024 Qwen source steers the job to the 768 budget (denoise 0.6 kept).
  {
    const DATA3_DIR = path.join(os.tmpdir(), "figurine-edit-steer-" + process.pid);
    const installed3 = new Set();
    for (const r of (presetCatalog.get("qwen-image-21-edit-bf16").requiredModels || [])) {
      installed3.add(r.model);
    }
    const stubList3 = () => realCatalog.all().map((e) => ({
      ...e,
      installed: installed3.has(e.name),
      localPath: realCatalog.installedPath(e),
      sizeMB: 0,
    }));
    require.cache[catalogPath] = {
      id: catalogPath, filename: catalogPath, loaded: true,
      exports: { ...realCatalog, list: stubList3, get: (id) => stubList3().find((m) => m.id === id) },
      children: [], paths: [],
    };
    const genCalls3 = [];
    require.cache[comfyPath] = {
      id: comfyPath, filename: comfyPath, loaded: true,
      exports: {
        ensure: async () => true,
        systemStats: async () => ({ devices: [{ name: "xpu:0" }] }),
        generate: async (preset, opts) => {
          genCalls3.push({ presetId: preset && preset.id, opts: { ...(opts || {}) } });
          return { filename: "image.png", buffer: Buffer.from("png-bytes-steer") };
        },
      },
      children: [], paths: [],
    };
    delete require.cache[path.join(ROOT, "server.js")];
    delete require.cache[path.join(ROOT, "jobs.js")];
    process.env.DATA_DIR = DATA3_DIR;
    const server3 = require("../server");
    const listener3 = server3.start(0);
    await new Promise((resolve) => listener3.once("listening", resolve));
    const base3 = `http://127.0.0.1:${listener3.address().port}`;
    try {
      const form = new FormData();
      form.append("fullBody", new Blob([fakePng(1024, 1024)], { type: "image/png" }), "square.png");
      form.append("presetId", "qwen-image-21-edit-bf16");
      form.append("params", JSON.stringify({ prompt: "change it", resolution: 1024 }));
      const res = await fetch(base3 + "/api/generate-edit", { method: "POST", body: form });
      assert.equal(res.status, 202, "square-source edit accepted, got " + res.status);
      const created = await res.json();
      await waitForDone(base3, created.id);
      assert.equal(genCalls3.length, 1, "one ComfyUI prompt submitted");
      assert.equal(genCalls3[0].opts.resolution, 768,
        "square-1024 Qwen reference steers to the 768 budget, got " + genCalls3[0].opts.resolution);
      assert.equal(genCalls3[0].opts.denoise, undefined, "no denoise default (workflow 1.0 applies)");
    } finally {
      await new Promise((resolve) => listener3.close(resolve));
      if (typeof listener3.stopRunner === "function") listener3.stopRunner();
      delete process.env.DATA_DIR;
      if (realComfyEntry) require.cache[comfyPath] = realComfyEntry;
      else delete require.cache[comfyPath];
      if (realCatalogEntry) require.cache[catalogPath] = realCatalogEntry;
      else delete require.cache[catalogPath];
      try { fs.rmSync(DATA3_DIR, { recursive: true, force: true }); } catch (_) {}
    }
  }
}

main().then(
  () => console.log("figurine-edit-denoise tests PASS"),
  (err) => { console.error(err); process.exit(1); },
);
