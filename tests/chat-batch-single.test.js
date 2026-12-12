// tests/chat-batch-single.test.js — single-prompt multi-image batch: one server
// job with per-unit progress. Client sends exactly ONE POST when >1 files are
// attached (exactly-one path stays legacy); the server runs one serial job
// with units[] plus per-unit image/retry endpoints.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const js = fs.readFileSync(path.join(ROOT, "public", "chat.js"), "utf8");

new Function(js); // must parse

// ---- Minimal chat VM harness (same shape as tests/chat-flow.test.js) --------
function fakeEl(tag) {
  const el = {
    tagName: String(tag || "").toUpperCase(),
    children: [],
    attrs: {},
    className: "",
    classList: {
      set: new Set(),
      add(c) { this.set.add(c); },
      remove(c) { this.set.delete(c); },
      contains(c) { return this.set.has(c); },
    },
    style: {},
    dataset: {},
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; },
    removeAttribute(k) { delete this.attrs[k]; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    appendChild(c) { this.children.push(c); c.parentElement = this; return c; },
    removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); return c; },
    replaceChildren(...n) { this.children = []; n.forEach((x) => this.appendChild(x)); },
    contains(node) {
      let cur = node;
      while (cur) { if (cur === this) return true; cur = cur.parentElement; }
      return false;
    },
    dispatchEvent(ev) {
      (this.dispatched = this.dispatched || []).push(ev);
      const fn = this.listeners && ev && this.listeners[ev.type];
      if (typeof fn === "function") fn(ev);
      return true;
    },
    insertBefore(node, ref) {
      const i = this.children.indexOf(ref);
      if (i >= 0) this.children.splice(i, 0, node); else this.children.push(node);
      node.parentElement = this;
      return node;
    },
    addEventListener(t, fn) { (this.listeners = this.listeners || {})[t] = fn; },
    focus() { this.focused = true; },
    click() { const fn = this.listeners && this.listeners.click; if (typeof fn === "function") fn({}); },
    value: "", textContent: "", label: "", title: "", disabled: false, hidden: false,
    files: [], parentElement: null, scrollTop: 0, scrollHeight: 100,
  };
  Object.defineProperty(el, "firstChild", { get() { return this.children[0] || null; } });
  return el;
}

function canvasEl() {
  const el = fakeEl("canvas");
  el.width = 0;
  el.height = 0;
  el.getContext = () => ({ drawImage() {} });
  el.toDataURL = () => "";
  el.toBlob = (cb, type) => {
    el.lastBlobType = type;
    if (typeof cb === "function") cb(new Blob(["mask-png"], { type: "image/png" }));
  };
  el.getBoundingClientRect = () => ({ left: 0, top: 0, width: el.width || 1, height: el.height || 1 });
  return el;
}

const ELEMENT_IDS = [
  "chatApp", "chatMessages", "chatModelPicker", "chatResolution", "chatComposer",
  "chatAttach", "chatAttachButton", "chatPrompt", "chatSend", "chatClear",
  "chatModelStrength", "chatVividness", "chatActiveNotice", "chatAttachPreviewWrap",
  "chatAttachPreview", "chatAttachRemove", "chatTranslate", "chatLightbox",
  "chatLightboxClose", "chatLightboxImage", "chatLightboxCaption", "chatSidebar",
  "chatNewSession", "chatSessionList", "chatSidebarToggle", "chatSidebarBackdrop",
  "chatSettings", "chatSettingsToggle", "chatProfileName",
  "chatSteps",
  "chatModelButton", "chatModelPanel", "chatModelSearch", "chatModelList",
  "chatQueuePill",
  "chatMaskPaint", "chatMaskIndicator",
  "chatAttachStrip", "chatBatchStrip",
];

function makeEls() {
  const els = {};
  for (const id of ELEMENT_IDS) els[id] = fakeEl("div");
  els.chatResolution.value = "1024";
  els.chatAttach.parentElement = fakeEl("label");
  els.chatProfileName.value = "";
  return els;
}

const flush = async (n) => {
  const count = n || 40;
  for (let i = 0; i < count; i++) await new Promise((r) => setImmediate(r));
};

