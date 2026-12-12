// tests/comfy-mode.test.js — low-VRAM mode is OFF by default and user-pickable:
// runtime override beats the env flag, the server gates changes while a job
// runs, and the chat settings panel exposes the switch.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const comfy = require("../comfy");
const html = fs.readFileSync(path.join(ROOT, "public", "chat.html"), "utf8");
const chatJs = fs.readFileSync(path.join(ROOT, "public", "chat.js"), "utf8");

// 1. Runtime override API exists and defaults to the env flag (off when unset).
assert.equal(typeof comfy.isLowVram, "function", "comfy exposes isLowVram");
assert.equal(typeof comfy.setLowVram, "function", "comfy exposes setLowVram");

async function modeTests() {
  // Isolated DATA_DIR: setLowVram(null) deletes the flag file — must never
  // touch the real data dir.
  const unitDir = fs.mkdtempSync(path.join(os.tmpdir(), "comfy-mode-unit-"));
  const prevDataDir0 = process.env.DATA_DIR;
  process.env.DATA_DIR = unitDir;
  const prevEnv = process.env.COMFY_LOWVRAM;
  delete process.env.COMFY_LOWVRAM;
  comfy.setLowVram(null);
  try {
    assert.equal(comfy.isLowVram(), false, "default is off (normal VRAM)");
    assert.ok(!comfy.comfyArgs(49001).includes("--lowvram"), "default args have no --lowvram");
    comfy.setLowVram(true);
    assert.equal(comfy.isLowVram(), true, "user can switch it on at runtime");
    assert.ok(comfy.comfyArgs(49001).includes("--lowvram"), "args gain --lowvram when on");
    comfy.setLowVram(false);
    process.env.COMFY_LOWVRAM = "1";
    assert.equal(comfy.isLowVram(), false, "explicit off beats the env flag");
    assert.ok(!comfy.comfyArgs(49001).includes("--lowvram"), "explicit off removes --lowvram");
  } finally {
    try { comfy.setLowVram(null); } catch (_) { /* noop */ }
    if (prevDataDir0 === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = prevDataDir0;
    try { fs.rmSync(unitDir, { recursive: true, force: true }); } catch (_) {}
    if (prevEnv === undefined) delete process.env.COMFY_LOWVRAM;
    else process.env.COMFY_LOWVRAM = prevEnv;
  }

  // 2. Server gate: read current mode, refuse changes while a job runs.
  // COMFY_URL points at a dead port so the test never touches real ComfyUI.
  const DATA_DIR = path.join(os.tmpdir(), "figurine-comfy-mode-" + process.pid);
  const prevComfyUrl = process.env.COMFY_URL;
  process.env.COMFY_URL = "http://127.0.0.1:9";
  delete require.cache[path.join(ROOT, "server.js")];
  delete require.cache[path.join(ROOT, "jobs.js")];
  delete require.cache[path.join(ROOT, "comfy.js")];
  process.env.DATA_DIR = DATA_DIR;
  const server = require("../server");
  const jobs = require("../jobs");
  const listener = server.start(0);
  await new Promise((resolve) => listener.once("listening", resolve));
  const base = `http://127.0.0.1:${listener.address().port}`;
  try {
    const get0 = await (await fetch(base + "/api/comfy/mode")).json();
    assert.equal(get0.lowVram, false, "mode defaults off, got: " + JSON.stringify(get0));

    // Busy: a running job blocks the switch and the flag is untouched.
    const busy = jobs.createJob({ fullBodyPath: "x.png", kind: "image", preset: "qwen-image-21" });
    jobs.setStatus(busy.id, "running", "test holds the worker");
    const denied = await fetch(base + "/api/comfy/mode", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lowVram: true }),
    });
    assert.equal(denied.status, 409, "change while running -> 409, got " + denied.status);
    assert.equal((await (await fetch(base + "/api/comfy/mode")).json()).lowVram, false, "flag untouched when busy");
    jobs.removeJob(busy.id);

    const applied = await fetch(base + "/api/comfy/mode", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lowVram: true }),
    });
    assert.equal(applied.status, 200, "idle change applies, got " + applied.status);
    const appliedBody = await applied.json();
    assert.equal(appliedBody.lowVram, true, "response reflects the new mode");
    assert.equal(appliedBody.restarted, false, "nothing to restart in test env");
    assert.equal((await (await fetch(base + "/api/comfy/mode")).json()).lowVram, true, "mode persists");
    assert.equal(JSON.parse(fs.readFileSync(path.join(DATA_DIR, "comfy", "lowvram.json"), "utf8")).lowVram, true, "choice on disk, not memory");
    const back = await fetch(base + "/api/comfy/mode", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lowVram: false }),
    });
    assert.equal((await back.json()).lowVram, false, "user can switch it back off");
  } finally {
    await new Promise((resolve) => listener.close(resolve));
    if (typeof listener.stopRunner === "function") listener.stopRunner();
    delete process.env.DATA_DIR;
    if (prevComfyUrl === undefined) delete process.env.COMFY_URL;
    else process.env.COMFY_URL = prevComfyUrl;
    try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch (_) {}
  }

  // 4. The choice survives restarts: persisted to disk, not memory-only.
  // (A server restart today silently dropped the in-memory flag and the old
  // ComfyUI kept running without --lowvram.)
  {
    const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), "comfy-lowvram-"));
    const prevDataDir = process.env.DATA_DIR;
    const comfyPath = path.join(ROOT, "comfy.js");
    process.env.DATA_DIR = tmpData;
    delete require.cache[comfyPath];
    try {
      const fresh = require("../comfy");
      assert.equal(typeof fresh.isLowVram, "function", "isLowVram exposed");
      assert.equal(typeof fresh.setLowVram, "function", "setLowVram exposed");
      delete process.env.COMFY_LOWVRAM;
      assert.equal(fresh.isLowVram(), false, "default off without env/file");
      fresh.setLowVram(true);
      const flagFile = path.join(tmpData, "comfy", "lowvram.json");
      assert.ok(fs.existsSync(flagFile), "choice persisted to disk, not memory");
      assert.equal(JSON.parse(fs.readFileSync(flagFile, "utf8")).lowVram, true);

      // Fresh process (simulated restart): file beats the old default, and
      // beats an env default the user has moved on from.
      delete require.cache[comfyPath];
      const rebooted = require("../comfy");
      assert.equal(rebooted.isLowVram(), true, "persisted choice survives restart");
      process.env.COMFY_LOWVRAM = "1";
      rebooted.setLowVram(false);
      delete require.cache[comfyPath];
      const rebooted2 = require("../comfy");
      assert.equal(rebooted2.isLowVram(), false, "explicit off beats a stale env=1");
    } finally {
      delete require.cache[comfyPath];
      if (prevDataDir === undefined) delete process.env.DATA_DIR;
      else process.env.DATA_DIR = prevDataDir;
      try { fs.rmSync(tmpData, { recursive: true, force: true }); } catch (_) {}
    }
  }

  // 5. Pure helper: find ComfyUI listener PIDs from netstat output.
  assert.equal(typeof comfy.parseComfyPids, "function", "comfy exposes parseComfyPids");
  {
    const sample = [
      "  TCP    127.0.0.1:49001         0.0.0.0:0              LISTENING       111",
      "  TCP    127.0.0.1:49001         127.0.0.1:2222         ESTABLISHED     111",
      "  TCP    127.0.0.1:3000          0.0.0.0:0              LISTENING       999",
    ].join("\n");
    assert.deepEqual(comfy.parseComfyPids(sample, 49001), [111], "only listeners on the ComfyUI port");
    assert.deepEqual(comfy.parseComfyPids(sample, 3000), [999], "port-selectable");
    assert.deepEqual(comfy.parseComfyPids("", 49001), [], "empty output safe");
  }

  // 3. Chat settings panel exposes the switch and wires it to the endpoint.
  assert.ok(html.includes('id="chatLowVram"'), "settings panel has the low-VRAM checkbox");
  assert.ok(chatJs.includes("chatLowVram"), "chat.js wires the checkbox");
  assert.ok(chatJs.includes("/api/comfy/mode"), "chat.js talks to the mode endpoint");

  // 3b. Behavioral: init reflects the server mode; toggling posts it; a
  // refused change reverts the checkbox instead of lying about the mode.
  {
    const calls = [];
    let serverMode = true;
    let postImpl = async (body) => ({ lowVram: !!body.lowVram, restarted: true });
    function fakeEl(tag) {
      const el = {
        tagName: String(tag || "").toUpperCase(),
        children: [], attrs: {}, focused: false, checked: false,
        classList: { set: new Set(), add(c) { this.set.add(c); }, remove(c) { this.set.delete(c); }, contains(c) { return this.set.has(c); } },
        setAttribute(k, v) { this.attrs[k] = String(v); },
        getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; },
        removeAttribute(k) { delete this.attrs[k]; },
        appendChild(child) { this.children.push(child); child.parentElement = this; return child; },
        replaceChildren(...nodes) { this.children = []; nodes.forEach((n) => this.appendChild(n)); },
        addEventListener(type, fn) { (this.listeners = this.listeners || {})[type] = fn; },
        removeEventListener() {},
        focus() { this.focused = true; },
        value: "", textContent: "", label: "", title: "", disabled: false, hidden: false,
        files: [], parentElement: null, scrollTop: 0, scrollHeight: 100,
      };
      Object.defineProperty(el, "firstChild", { get() { return this.children[0] || null; } });
      return el;
    }
    const els = {};
    for (const id of [
      "chatApp", "chatMessages", "chatModelPicker", "chatResolution", "chatVividness", "chatCfg", "chatSteps",
      "chatComposer", "chatAttach", "chatAttachButton", "chatPrompt", "chatSend", "chatClear",
      "chatModelStrength", "chatModelButton", "chatModelPanel", "chatModelSearch", "chatModelList",
      "chatSidebar", "chatNewSession", "chatSessionList", "chatSidebarToggle", "chatSidebarBackdrop",
      "chatProfileName", "chatSettings", "chatSettingsToggle", "chatQueuePill", "chatActiveNotice",
      "chatAttachStrip", "chatAttachPreview", "chatAttachPreviewWrap", "chatAttachRemove",
      "chatMaskIndicator", "chatMaskPaint", "chatBatchStrip", "chatLowVram",
    ]) {
      els[id] = fakeEl("div");
    }
    els.chatResolution.value = "1024";
    async function fakeFetch(url, options) {
      const u = String(url);
      const opts = options || {};
      calls.push({ url: u, method: String(opts.method || "GET").toUpperCase(), body: opts.body });
      if (u === "/api/comfy/mode" && String(opts.method || "GET").toUpperCase() !== "POST") {
        return { ok: true, json: async () => ({ lowVram: serverMode }) };
      }
      if (u === "/api/comfy/mode") {
        const parsed = JSON.parse(String(opts.body || "{}"));
        return { ok: true, json: async () => postImpl(parsed) };
      }
      if (u === "/api/presets") return { ok: true, json: async () => ({ presets: [] }) };
      if (u.startsWith("/api/chats?")) return { ok: true, json: async () => [] };
      if (u === "/api/jobs/queue") return { ok: true, json: async () => ({ running: 0, queued: 0, ids: [] }) };
      return { ok: true, json: async () => ({}) };
    }
    const sandbox = {
      window: {}, document: { getElementById: (id) => els[id] || null, createElement: (t) => fakeEl(t), querySelector: () => null, querySelectorAll: () => [], visibilityState: "hidden", addEventListener() {} },
      localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      fetch: fakeFetch, Promise, setTimeout, clearTimeout, console,
    };
    sandbox.window = sandbox;
    vm.runInNewContext(chatJs, sandbox);
    for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r));
    assert.equal(els.chatLowVram.checked, true, "checkbox reflects server mode on load");
    // Uncheck -> POSTs false; server confirms; box stays off.
    els.chatLowVram.checked = false;
    els.chatLowVram.listeners.change();
    for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r));
    const posts = calls.filter((c) => c.url === "/api/comfy/mode" && c.method === "POST");
    assert.equal(posts.length, 1, "toggle posts exactly once, got " + posts.length);
    assert.equal(JSON.parse(String(posts[0].body)).lowVram, false, "posts the unchecked value");
    assert.equal(els.chatLowVram.checked, false, "confirmed mode sticks");
    // Refused change (e.g. 409 busy): checkbox reverts instead of lying.
    postImpl = async () => { throw Object.assign(new Error("มีงานกำลังรันอยู่ เปลี่ยนโหมดตอนว่าง"), { status: 409 }); };
    els.chatLowVram.checked = true;
    els.chatLowVram.listeners.change();
    for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r));
    assert.equal(els.chatLowVram.checked, false, "refused change reverts the checkbox");
  }
  console.log("figurine-comfy-mode tests PASS");
}

