// tests/assistant-model-guard.test.js — never submit a preset whose models are
// missing: picker + auto-pick honor the `downloaded` flag, and the server
// rejects /api/generate-image with 409 like /api/generate-edit does.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const js = fs.readFileSync(path.join(ROOT, "public", "assistant.js"), "utf8");

new Function(js); // must parse

function replyEl(tag) {
  const el = {
    tagName: String(tag || "div").toUpperCase(),
    children: [], listeners: {}, attributes: {}, style: {}, className: "", textContent: "", value: "", hidden: false, type: "",
    appendChild(child) { this.children.push(child); try { child.parentElement = this; } catch (_) {} return child; },
    removeChild(child) { const i = this.children.indexOf(child); if (i >= 0) this.children.splice(i, 1); return child; },
    replaceChildren(...a) { this.children = a.length ? a : []; },
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
    removeEventListener() {},
    setAttribute(name, value) { this.attributes[String(name)] = String(value); },
    getAttribute(name) { return this.attributes[name] ?? null; },
    removeAttribute(name) { delete this.attributes[name]; },
    click() { for (const fn of this.listeners.click || []) fn({ preventDefault() {}, stopPropagation() {} }); },
    focus() {},
    querySelector() { return null; }, querySelectorAll() { return []; },
  };
  el.classList = { add() {}, remove() {}, toggle() {}, contains() { return false; } };
  return el;
}
function findAll(node, pred, out) {
  out = out || [];
  if (!node) return out;
  if (pred(node)) out.push(node);
  for (const child of node.children || []) findAll(child, pred, out);
  return out;
}
function hasClass(node, cls) { return String((node && node.className) || "").split(/\s+/).includes(cls); }
async function settle(n) { for (let i = 0; i < (n || 40); i++) await new Promise((r) => setImmediate(r)); }

const PRESETS = [
  { id: "ernie-image", name: "Pro 3 Image", category: "create-images", mediaType: "image", workflow: { "1": {} }, unsupported: false, downloaded: false },
  { id: "qwen-image-21", name: "Qwen-Image-2.1", category: "create-images", mediaType: "image", workflow: { "1": {} }, unsupported: false, downloaded: true },
  { id: "qwen-image-21-edit-bf16", name: "Qwen-Image-2.1 BF16 Edit", category: "edit-images", mediaType: "image", workflow: { "1": {} }, unsupported: false, downloaded: true },
];

