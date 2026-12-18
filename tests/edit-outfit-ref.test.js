// tests/edit-outfit-ref.test.js — dual-reference outfit edit: POST
// /api/generate-edit accepts a second `refImage` file, stages it as
// edit-*-refimage.<ext> in the ComfyUI input dir, and passes it through
// job.params.refImage into comfy.generate opts (opts.refImage). Without a
// refImage the single-image path is unchanged (opts.refImage undefined).
// Steering keys off the PERSON image only, never the ref: a square-1024
// person photo steers to the 768 budget even with a ref present, and a
// square-1024 ref alone never moves the budget.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const zlib = require("node:zlib");

const ROOT = path.join(__dirname, "..");

// Minimal valid PNG bytes with the given IHDR dims (the app reads dims,
// never decodes uploads in these tests).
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

function editForm(presetId, withRef) {
  const form = new FormData();
  // Two distinct PNG payloads: the server must not confuse them.
  form.append("fullBody", new Blob(["person-photo-bytes"], { type: "image/png" }), "person.png");
  if (withRef) {
    form.append("refImage", new Blob(["outfit-reference-bytes"], { type: "image/png" }), "outfit.png");
  }
  form.append("presetId", presetId);
  form.append("params", JSON.stringify({ prompt: "change the outfit", resolution: 1024 }));
  return form;
}

// Same shape with real decodable dims: the steering decision reads the
// PERSON (fullBody) IHDR dims, never the ref dims.
function editFormDims(presetId, personW, personH, refW, refH, withRef) {
  const form = new FormData();
  form.append("fullBody", new Blob([fakePng(personW, personH)], { type: "image/png" }), "person.png");
  if (withRef) {
    form.append("refImage", new Blob([fakePng(refW, refH)], { type: "image/png" }), "outfit.png");
  }
  form.append("presetId", presetId);
  form.append("params", JSON.stringify({ prompt: "change the outfit", resolution: 1024 }));
  return form;
}