async function presetsFitTests() {
  // Task 6: GET /api/presets annotates every entry with numeric `vramGB` and
  // `fitsNow` (true/false against live free VRAM, null when stats unavailable).
  const DATA_DIR = path.join(os.tmpdir(), "figurine-presets-fit-" + process.pid);
  const comfyPath = path.join(ROOT, "comfy.js");
  const GB = 1024 ** 3;
  const realComfyEntry = require.cache[comfyPath];
  const comfyStub = {
    ensure: async () => true,
    systemStats: async () => ({
      devices: [{ name: "xpu:0", torch_vram_total: 16 * GB, torch_vram_free: 8 * GB }],
    }),
  };
  require.cache[comfyPath] = {
    id: comfyPath, filename: comfyPath, loaded: true,
    exports: comfyStub, children: [], paths: [],
  };
  delete require.cache[path.join(ROOT, "server.js")];
  delete require.cache[path.join(ROOT, "jobs.js")];
  const prevDataDir = process.env.DATA_DIR;
  const prevComfyUrl = process.env.COMFY_URL;
  process.env.DATA_DIR = DATA_DIR;
  process.env.COMFY_URL = "http://127.0.0.1:9"; // dead port: never touches real ComfyUI
  const server = require("../server");
  const presetCatalog = require("../preset-catalog");
  const listener = server.start(0);
  await new Promise((resolve) => listener.once("listening", resolve));
  const base = `http://127.0.0.1:${listener.address().port}`;
  try {
    const res = await fetch(base + "/api/presets");
    assert.equal(res.status, 200, "presets catalog stays 200, got " + res.status);
    const byId = new Map((await res.json()).presets.map((p) => [p.id, p]));
    // manual ~= 13.2GB estimate (over 8GB free) -> too big; sd15 ~= 6.3GB -> fits.
    const big = byId.get("manual");
    const small = byId.get("sd15");
    assert.ok(big, "catalog carries the manual preset");
    assert.ok(small, "catalog carries the sd15 preset");
    assert.equal(big.vramGB, server.estimateVramGB(presetCatalog.get("manual")),
      "13GB preset carries its numeric VRAM cost");
    assert.equal(typeof big.vramGB, "number", "vramGB is numeric");
    assert.equal(big.fitsNow, false, "13GB preset does not fit in 8GB free");
    assert.equal(typeof small.vramGB, "number", "small preset vramGB is numeric");
    assert.equal(small.fitsNow, true, "small preset fits in 8GB free");
    // ComfyUI down: stats unavailable -> fitsNow null for both, still 200.
    comfyStub.systemStats = async () => { throw new Error("ComfyUI down"); };
    const down = await fetch(base + "/api/presets");
    assert.equal(down.status, 200, "stats failure never 500s the catalog, got " + down.status);
    const downById = new Map((await down.json()).presets.map((p) => [p.id, p]));
    assert.equal(downById.get("manual").fitsNow, null, "unknown stats -> fitsNow null (big)");
    assert.equal(downById.get("sd15").fitsNow, null, "unknown stats -> fitsNow null (small)");
    assert.equal(typeof downById.get("manual").vramGB, "number", "vramGB stays numeric when stats are down");
  } finally {
    await new Promise((resolve) => listener.close(resolve));
    if (typeof listener.stopRunner === "function") listener.stopRunner();
    if (prevDataDir === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = prevDataDir;
    if (prevComfyUrl === undefined) delete process.env.COMFY_URL;
    else process.env.COMFY_URL = prevComfyUrl;
    if (realComfyEntry) require.cache[comfyPath] = realComfyEntry;
    else delete require.cache[comfyPath];
    delete require.cache[path.join(ROOT, "server.js")];
    delete require.cache[path.join(ROOT, "jobs.js")];
    try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch (_) {}
  }
  console.log("figurine-presets-fit tests PASS");
}

(async () => { await modeTests(); await presetsFitTests(); })().then(
  undefined,
  (err) => { console.error(err); process.exit(1); },
);