function bootGuard() {
  const host = replyEl("main");
  const prompt = replyEl("textarea"); prompt.value = "";
  const form = replyEl("form");
  const session = {
    id: "s1", title: "One", owner: "", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
    messages: [{
      id: "m0", role: "assistant", text: "เตรียม prompt จากภาพนี้แล้ว", hasDraft: true,
      draftSnapshot: "A red fox running in a field.", createdAt: Date.now(),
    }],
    draftPrompt: "A red fox running in a field.",
    imageContext: [], presetId: "", resolution: 1024, source: "assistant",
  };
  const calls = [];
  async function fakeFetch(url, options) {
    const u = String(url);
    const opts = options || {};
    calls.push({ url: u, method: String(opts.method || "GET").toUpperCase(), body: opts.body });
    if (u === "/api/presets") return { ok: true, json: async () => ({ presets: PRESETS }) };
    if (u.startsWith("/api/assistant-chats?")) return { ok: true, json: async () => ({ sessions: [{ id: "s1", title: "One" }] }) };
    if (u === "/api/assistant-chats/s1") return { ok: true, json: async () => session };
    if (u === "/api/generate-image") return { ok: true, json: async () => ({ id: "job1", status: "queued" }) };
    if (u === "/api/jobs/job1") return { ok: true, json: async () => ({ id: "job1", status: "queued", queue: {} }) };
    if (u === "/api/chat-reply") return { ok: true, json: async () => ({ text: "รับทราบครับ" }) };
    if (u === "/api/translate") return { ok: true, json: async () => ({ text: "" }) };
    if (u === "/api/comfy/progress") return { ok: true, json: async () => ({}) };
    return { ok: true, json: async () => ({}) };
  }
  const modelPicker = replyEl("select");
  const els = {
    assistantMessages: host, assistantPrompt: prompt, assistantComposer: form,
    assistantQuoteBar: replyEl("div"), assistantQuoteExcerpt: replyEl("span"), assistantQuoteCancel: replyEl("button"),
    assistantAttach: replyEl("input"), assistantAttachButton: replyEl("button"), assistantNew: replyEl("button"),
    assistantProfileName: { ...replyEl("input"), value: "" }, assistantModel: modelPicker, assistantResolution: { ...replyEl("select"), value: "1024" },
    assistantSessionList: replyEl("div"), assistantNotice: replyEl("p"), assistantSend: replyEl("button"),
    assistantApp: replyEl("div"), assistantSidebarToggle: replyEl("button"), assistantSidebarBackdrop: replyEl("div"),
    assistantClear: replyEl("button"), assistantClearTop: replyEl("button"),
  };
  const moduleObj = { exports: {} };
  const sandbox = {
    module: moduleObj, exports: moduleObj.exports, console, FormData, Blob,
    window: {}, document: {
      getElementById: (id) => els[id] || null, createElement: replyEl, querySelector() { return null; },
      querySelectorAll: (sel) => {
        const m = /^\.(.+)$/.exec(String(sel || ""));
        if (!m) return [];
        return findAll(host, (n) => hasClass(n, m[1]));
      },
      body: replyEl("body"),
    },
    localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    fetch: fakeFetch, Promise, setTimeout(fn) { return 0; }, clearTimeout() {},
  };
  sandbox.window = sandbox;
  vm.runInNewContext(js, sandbox);
  return { host, prompt, form, session, calls, modelPicker, api: moduleObj.exports };
}

async function guardTests() {
  // 1. The image-model picker must not offer presets whose files are missing.
  {
    const t = bootGuard();
    await settle(30);
    const values = (t.modelPicker.children || []).map((o) => String(o.value));
    assert.ok(!values.includes("ernie-image"), "missing-model preset hidden, got: " + values.join(","));
    assert.ok(values.includes("qwen-image-21"), "downloaded preset offered");
    t.api.stopAllJobPollers();
  }

  // 2b. The gen-start message must not echo the whole old prompt again —
  // the prompt already lives in the draft code box.
  {
    const t = bootGuard();
    await settle(30);
    t.prompt.value = "เจน";
    t.form.listeners.submit[0]({ preventDefault() {} });
    await settle(60);
    const started = t.session.messages.find((m) => String(m.text || "").includes("เริ่มสร้างภาพแล้ว"));
    assert.ok(started, "gen-start message posted");
    assert.ok(
      !String(started.text).includes("A red fox running in a field."),
      "gen-start does not repeat the old prompt, got: " + String(started.text).slice(0, 120),
    );
    t.api.stopAllJobPollers();
  }

  // 2c. Double-tapping the Gen button submits only one job: the button locks
  // while generation starts instead of queueing a duplicate job per tap.
  {
    const t = bootGuard();
    await settle(30);
    const gens = findAll(t.host, (n) => hasClass(n, "assistantGenButton"));
    assert.ok(gens.length >= 1, "draft bubble has a Gen button");
    gens[0].click();
    assert.equal(gens[0].disabled, true, "Gen button locks synchronously on first tap");
    gens[0].click();   // second tap lands while the first start is in flight
    await settle(60);
    const genCalls = t.calls.filter((c) => c.url === "/api/generate-image");
    assert.equal(genCalls.length, 1, "double tap submits exactly one job, got " + genCalls.length);
    t.api.stopAllJobPollers();
  }
  {
    const t = bootGuard();
    await settle(30);
    t.prompt.value = "เจน";
    t.form.listeners.submit[0]({ preventDefault() {} });
    await settle(60);
    const gen = t.calls.find((c) => c.url === "/api/generate-image");
    assert.ok(gen, "generate-image submitted");
    const presetId = JSON.parse(String(gen.body)).presetId;
    assert.equal(presetId, "qwen-image-21", "uses a downloaded preset, not the missing-models first entry");
    t.api.stopAllJobPollers();
  }
}

