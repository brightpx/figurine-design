"use strict";

// Task 4: Preview + download + delete UI pins.
// - HTML has upload inputs (fullBody/face/extra), heightCm default 10,
//   unchecked consentOnline checkbox + engine picker, Three.js viewer with
//   rotate/zoom + face hint, offline fallback text, local-first notice,
//   Download STL + delete + retry buttons, status polling for
//   queued/running/done/failed.
// - Server serves GET /api/jobs/:id/model (404 until model.stl exists).

const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
// Isolate persistence per test run via temp DATA_DIR (must be set before requiring server).
// Express sendFile denies dotfile path segments (e.g. .worktrees), so keep
// this fixture outside the repo instead of under its working directory.
const tmpDir = path.join(os.tmpdir(), "figurine-ui-test-" + process.pid);
process.env.DATA_DIR = tmpDir;
if (fs.existsSync(tmpDir)) {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
fs.mkdirSync(tmpDir, { recursive: true });

async function main() {
  const html = fs.readFileSync(path.join(ROOT, "public", "index.html"), "utf8");
  const scripts = [...html.matchAll(/<script(?![^>]*type="importmap")(?![^>]*type="module")[^>]*>([\s\S]*?)<\/script>/g)];
  for (const s of scripts) new Function(s[1]);
  const js = scripts.map((s) => s[1]).join("\n");

  // Step 1 (plan): form fields present.
  assert.ok(html.includes("fullBody"), "html must contain fullBody input");
  assert.ok(html.includes('name="face"'), "html must contain face input");
  assert.ok(html.includes('name="extra"'), "html must contain extra input");
  assert.ok(html.includes("consentOnline"), "html must contain consentOnline checkbox");
  assert.ok(html.includes("heightCm"), "html must contain heightCm input");
  assert.ok(html.toLowerCase().includes("three") || html.includes("viewer"), "html must mention three/viewer");

  // Step 5 pin (Review Focus): face-zoom hint.
  assert.ok(html.includes("zoom") || html.includes("ซูม") || html.includes("face"), "html must have zoom/face hint");
  assert.ok(html.includes("pointerdown") && html.includes("pointermove") && html.includes("shiftKey"),
    "viewer must support direct drag on both axes");
  assert.ok(html.includes("แนวนอน") && html.includes("แนวตั้ง"),
    "viewer hint must explain horizontal=Y and vertical=X drag");
  assert.ok(html.includes("camera.up.set(0, 0, 1)") && html.includes("function cameraAngles"),
    "viewer must compute orbit around the model's Z-up vertical axis");
  assert.ok(html.includes("function refreshJobProgress") && html.includes("/api/comfy/progress"),
    "generation progress must come from ComfyUI's real step counter");
  assert.ok(html.includes("uploadBar.value =") && html.includes("removeAttribute(\"value\")"),
    "progress bar must be determinate only when a real percentage exists");
  assert.ok(html.includes("import_glb.py"), "UI must point to textured GLB import path");
  assert.ok(html.includes("localStorage") && html.includes("figurineJobId"),
    "UI must restore the active job after reload");
  assert.ok(html.includes("__pendingModelUrl"),
    "restored done job must load its model once the viewer module is ready");
  assert.ok(html.includes("job.startedAt || job.createdAt"),
    "progress must derive its start time from the job when restarted");
  assert.ok(html.includes('id="glbFile"') && html.includes('id="importGlbBtn"') &&
    html.includes("/api/import-glb"), "UI must have a GLB import button wired to the endpoint");
  assert.ok(html.includes('id="presetTabs"') && html.includes('id="presetModels"') &&
    html.includes("/api/models/download"), "UI must put model downloads inside each preset tab");
  assert.ok(html.includes('id="stopBtn"') && html.includes('fetch("/api/comfy/stop"'),
    "UI must have a stop button that interrupts generation and frees VRAM");
  assert.ok(html.includes('id="gpuGraph"') && html.includes('id="cpuGraph"') &&
    html.includes('id="memGraph"') && html.includes("fetch('/api/metrics')"),
    "fixed header must draw live GPU/CPU/MEM graphs");
  assert.ok(html.includes('position:fixed') && html.includes('padding-top:'),
    "metrics header must be fixed without covering page content");
  assert.ok(html.includes("function attachModelStatusPoll") && html.includes("clearModelPolls(panel)"),
    "model status polling must be re-attached after a page refresh");
  assert.ok(html.includes("/api/models/${encodeURIComponent(m.id)}/status"),
    "restored polls must read each model's live server status");
  assert.ok(html.includes('m.repoId.split("/").pop()'),
    "model labels must include repo name so variants are distinguishable");
  assert.ok(html.includes('id="jobPanelTemplate"') && html.includes("tab-panel"),
    "each tab must own a cloned, independent panel");
  assert.ok(html.includes("cat-") && html.includes("p.description"),
    "tabs must be color-coded by category and carry descriptions");
  assert.ok(html.includes("cat-create-videos") && html.includes(".preset-tabs button[class*='cat-']"),
    "every category including create-videos must have a color");
  assert.ok(html.includes("function renderFormFields") && html.includes('id="glbHost"'),
    "forms must be generated per preset instead of cloned identically");
  assert.ok(html.includes("m.gb") && html.includes("totalGB"),
    "model buttons must show approximate per-model and total download size");
  assert.ok(html.includes('createElement("textarea")') && html.includes("s.label === \"Prompt\""),
    "prompt fields must be textareas on every tab");
  assert.ok(html.includes("originalImage") && html.includes("resultVideo") && html.includes("mediaType"),
    "image/video tabs must show original and result previews and hide the 3D viewer");
  assert.ok(html.includes("/api/jobs/") && html.includes("/media"),
    "generated media must be served from the job media endpoint");
  assert.ok(html.includes("variantSelect") && html.includes("aspectRatio") && html.includes("megapixels") && html.includes("seedRandom"),
    "all tabs must expose variant, device, megapixels, aspect ratio and seed controls");
  assert.ok(html.includes("GROUP_ORDER") && html.includes("group-label"),
    "tabs must be sorted into visible category groups");
  assert.ok(html.includes("/api/translate") && html.includes("แปล TH→EN"),
    "each prompt field must have a Thai-to-English translate button");
  assert.ok(html.includes("modelMissingModal") && html.includes("startMissingDownloads") && html.includes("downloadPercent"),
    "generation must prompt for missing models with download progress");
  assert.ok(html.includes("s.speed") && html.includes("gbById"),
    "download rows must show speed and approximate size");
  assert.ok(html.includes("installedGB") && !html.includes("sizeMB} MB"),
    "installed model sizes must be displayed in GB");
  assert.ok(html.includes("SETTING_HELP") && html.includes('"Seed"'),
    "each parameter must have a Thai explanation");
  assert.ok(html.includes('s.label === "Safety Check"') && html.includes("input.value = 0"),
    "Safety Check must default to 0");
  assert.ok(html.includes('id="generatedImage"') && html.includes("/api/generate-image"),
    "image presets must generate and display an image");
  assert.ok(html.includes('value="hunyuan-xpu" selected') && html.includes('data.set("engine", "hunyuan-xpu")'),
    "engine selector must default to XPU");
  assert.ok(html.includes('id="presetTabs"') && html.includes('id="dynamicSettings"') &&
    html.includes("/api/presets"), "UI must render model-specific settings from preset catalog");
  assert.ok(html.includes('id="presetTabs"') && html.includes("requiredModels"),
    "UI must render one tab per preset with its own model downloads");
  assert.ok(html.includes('id="resolutionPresets"') && js.includes('setAttribute("list", "resolutionPresets")'),
    "Resolution must offer editable preset sizes");
  assert.ok(!js.includes('mediaKind(p) !== "3d"'),
    "all preset tabs must be restored, including image/edit presets");
  assert.ok(js.includes('const is3d = mediaKind(presetForJob)') && js.includes("is3d ?"),
    "height/engine/STL status lines must only show on 3D tabs");
  const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, "preset-catalog.json"), "utf8"));
  const editPreset = catalog.find((p) => p.id === "qwen-image-21-edit");
  assert.ok(editPreset && editPreset.uploadImage && editPreset.category === "edit-images",
    "Qwen-Image-2.1 Edit must be an image-edit preset");
  const sdxl = catalog.find((p) => p.id === "sdxl");
  assert.ok(sdxl && sdxl.variants[0].name === "Quality",
    "HD Image must default to the Quality variant on PC");
  const acer = catalog.find((p) => p.name === "Acer VisionArt");
  assert.ok(acer && acer.unsupported === true && /AICO/.test(acer.unsupportedReason),
    "unsupported Acer-only preset must be flagged with a clear reason");
  assert.ok(html.includes("AICO"), "UI must explain why the Acer preset is unavailable");

  // Height default 10.
  assert.ok(html.includes('value="10"'), "heightCm must default to 10");

  // Consent checkbox defaults to unchecked (local-only default).
  const consentTag = html.match(/<input[^>]*name="consentOnline"[^>]*>/);
  assert.ok(consentTag, "consent checkbox input tag must exist");
  assert.ok(!/checked/.test(consentTag[0]), "consent checkbox must default to unchecked");

  // Engine picker wires the engine field (Task 3 gate: online needs per-job consent).
  assert.ok(html.includes('name="engine"'), "html must contain engine picker");
  assert.ok(html.includes("mock"), "engine picker must offer mock");
  assert.ok(html.includes("cpu-free"), "engine picker must offer cpu-free");
  assert.ok(html.includes("online"), "engine picker must offer online");
  assert.ok(html.includes("hunyuan-xpu"), "engine picker must offer hunyuan-xpu");

  // Viewer container + Three.js CDN + offline fallback text.
  assert.ok(html.includes("viewer"), "html must contain viewer element");
  assert.ok(/unpkg|cdn|three.*\.js/i.test(html), "html must load Three.js from CDN");
  assert.ok(/offline|ออฟไลน์/i.test(html), "html must have offline fallback message");

  // Local-first notice + per-job consent text (Thai).
  assert.ok(html.toLowerCase().includes("local"), "html must state local-first processing");
  assert.ok(/งานนี้|เป็นงาน/.test(html), "html must explain consent applies per job");

  // Buttons: Download STL, delete job, retry/new.
  assert.ok(/download/i.test(html) && html.includes("STL"), "html must have Download STL button");
  assert.ok(html.includes("ลบงาน") || /delete/i.test(html), "html must have delete-job button");
  assert.ok(/เริ่มงานใหม่|ทำใหม่|งานใหม่|retry|new/i.test(html), "html must have retry/new button");

  // Status polling of GET /api/jobs/:id with all four statuses.
  assert.ok(html.includes("/api/jobs/"), "html must poll GET /api/jobs/:id");
  for (const s of ["queued", "running", "done", "failed"]) {
    assert.ok(html.includes(s), `html must handle status ${s}`);
  }
  assert.ok(html.includes("/model"), "html must link the STL model endpoint");

  // Server: model endpoint 404s until model.stl exists, then serves it;
  // delete still removes the job.
  const { app } = require("../server");
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  try {
    const port = server.address().port;
    const base = `http://127.0.0.1:${port}`;

    const form = new FormData();
    form.append("fullBody", new Blob([Buffer.from("fake-image-bytes")], { type: "image/jpeg" }), "full.jpg");
    let res = await fetch(`${base}/api/jobs`, { method: "POST", body: form });
    assert.equal(res.status, 201, `expected 201 creating job, got ${res.status}`);
    const job = await res.json();

    res = await fetch(`${base}/api/jobs/${job.id}`);
    assert.equal(res.status, 200, `expected 200 for job status, got ${res.status}`);

    res = await fetch(`${base}/api/jobs/${job.id}/model`);
    assert.equal(res.status, 404, `expected 404 for missing model, got ${res.status}`);

    fs.writeFileSync(path.join(tmpDir, job.id, "model.stl"), "solid mock\nendsolid mock\n", "utf8");
    res = await fetch(`${base}/api/jobs/${job.id}/model`);
    assert.equal(res.status, 200, `expected 200 for model download, got ${res.status}`);
    assert.ok(String(res.headers.get("content-type") || "").includes("model/stl"), "model must be served as STL");
    assert.ok(String(res.headers.get("content-disposition") || "").includes("attachment"), "model must download as attachment");
    const stl = await res.text();
    assert.ok(stl.includes("solid mock"), "model body must be the STL file");

    res = await fetch(`${base}/api/jobs/does-not-exist/model`);
    assert.ok(res.status === 400 || res.status === 404, `expected 400/404 for malformed job id, got ${res.status}`);

    res = await fetch(`${base}/api/jobs/123e4567-e89b-12d3-a456-426614174000/model`);
    assert.equal(res.status, 404, `expected 404 for unknown job model, got ${res.status}`);

    res = await fetch(`${base}/api/jobs/${job.id}`, { method: "DELETE" });
    assert.equal(res.status, 200, `expected 200 deleting job, got ${res.status}`);
    res = await fetch(`${base}/api/jobs/${job.id}/model`);
    assert.equal(res.status, 404, `expected 404 for model of deleted job, got ${res.status}`);

    // I2 pin: traversal / non-allowlist ids rejected before fs use (400/404, never 200/500).
    // Raw http.request (not fetch) so ".." is sent as-is without client URL normalization.
    async function rawStatus(method, rawPath) {
      return new Promise((resolve, reject) => {
        const req = http.request({ host: "127.0.0.1", port, path: rawPath, method }, (r) => {
          r.resume();
          r.on("end", () => resolve(r.statusCode));
        });
        req.on("error", reject);
        req.end();
      });
    }
    for (const evil of ["..", "%2e%2e", "..evil", "not-a-uuid!!"]) {
      const code = await rawStatus("DELETE", `/api/jobs/${evil}`);
      assert.ok(code === 400 || code === 404, `expected 400/404 for DELETE evil id ${evil}, got ${code}`);
    }
    for (const rawPath of ["/api/jobs/..", "/api/jobs/..evil", "/api/jobs/..evil/model", "/api/jobs/%2e%2e/model"]) {
      const code = await rawStatus("GET", rawPath);
      assert.ok(code === 400 || code === 404, `expected 400/404 for GET ${rawPath}, got ${code}`);
    }
    // jobs.js defense-in-depth: invalid ids throw / return undefined before fs use.
    const jobsMod = require("../jobs");
    assert.throws(() => jobsMod.removeJob(".."), /invalid id/);
    assert.equal(jobsMod.getJob("../etc/passwd"), undefined);
    // DATA_DIR root survives traversal attempts.
    assert.ok(fs.existsSync(tmpDir), "DATA_DIR root must survive traversal attempts");

    // I3 pin: fileFilter requires ext AND mimetype (AND, not OR).
    // .exe with spoofed image/* mimetype must be rejected.
    async function postFile(name, type, bytes) {
      const f = new FormData();
      f.append("fullBody", new Blob([Buffer.from(bytes)], { type }), name);
      const r = await fetch(`${base}/api/jobs`, { method: "POST", body: f });
      let b = {};
      try {
        b = await r.json();
      } catch {
        b = {};
      }
      return { status: r.status, body: b };
    }
    let bad = await postFile("evil.exe", "image/jpeg", "MZ-fake-bytes");
    assert.equal(bad.status, 400, `expected 400 for .exe with spoofed image mimetype, got ${bad.status}`);
    bad = await postFile("notes.txt", "text/plain", "hello");
    assert.equal(bad.status, 400, `expected 400 for non-image upload, got ${bad.status}`);
    bad = await postFile("evil.png", "application/x-msdownload", "MZ-fake-bytes");
    assert.equal(bad.status, 400, `expected 400 for image ext + non-image mimetype, got ${bad.status}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  console.log("figurine-ui tests PASS");
}

main()
  .then(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  })
  .catch((err) => {
    console.error("figurine-ui tests FAIL", err);
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
    process.exit(1);
  });
