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
    comfy.setLowVram(null);
    if (prevEnv === undefined) delete process.env.COMFY_LOWVRAM;
    else process.env.COMFY_LOWVRAM = prevEnv;
  }

  // 2. Server gate: read current mode, refuse changes while a job runs.
  const DATA_DIR = path.join(os.tmpdir(), "figurine-comfy-mode-" + process.pid);
  delete require.cache[path.join(ROOT, "server.js")];
  delete require.cache[path.join(ROOT, "jobs.js")];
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
    assert.equal((await applied.json()).lowVram, true, "response reflects the new mode");
    assert.equal((await (await fetch(base + "/api/comfy/mode")).json()).lowVram, true, "mode persists");
    const back = await fetch(base + "/api/comfy/mode", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lowVram: false }),
    });
    assert.equal((await back.json()).lowVram, false, "user can switch it back off");
  } finally {
    await new Promise((resolve) => listener.close(resolve));
    if (typeof listener.stopRunner === "function") listener.stopRunner();
    delete process.env.DATA_DIR;
    try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch (_) {}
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

modeTests().then(
  undefined,
  (err) => { console.error(err); process.exit(1); },
);