// Fake timers: poll/debounce timers created in the VM never fire and never
// hold the process open (chat-flow.test.js uses the same shape).
function createTimers() {
  const pending = new Map();
  let nextId = 1;
  return {
    setTimeout(fn, ms) { const id = nextId++; pending.set(id, { fn, ms: Number(ms) || 0 }); return id; },
    clearTimeout(id) { pending.delete(id); },
    pending() { return pending.size; },
  };
}

function ok(data, status) {
  return Promise.resolve({ ok: true, status: status || 200, json: () => Promise.resolve(data) });
}

function png(name, content) {
  const b = new Blob([content], { type: "image/png" });
  b.name = name;
  return b;
}

// One seeded session; PUT persists into the same record.
function bootClient({ preset, extraPresets } = {}) {
  const els = makeEls();
  const calls = [];
  const timers = createTimers();
  const presets = [preset].concat(extraPresets || []);
  const session = {
    id: "s1", title: "แชทใหม่", owner: "", messages: [],
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  };
  const fetchStub = (url, fetchOptions) => {
    const u = String(url);
    const method = String((fetchOptions && fetchOptions.method) || "GET").toUpperCase();
    calls.push({ url: u, opts: fetchOptions, method });
    if (u === "/api/presets") return ok({ presets });
    if (u.includes("/requirements")) return ok({ missing: [] });
    if (u === "/api/generate-batch") {
      return ok({
        id: "batch-1", status: "queued",
        units: [{ index: 0, status: "queued" }, { index: 1, status: "queued" }, { index: 2, status: "queued" }],
      }, 201);
    }
    if (u === "/api/generate-image" || u === "/api/generate-edit") return ok({ id: "job-x", status: "queued" });
    if (u === "/api/jobs" && method === "POST") return ok({ id: "job-m", status: "queued" });
    if (u === "/api/jobs/queue") return ok({ queued: 0, running: 0 });
    if (u.startsWith("/api/jobs/")) return ok({ id: "job-x", status: "running" });
    if (u === "/api/chats?owner=") {
      return ok([{ ...session, messageCount: session.messages.length }]);
    }
    if (u === "/api/chats/s1" && method === "PUT") {
      try {
        const body = JSON.parse(String(fetchOptions.body || "{}"));
        if (Array.isArray(body.messages)) session.messages = body.messages;
        if (body.title !== undefined) session.title = body.title;
      } catch (_) { /* keep */ }
      session.updatedAt = new Date().toISOString();
      return ok({ ...session, messageCount: session.messages.length });
    }
    if (u === "/api/chats/s1") return ok({ ...session });
    if (u.includes("/api/comfy/progress")) return ok({});
    if (u === "/api/comfy/health") return ok({ up: true, lowVram: false, degraded: false, crashesLastHour: 0 });
    return ok({});
  };
  const sandbox = {
    window: {
      ChatContext: require("../public/chat-context"),
      innerWidth: 390,
      URL: { createObjectURL: () => "", revokeObjectURL: () => {} },
      addEventListener() {},
    },
    document: {
      getElementById: (id) => els[id] || null,
      createElement: (tag) => (String(tag).toLowerCase() === "canvas" ? canvasEl() : fakeEl(tag)),
      querySelector: () => null,
      querySelectorAll: () => [],
      body: fakeEl("body"),
      documentElement: { style: {} },
      visibilityState: "visible",
      addEventListener() {},
    },
    localStorage: {
      store: {},
      getItem(k) { return Object.prototype.hasOwnProperty.call(this.store, k) ? this.store[k] : null; },
      setItem(k, v) { this.store[k] = String(v); },
      removeItem(k) { delete this.store[k]; },
    },
    fetch: fetchStub,
    Promise,
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    console,
    FormData, Blob,
    createImageBitmap: async () => ({ width: 100, height: 100, close() {} }),
  };
  vm.runInNewContext(js, sandbox);
  return { els, calls, sandbox, session };
}

const IMAGE_PRESET = {
  id: "krea2-turbo", name: "Krea 2 Turbo",
  category: "create-images", mediaType: "image", unsupported: false,
};
const MODEL3D_PRESET = {
  id: "hunyuan3d-21", name: "Hunyuan3D",
  category: "edit-images", mediaType: "model3d", unsupported: false,
};