async function main() {
  const DATA_DIR = path.join(os.tmpdir(), "figurine-edit-outfit-ref-" + process.pid);
  const comfyPath = path.join(ROOT, "comfy.js");
  const catalogPath = require.resolve("../model-catalog");
  const GB = 1024 ** 3;
  const realComfyEntry = require.cache[comfyPath];
  const realCatalogEntry = require.cache[catalogPath];
  const realCatalog = require("../model-catalog");
  const presetCatalog = require("../preset-catalog");
  const installedNames = new Set();
  for (const r of (presetCatalog.get("qwen-image-21-outfit-edit").requiredModels || [])) {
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
        return { filename: "image.png", buffer: Buffer.from("png-bytes-outfit") };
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
    // Dual-image request: both files accepted, refImage flows to ComfyUI opts.
    const res = await fetch(base + "/api/generate-edit", {
      method: "POST", body: editForm("qwen-image-21-outfit-edit", true),
    });
    assert.equal(res.status, 202, "dual-image edit accepted, got " + res.status);
    const created = await res.json();
    const done = await waitForDone(base, created.id);
    assert.equal(done.status, "done", "dual-image edit settles done");
    assert.equal(genCalls.length, 1, "one ComfyUI prompt submitted");
    const opts = genCalls[0].opts;
    assert.equal(typeof opts.refImage, "string", "opts.refImage is staged, got " + opts.refImage);
    assert.ok(opts.refImage.endsWith(".png"), "refImage keeps its extension, got " + opts.refImage);
    assert.notEqual(opts.refImage, opts.inputImage, "refImage differs from inputImage");
    const stagedRef = path.join(DATA_DIR, "comfy", "input", path.basename(opts.refImage));
    assert.ok(fs.existsSync(stagedRef), "staged refImage file exists: " + stagedRef);
    // Outfit swap template: the author's fixed sentence keeps identity/pose/
    // background and replaces only the clothes; user text is the outfit.
    const prompt = String(genCalls[0].opts.prompt || "");
    assert.ok(prompt.startsWith("Dress the person in image 1 in "),
      "outfit prompt uses the swap template, got " + prompt);
    assert.ok(prompt.includes("Keep their face, hair, hands, pose and the background exactly the same."),
      "outfit prompt pins identity/pose/background, got " + prompt);
    assert.ok(prompt.includes("Replace everything they wear."),
      "outfit prompt asks for the old clothes to come off, got " + prompt);
    // Idempotent: re-applying editParams (retry path) must not duplicate it.
    const once = server.editParams("qwen-image-21-outfit-edit", { prompt: "เปลี่ยนชุดเด็ก" }).prompt;
    const twice = server.editParams("qwen-image-21-outfit-edit", { prompt: once }).prompt;
    assert.equal(twice, once, "template applies exactly once, got " + twice);
    // Empty prompt falls back to the second image as the outfit source.
    assert.ok(server.editParams("qwen-image-21-outfit-edit", {}).prompt
      .includes("the outfit shown in image 2"), "empty prompt falls back to image 2");
    // Base-model schedule: 25 steps default, cfg 1 default / 2.5 honored.
    assert.equal(server.editParams("qwen-image-21-outfit-edit", { prompt: "x" }).steps, 25,
      "outfit-swap defaults to 25 steps");
    assert.equal(server.editParams("qwen-image-21-outfit-edit", { prompt: "x" }).cfg, 1,
      "outfit-swap defaults to cfg 1");
    assert.equal(server.editParams("qwen-image-21-outfit-edit", { prompt: "x", cfg: 2.5 }).cfg, 2.5,
      "outfit-swap honors cfg 2.5");
    // Two-people preset: user text leads, the both-present guard is appended
    // once and both image tokens are ensured.
    const tp = server.editParams("qwen-image-21-two-people", { prompt: "ให้ยืนข้างกันบนหาด" });
    assert.ok(String(tp.prompt).startsWith("ให้ยืนข้างกันบนหาด"), "user text leads, got " + tp.prompt);
    assert.ok(tp.prompt.includes("<image1>") && tp.prompt.includes("<image2>"),
      "two-people references both images, got " + tp.prompt);
    assert.ok(tp.prompt.includes("Show both people together in one scene"),
      "two-people pins both people present, got " + tp.prompt);
    assert.equal(server.editParams("qwen-image-21-two-people", { prompt: tp.prompt }).prompt, tp.prompt,
      "two-people guard applies exactly once");
    assert.ok(server.editParams("qwen-image-21-two-people", {}).prompt.includes("Put both people in one scene."),
      "empty two-people prompt falls back to the both-people default");
    // Source endpoint still serves the FIRST source (unchanged).
    const src = await fetch(base + "/api/jobs/" + created.id + "/source");
    assert.equal(src.status, 200, "source endpoint serves the first image, got " + src.status);
    // Missing refImage: single-image path unchanged.
    const res2 = await fetch(base + "/api/generate-edit", {
      method: "POST", body: editForm("qwen-image-21-outfit-edit", false),
    });
    assert.equal(res2.status, 202, "single-image edit accepted, got " + res2.status);
    const created2 = await res2.json();
    await waitForDone(base, created2.id);
    assert.equal(genCalls[1].opts.refImage, undefined,
      "no refImage upload means no opts.refImage, got " + genCalls[1].opts.refImage);
    // Steering keys off the PERSON image even with a ref present: square
    // 1024x1024 person + square 1024x1024 ref steers to the 768 budget.
    const res3 = await fetch(base + "/api/generate-edit", {
      method: "POST", body: editFormDims("qwen-image-21-outfit-edit", 1024, 1024, 1024, 1024, true),
    });
    assert.equal(res3.status, 202, "square-person dual edit accepted, got " + res3.status);
    const created3 = await res3.json();
    await waitForDone(base, created3.id);
    assert.equal(genCalls[2].opts.resolution, 768,
      "square-1024 person steers to 768 with a ref present, got " + genCalls[2].opts.resolution);
    assert.equal(typeof genCalls[2].opts.refImage, "string",
      "refImage still flows when steering applies, got " + genCalls[2].opts.refImage);
    // A square 1024x1024 REF image alone never moves the budget: non-square
    // person + square ref keeps the requested 1024.
    const res4 = await fetch(base + "/api/generate-edit", {
      method: "POST", body: editFormDims("qwen-image-21-outfit-edit", 672, 1024, 1024, 1024, true),
    });
    assert.equal(res4.status, 202, "non-square-person dual edit accepted, got " + res4.status);
    const created4 = await res4.json();
    await waitForDone(base, created4.id);
    assert.equal(genCalls[3].opts.resolution, 1024,
      "square ref must not move the budget for a non-square person, got " + genCalls[3].opts.resolution);
    assert.equal(typeof genCalls[3].opts.refImage, "string",
      "refImage still flows when steering does not apply, got " + genCalls[3].opts.refImage);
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
  () => console.log("figurine-edit-outfit-ref tests PASS"),
  (err) => { console.error(err); process.exit(1); },
);