async function serverGuardTests() {
  const DATA_DIR = path.join(os.tmpdir(), "figurine-model-guard-" + process.pid);
  delete require.cache[path.join(ROOT, "server.js")];
  delete require.cache[path.join(ROOT, "jobs.js")];
  process.env.DATA_DIR = DATA_DIR;
  const server = require("../server");
  const listener = server.start(0);
  await new Promise((resolve) => listener.once("listening", resolve));
  const base = `http://127.0.0.1:${listener.address().port}`;
  try {
    // 3. /api/generate-image rejects missing-model presets like /api/generate-edit.
    const res = await fetch(base + "/api/generate-image", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ presetId: "ernie-image", prompt: "a fox", resolution: "1024" }),
    });
    assert.equal(res.status, 409, "missing models -> 409, got " + res.status);
    const body = await res.json();
    assert.ok(Array.isArray(body.missing) && body.missing.length > 0, "missing list returned");
    assert.ok(body.missing.some((m) => String(m.name || "").includes("flux2-vae")), "vae listed missing");
  } finally {
    await new Promise((resolve) => listener.close(resolve));
    if (typeof listener.stopRunner === "function") listener.stopRunner();
    delete process.env.DATA_DIR;
    try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch (_) {}
  }

  // 4. VRAM pre-check: a heavy fully-downloaded preset vs stubbed tiny free
  // VRAM -> 409 vram-short with cooler suggestions; ComfyUI-down allows
  // the request through to the legacy path (never 409).
  {
    const VRAM_DIR = path.join(os.tmpdir(), "figurine-model-guard-vram-" + process.pid);
    const comfyPath = path.join(ROOT, "comfy.js");
    const catalogPath = require.resolve("../model-catalog");
    const GB = 1024 ** 3;
    const realComfyEntry = require.cache[comfyPath];
    const realCatalogEntry = require.cache[catalogPath];
    // Deterministic installed set: stub modelCatalog.list() (it reads the real
    // PLAYGROUND_MODELS dir, so the real machine state must not leak in).
    // Heavy preset + two same-category coolers resolve fully-downloaded;
    // everything else (incl. ernie-image) resolves missing.
    const realCatalog = require("../model-catalog");
    const presetCatalog = require("../preset-catalog");
    const installedNames = new Set();
    for (const pid of ["qwen-image-21-edit-bf16", "flux2-klein-4b-edit", "flux2-klein-edit"]) {
      const p = presetCatalog.get(pid);
      for (const r of (p && p.requiredModels) || []) installedNames.add(r.model);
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
    delete require.cache[path.join(ROOT, "server.js")];
    delete require.cache[path.join(ROOT, "jobs.js")];
    require.cache[comfyPath] = {
      id: comfyPath, filename: comfyPath, loaded: true,
      exports: {
        ensure: async () => true,
        systemStats: async () => ({
          devices: [{ name: "xpu:0", torch_vram_total: 32 * GB, torch_vram_free: 16 * GB }],
        }),
      },
      children: [], paths: [],
    };
    process.env.DATA_DIR = VRAM_DIR;
    const vramServer = require("../server");
    const vramListener = vramServer.start(0);
    await new Promise((resolve) => vramListener.once("listening", resolve));
    const vramBase = `http://127.0.0.1:${vramListener.address().port}`;
    try {
      // Peak-vs-total gate: the 13.25GB peak fits the stubbed 32GB card,
      // so it queues — only truly over-total presets are refused.
      const res = await fetch(vramBase + "/api/generate-image", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ presetId: "qwen-image-21-edit-bf16", prompt: "a fox", resolution: "1024" }),
      });
      assert.equal(res.status, 202, "peak fits total VRAM -> queued, got " + res.status);
      assert.equal((await res.json()).status, "queued");
      // Same preset on a 12GB card: 13.25GB peak exceeds total -> 409 with
      // cooler suggestions sorted cheapest-first.
      require.cache[comfyPath].exports.systemStats = async () => ({
        devices: [{ name: "xpu:0", torch_vram_total: 12 * GB, torch_vram_free: 4 * GB }],
      });
      const overRes = await fetch(vramBase + "/api/generate-image", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ presetId: "qwen-image-21-edit-bf16", prompt: "a fox", resolution: "1024" }),
      });
      assert.equal(overRes.status, 409, "peak over total VRAM -> 409, got " + overRes.status);
      const body = await overRes.json();
      assert.equal(body.error, "vram-short");
      assert.ok(typeof body.needGB === "number" && body.needGB > 12, "needGB exceeds total, got " + body.needGB);
      assert.equal(body.totalGB, 12);
      assert.ok(Array.isArray(body.suggest) && body.suggest.length > 0, "cooler suggestions returned");
      assert.deepEqual(body.suggest, ["flux2-klein-4b-edit", "flux2-klein-edit"],
        "coolers sorted cheapest-first, got " + JSON.stringify(body.suggest));
      assert.ok(!body.suggest.includes("qwen-image-21-edit-bf16"), "suggest excludes self");
      assert.ok(!body.suggest.includes("colorize"), "suggest excludes unsupported presets");

      // Missing-models gate still wins deterministically (ernie-image is
      // missing under the stubbed catalog) and stays ahead of the VRAM gate.
      const missRes = await fetch(vramBase + "/api/generate-image", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ presetId: "ernie-image", prompt: "a fox", resolution: "1024" }),
      });
      assert.equal(missRes.status, 409, "stubbed-missing preset -> 409, got " + missRes.status);
      assert.equal((await missRes.json()).error, "missing models");

      // Same preset on /api/generate-edit (multipart) hits the same gate.
      const form = new FormData();
      form.append("presetId", "qwen-image-21-edit-bf16");
      form.append("fullBody", new Blob([Buffer.from("x")], { type: "image/png" }), "src.png");
      const editRes = await fetch(vramBase + "/api/generate-edit", { method: "POST", body: form });
      assert.equal(editRes.status, 409, "edit over-VRAM estimate -> 409, got " + editRes.status);
      const editBody = await editRes.json();
      assert.equal(editBody.error, "vram-short");
      assert.ok(Array.isArray(editBody.suggest) && editBody.suggest.length > 0, "edit cooler suggestions returned");

      // ComfyUI down (no stats): fail-open to the legacy path, never 409.
      require.cache[comfyPath].exports.systemStats = async () => null;
      const downRes = await fetch(vramBase + "/api/generate-image", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ presetId: "qwen-image-21-edit-bf16", prompt: "a fox", resolution: "1024" }),
      });
      assert.ok(downRes.status === 202 || downRes.status === 503,
        "ComfyUI-down allows through (202/503), got " + downRes.status);
    } finally {
      await new Promise((resolve) => vramListener.close(resolve));
      if (typeof vramListener.stopRunner === "function") vramListener.stopRunner();
      delete process.env.DATA_DIR;
      if (realComfyEntry) require.cache[comfyPath] = realComfyEntry;
      else delete require.cache[comfyPath];
      if (realCatalogEntry) require.cache[catalogPath] = realCatalogEntry;
      else delete require.cache[catalogPath];
      try { fs.rmSync(VRAM_DIR, { recursive: true, force: true }); } catch (_) {}
    }
  }
}

(async () => {
  await guardTests();
  await serverGuardTests();
  console.log("figurine-assistant-model-guard tests PASS");
})().then(
  undefined,
  (err) => { console.error(err); process.exit(1); },
);