async function clientTests() {
  // A: 3 attached files -> exactly ONE POST to /api/generate-batch.
  {
    const t = bootClient({ preset: IMAGE_PRESET });
    await flush(30);
    t.els.chatModelPicker.value = "krea2-turbo";
    t.els.chatPrompt.value = "แมวสามตัว";
    t.els.chatAttach.files = [png("a0.png", "img0"), png("a1.png", "img1"), png("a2.png", "img2")];
    t.els.chatAttach.listeners.change();
    t.els.chatComposer.listeners.submit({ preventDefault() {} });
    await flush(60);
    const batch = t.calls.filter((c) => c.url === "/api/generate-batch" && c.method === "POST");
    assert.equal(batch.length, 1, "3 files must POST /api/generate-batch exactly once");
    const legacy = t.calls.filter((c) =>
      (c.url === "/api/generate-image" || c.url === "/api/generate-edit" ||
        c.url === "/api/jobs") && c.method === "POST");
    assert.equal(legacy.length, 0, "no legacy per-unit POSTs for a 3-file batch");
    const body = batch[0].opts.body;
    assert.deepEqual(body.getAll("images[]").map((f) => f.name), ["a0.png", "a1.png", "a2.png"],
      "images[] must arrive ordered");
    const params = JSON.parse(String(body.get("params")));
    assert.equal(params.presetId, "krea2-turbo");
    assert.equal(params.prompt, "แมวสามตัว");
    assert.equal(params.batchTotal, 3);
    assert.equal(params.sessionId, "s1");
    const messages = t.sandbox.window.ChatUI.getMessages();
    const users = messages.filter((m) => m && m.role === "user");
    assert.equal(users.length, 3, "one user bubble per unit");
    assert.deepEqual(users.map((m) => ({ index: m.batch.index, total: m.batch.total })), [
      { index: 0, total: 3 }, { index: 1, total: 3 }, { index: 2, total: 3 },
    ]);
    const groups = users.map((m) => m.batch.group);
    assert.ok(groups.every((g) => typeof g === "string" && g && g === groups[0]),
      "batch units share one group key");
    const assistants = messages.filter((m) => m && m.role === "assistant");
    assert.equal(assistants.length, 3, "one assistant bubble per unit");
    assert.ok(assistants.every((a) => a.jobId === "batch-1"), "all units share the batch jobId");
    assert.deepEqual(assistants.map((a) => a.unitIndex), [0, 1, 2]);
  }
  // B: exactly one file keeps the exact legacy path (no batch endpoint).
  {
    const t = bootClient({ preset: IMAGE_PRESET });
    await flush(30);
    t.els.chatModelPicker.value = "krea2-turbo";
    t.els.chatPrompt.value = "แมวหนึ่งตัว";
    t.els.chatAttach.files = [png("solo.png", "img")];
    t.els.chatAttach.listeners.change();
    t.els.chatComposer.listeners.submit({ preventDefault() {} });
    await flush(60);
    assert.equal(t.calls.filter((c) => c.url === "/api/generate-batch").length, 0,
      "a 1-image send must never touch the batch route");
    assert.equal(t.calls.filter((c) => c.url === "/api/generate-image" && c.method === "POST").length, 1,
      "a 1-image send keeps the legacy single POST");
  }
  // C: model3d batches stay on the legacy per-unit path, never the batch route.
  {
    const t = bootClient({ preset: MODEL3D_PRESET });
    await flush(30);
    t.els.chatModelPicker.value = "hunyuan3d-21";
    t.els.chatPrompt.value = "ฟิกเกอร์";
    t.els.chatAttach.files = [png("m0.png", "i0"), png("m1.png", "i1"), png("m2.png", "i2")];
    t.els.chatAttach.listeners.change();
    t.els.chatComposer.listeners.submit({ preventDefault() {} });
    await flush(60);
    assert.equal(t.calls.filter((c) => c.url === "/api/generate-batch").length, 0,
      "model3d batches must never POST the batch route");
    assert.equal(t.calls.filter((c) => c.url === "/api/jobs" && c.method === "POST").length, 3,
      "model3d batches keep the legacy per-unit /api/jobs fan-out");
  }
}

// ---- Server tests: one serial job, per-unit images, per-unit retry ---------
async function waitFor(base, id, want, timeoutMs) {
  const deadline = Date.now() + (timeoutMs || 25000);
  for (;;) {
    const res = await fetch(base + "/api/jobs/" + id);
    assert.equal(res.status, 200);
    const job = await res.json();
    if (want(job)) return job;
    if (Date.now() > deadline) throw new Error("timed out waiting for job " + id + " state");
    await new Promise((r) => setTimeout(r, 100));
  }
}

function batchForm(presetId, names, extraParams) {
  const form = new FormData();
  names.forEach((name, i) => {
    form.append("images[]", new Blob(["src-bytes-" + i], { type: "image/png" }), name);
  });
  form.append("params", JSON.stringify({
    presetId, prompt: "a cat", resolution: 1024, batchTotal: names.length,
    ...(extraParams || {}),
  }));
  return form;
}

async function serverTests() {
  const DATA_DIR = path.join(os.tmpdir(), "figurine-batch-single-" + process.pid);
  const comfyPath = path.join(ROOT, "comfy.js");
  const catalogPath = require.resolve("../model-catalog");
  const GB = 1024 ** 3;
  const realComfyEntry = require.cache[comfyPath];
  const realCatalogEntry = require.cache[catalogPath];
  const realCatalog = require("../model-catalog");
  const presetCatalog = require("../preset-catalog");
  // Deterministic installed set: only the batch preset's models are present.
  const installedNames = new Set();
  for (const r of (presetCatalog.get("qwen-image-21-edit-bf16").requiredModels || [])) {
    installedNames.add(r.model);
  }
  // sdxl doubles as the imageless create preset for the 400-image guard test.
  for (const r of ((presetCatalog.get("sdxl") || {}).requiredModels || [])) {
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
  const comfyStub = {
    ensure: async () => true,
    systemStats: async () => ({
      devices: [{ name: "xpu:0", torch_vram_total: 128 * GB, torch_vram_free: 64 * GB }],
    }),
    generate: async (preset, opts, onLog) => {
      const n = genCalls.length;
      genCalls.push({ presetId: preset && preset.id, opts });
      if (typeof onLog === "function") onLog("stub progress");
      if (comfyStub.failAt === n) {
        throw new Error("boom-unit");
      }
      if (comfyStub.gate) await comfyStub.gate;
      return { filename: "image-" + n + ".png", buffer: Buffer.from("png-bytes-" + n) };
    },
    failAt: -1,
    gate: null,
  };
  require.cache[comfyPath] = {
    id: comfyPath, filename: comfyPath, loaded: true,
    exports: comfyStub, children: [], paths: [],
  };
  delete require.cache[path.join(ROOT, "server.js")];
  delete require.cache[path.join(ROOT, "jobs.js")];
  process.env.DATA_DIR = DATA_DIR;
  const server = require("../server");
  const listener = server.start(0);
  await new Promise((resolve) => listener.once("listening", resolve));
  const base = `http://127.0.0.1:${listener.address().port}`;
  try {
    // Gate order on the batch route: missing-models 409; no VRAM gate —
    // even the heavy preset is admitted on the stubbed small card.
    comfyStub.systemStats = async () => ({
      devices: [{ name: "xpu:0", torch_vram_total: 12 * GB, torch_vram_free: 1 * GB }],
    });
    const missGate = await fetch(base + "/api/generate-batch", {
      method: "POST",
      body: batchForm("krea2-turbo", ["g0.png", "g1.png", "g2.png"], { sessionId: "sess-1" }),
    });
    assert.equal(missGate.status, 409, "missing models gate runs on the batch route");
    assert.equal((await missGate.json()).error, "missing models");
    const vramGate = await fetch(base + "/api/generate-batch", {
      method: "POST",
      body: batchForm("qwen-image-21-edit-bf16", ["g0.png", "g1.png", "g2.png"], { sessionId: "sess-1" }),
    });
    assert.equal(vramGate.status, 201, "no VRAM gate on the batch route, got " + vramGate.status);
    const vramBody = await vramGate.json();
    assert.equal(vramBody.status, "queued", "heavy preset is admitted");
    // The admitted probe job runs to completion here so its generate calls
    // cannot leak into the serial-call counts asserted below.
    // Image-less create presets reject attached images instead of dropping them.
    const imgGate = await fetch(base + "/api/generate-batch", {
      method: "POST",
      body: batchForm("sdxl", ["x0.png"], { sessionId: "sess-1" }),
    });
    assert.equal(imgGate.status, 400, "imageless create preset + images -> 400, got " + imgGate.status);
    assert.match((await imgGate.json()).error, /รับรูป/, "rejection names the image problem in Thai");
    // Staged source refetch for refresh-proof retry (uses the admitted probe
    // batch above: its sources are staged synchronously at creation).
    const srcRes = await fetch(base + "/api/jobs/" + vramBody.id + "/source?index=0");
    assert.equal(srcRes.status, 200, "staged unit source refetchable");
    assert.equal(Buffer.from(await srcRes.arrayBuffer()).toString(), "src-bytes-0");
    const badSrc = await fetch(base + "/api/jobs/" + vramBody.id + "/source?index=9");
    assert.equal(badSrc.status, 404);
    const jobs = require("../jobs");
    fs.mkdirSync(path.join(DATA_DIR, "comfy", "input"), { recursive: true });
    fs.writeFileSync(path.join(DATA_DIR, "comfy", "input", "probe-single.png"), Buffer.from("single-bytes"));
    const sj = jobs.createJob({
      fullBodyPath: "edited-image", heightCm: 10, engine: "mock", kind: "edit",
      preset: "qwen-image-21-edit-bf16", params: { inputImage: "probe-single.png" },
    });
    const singleSrc = await fetch(base + "/api/jobs/" + sj.id + "/source");
    assert.equal(singleSrc.status, 200, "single edit staged source refetchable");
    assert.equal(Buffer.from(await singleSrc.arrayBuffer()).toString(), "single-bytes");
    jobs.removeJob(sj.id);
    const noJobSrc = await fetch(base + "/api/jobs/00000000-0000-4000-8000-000000000000/source?index=0");
    assert.equal(noJobSrc.status, 404, "unknown job -> 404");
    await waitFor(base, vramBody.id, (j) => j.status === "done");
    // model3d presets are rejected with a Thai message, never queued.
    const m3d = await fetch(base + "/api/generate-batch", {
      method: "POST",
      body: batchForm("hunyuan3d-21", ["g0.png", "g1.png", "g2.png"], { sessionId: "sess-1" }),
    });
    assert.equal(m3d.status, 400, "model3d batch rejected, got " + m3d.status);
    assert.match((await m3d.json()).error, /3D/, "model3d rejection mentions 3D");
    // Unknown preset 404s like the single routes.
    const unknown = await fetch(base + "/api/generate-batch", {
      method: "POST",
      body: batchForm("not-real", ["g0.png"], { sessionId: "sess-1" }),
    });
    assert.equal(unknown.status, 404);
    // Happy path: 201 with queued units, then one serial run.
    comfyStub.systemStats = async () => ({
      devices: [{ name: "xpu:0", torch_vram_total: 128 * GB, torch_vram_free: 64 * GB }],
    });
    const before = genCalls.length;
    const res = await fetch(base + "/api/generate-batch", {
      method: "POST",
      body: batchForm("qwen-image-21-edit-bf16", ["b0.png", "b1.png", "b2.png"], { sessionId: "sess-1" }),
    });
    assert.equal(res.status, 201, "batch route creates with 201, got " + res.status);
    const created = await res.json();
    assert.equal(created.status, "queued");
    assert.deepEqual(created.units, [
      { index: 0, status: "queued" }, { index: 1, status: "queued" }, { index: 2, status: "queued" },
    ]);
    const done = await waitFor(base, created.id, (j) => j.status === "done" || j.status === "failed");
    assert.equal(done.status, "done", "batch job completes");
    assert.equal(done.units.length, 3);
    assert.ok(done.units.every((u) => u.status === "done"), "every unit done");
    assert.deepEqual(done.units.map((u) => u.imageUrl), [0, 1, 2].map((i) =>
      "/api/jobs/" + created.id + "/image?index=" + i));
    assert.equal(genCalls.length - before, 3, "exactly 3 serial generate calls, one per unit");
    // Per-unit image fetch; bare path keeps legacy single behavior (404 here:
    // batch jobs store per-unit files, never a legacy image.png). Byte
    // markers are global stub counters, so expectations are relative to the
    // calls made before this batch started.
    for (const i of [0, 1, 2]) {
      const img = await fetch(base + "/api/jobs/" + created.id + "/image?index=" + i);
      assert.equal(img.status, 200);
      assert.equal(Buffer.from(await img.arrayBuffer()).toString(), "png-bytes-" + (before + i));
    }
    const legacyImg = await fetch(base + "/api/jobs/" + created.id + "/image");
    assert.equal(legacyImg.status, 404, "bare image path stays legacy (no image.png for batch jobs)");
    const badIndex = await fetch(base + "/api/jobs/" + created.id + "/image?index=9");
    assert.equal(badIndex.status, 404);
    const emptyIndex = await fetch(base + "/api/jobs/" + created.id + "/image?index=");
    assert.equal(emptyIndex.status, 404, "empty ?index= is not unit 0");
    const blankIndex = await fetch(base + "/api/jobs/" + created.id + "/image?index=%20%20");
    assert.equal(blankIndex.status, 404, "whitespace ?index= is not unit 0");
    // Per-unit retry re-runs exactly one unit and patches only that unit.
    const midBefore = Buffer.from(await (await fetch(base + "/api/jobs/" + created.id + "/image?index=1")).arrayBuffer()).toString();
    const retryCalls = genCalls.length;
    const retry = await fetch(base + "/api/jobs/" + created.id + "/retry", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ index: 1 }),
    });
    assert.equal(retry.status, 200);
    assert.equal(genCalls.length - retryCalls, 1, "retry re-runs exactly one unit");
    const midAfter = Buffer.from(await (await fetch(base + "/api/jobs/" + created.id + "/image?index=1")).arrayBuffer()).toString();
    assert.notEqual(midAfter, midBefore, "retried unit image is replaced");
    const side0 = Buffer.from(await (await fetch(base + "/api/jobs/" + created.id + "/image?index=0")).arrayBuffer()).toString();
    assert.equal(side0, "png-bytes-" + before, "other units untouched by retry");
    // A failed unit aborts the loop: later units stay queued, resumable.
    // Fail the SECOND unit of this batch (first call index is genCalls.length).
    comfyStub.failAt = genCalls.length + 1;
    const failRes = await fetch(base + "/api/generate-batch", {
      method: "POST",
      body: batchForm("qwen-image-21-edit-bf16", ["f0.png", "f1.png", "f2.png"], { sessionId: "sess-1" }),
    });
    assert.equal(failRes.status, 201);
    const failCreated = await failRes.json();
    const failed = await waitFor(base, failCreated.id, (j) => j.status === "failed");
    assert.deepEqual(failed.units.map((u) => u.status), ["done", "failed", "queued"],
      "failed unit aborts the loop, later units stay queued");
    comfyStub.failAt = -1;
    const resume = await fetch(base + "/api/jobs/" + failCreated.id + "/retry", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ index: 2 }),
    });
    assert.equal(resume.status, 200);
    const resumed = await waitFor(base, failCreated.id, (j) =>
      (j.units || [])[2] && j.units[2].status === "done");
    assert.equal(resumed.units[2].status, "done", "queued unit resumable via retry");
    assert.equal(resumed.units[0].status, "done", "earlier done unit untouched");
    assert.equal(resumed.units[1].status, "failed", "failed unit stays failed until retried");
    // Retry while the job is running is refused with a Thai busy message.
    comfyStub.gate = new Promise((resolve) => { comfyStub.releaseGate = resolve; });
    const busyRes = await fetch(base + "/api/generate-batch", {
      method: "POST",
      body: batchForm("qwen-image-21-edit-bf16", ["w0.png", "w1.png", "w2.png"], { sessionId: "sess-1" }),
    });
    const busyId = (await busyRes.json()).id;
    await waitFor(base, busyId, (j) => j.status === "running");
    const busyRetry = await fetch(base + "/api/jobs/" + busyId + "/retry", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ index: 0 }),
    });
    assert.equal(busyRetry.status, 409, "retry during a run is refused");
    assert.match((await busyRetry.json()).error, /กำลังรัน/, "busy message is Thai");
    comfyStub.releaseGate();
    comfyStub.gate = null;
    await waitFor(base, busyId, (j) => j.status === "done");
    // Cross-job busy: retrying a settled-failed job while ANOTHER job runs
    // queues the retry instead of refusing it — no new ComfyUI prompt yet,
    // and the dispatcher picks it up once the holder drains (done units are
    // skipped, nothing regenerates).
    comfyStub.failAt = genCalls.length + 1;
    const otherRes = await fetch(base + "/api/generate-batch", {
      method: "POST",
      body: batchForm("qwen-image-21-edit-bf16", ["o0.png", "o1.png", "o2.png"], { sessionId: "sess-1" }),
    });
    assert.equal(otherRes.status, 201);
    const otherCreated = await otherRes.json();
    const otherFailed = await waitFor(base, otherCreated.id, (j) => j.status === "failed");
    assert.deepEqual(otherFailed.units.map((u) => u.status), ["done", "failed", "queued"]);
    comfyStub.failAt = -1;
    comfyStub.gate = new Promise((resolve) => { comfyStub.releaseGate = resolve; });
    const holderRes = await fetch(base + "/api/generate-batch", {
      method: "POST",
      body: batchForm("qwen-image-21-edit-bf16", ["h0.png", "h1.png", "h2.png"], { sessionId: "sess-1" }),
    });
    const holderId = (await holderRes.json()).id;
    await waitFor(base, holderId, (j) => j.status === "running");
    const unit0Before = Buffer.from(await (await fetch(base + "/api/jobs/" + otherCreated.id + "/image?index=0")).arrayBuffer()).toString();
    const crossCalls = genCalls.length;
    const crossRetry = await fetch(base + "/api/jobs/" + otherCreated.id + "/retry", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ index: 1 }),
    });
    assert.equal(crossRetry.status, 200, "busy retry is queued, not refused");
    const crossBody = await crossRetry.json();
    assert.equal(crossBody.status, "queued", "retried job re-enters the queue");
    assert.equal((crossBody.units || [])[1] && crossBody.units[1].status, "queued", "only the retried unit re-queues");
    assert.equal(genCalls.length, crossCalls, "queued retry submits no ComfyUI prompt yet");
    comfyStub.releaseGate();
    comfyStub.gate = null;
    await waitFor(base, holderId, (j) => j.status === "done");
    const drained = await waitFor(base, otherCreated.id, (j) => j.status === "done");
    assert.equal(drained.units[1].status, "done", "queued retry runs after the holder drains");
    const unit0After = Buffer.from(await (await fetch(base + "/api/jobs/" + otherCreated.id + "/image?index=0")).arrayBuffer()).toString();
    assert.equal(unit0After, unit0Before, "done units are not regenerated");
    // Same-job retry proceeds once nothing else runs: settled-failed job's
    // own retry re-runs exactly that unit.
    const ownCalls = genCalls.length;
    const ownRetry = await fetch(base + "/api/jobs/" + otherCreated.id + "/retry", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ index: 1 }),
    });
    assert.equal(ownRetry.status, 200, "own settled-failed retry proceeds when idle");
    assert.equal(genCalls.length - ownCalls, 1, "own retry re-runs exactly one unit");
    const ownAfter = await (await fetch(base + "/api/jobs/" + otherCreated.id)).json();
    assert.equal(ownAfter.units[1].status, "done", "retried unit settles done");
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

(async () => {
  await clientTests();
  await serverTests();
  console.log("figurine-chat-batch-single tests PASS");
})().then(
  undefined,
  (err) => { console.error(err); process.exit(1); },
);
