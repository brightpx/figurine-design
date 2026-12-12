// tests/comfy-health.test.js — Task 2: ComfyUI crash watchdog with degraded banner.
// Sliding 1h crash counter in comfy.js (recordCrash/crashStats), the real
// withComfyRetry path records each connection-failure retry,
// GET /api/comfy/health reports {up, lowVram, degraded, crashesLastHour},
// and both pages show/hide #comfyHealth ("ComfyUI ล้มบ่อย (N ครั้ง/ชม.)
// งานใหม่อาจช้าหรือล้ม") without touching Task 1's #tunnelDot.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");

process.env.DATA_DIR = path.join(os.tmpdir(), "figurine-comfy-health-" + process.pid);

const ROOT = path.join(__dirname, "..");

async function main() {
  const realComfy = require("../comfy");

  // 1. Unit: recordCrash() 3x with an injected clock; timestamps older than
  // the 1h window are dropped on read.
  {
    const realNow = Date.now;
    try {
      const T0 = realNow();
      Date.now = () => T0 - 2 * 3600 * 1000 - 1000;   // stale: outside the window
      realComfy.recordCrash();
      Date.now = () => T0;
      realComfy.recordCrash();
      realComfy.recordCrash();
      realComfy.recordCrash();
      const stats = realComfy.crashStats();
      assert.equal(stats.count, 3, "3 recent crashes must count, stale one dropped");
      assert.ok(typeof stats.windowStart === "number", "crashStats must report windowStart");
      assert.ok(stats.windowStart <= T0 - 3600 * 1000, "windowStart must be ~1h before now");
    } finally {
      Date.now = realNow;
    }
  }

  // 2. The real retry path records a crash per connection-failure retry;
  // non-connection failures never record.
  {
    const before = realComfy.crashStats().count;
    let calls = 0;
    const val = await realComfy.withComfyRetry(async () => {
      calls++;
      if (calls === 1) throw new TypeError("fetch failed");
      return "ok";
    }, async () => {});
    assert.equal(val, "ok");
    assert.equal(realComfy.crashStats().count, before + 1, "one retry must record one crash");
    await assert.rejects(
      realComfy.withComfyRetry(async () => { throw new Error("ComfyUI generation failed: boom"); }, async () => {}),
      /boom/);
    assert.equal(realComfy.crashStats().count, before + 1, "execution errors must not record crashes");
  }

  // 3. Static: both pages expose #comfyHealth (JS-rendered, never hardcoded);
  // both stylesheets paint it; both scripts poll the endpoint.
  const chatHtml = fs.readFileSync(path.join(ROOT, "public", "chat.html"), "utf8");
  const assistantHtml = fs.readFileSync(path.join(ROOT, "public", "assistant.html"), "utf8");
  const chatCss = fs.readFileSync(path.join(ROOT, "public", "chat.css"), "utf8");
  const assistantCss = fs.readFileSync(path.join(ROOT, "public", "assistant.css"), "utf8");
  const chatJs = fs.readFileSync(path.join(ROOT, "public", "chat.js"), "utf8");
  const assistantJs = fs.readFileSync(path.join(ROOT, "public", "assistant.js"), "utf8");
  new Function(chatJs); // must parse
  new Function(assistantJs); // must parse
  for (const [name, html] of [["chat", chatHtml], ["assistant", assistantHtml]]) {
    assert.ok(html.includes('id="comfyHealth"'), `${name} must expose #comfyHealth`);
    assert.ok(!/trycloudflare\.com|localhost:\d+|ngrok\.io/.test(html),
      `${name} must never hardcode a tunnel/server URL in HTML`);
  }
  for (const [name, css] of [["chat", chatCss], ["assistant", assistantCss]]) {
    assert.ok(/\.comfyHealth\s*\{/.test(css), `${name} CSS must style .comfyHealth`);
  }
  assert.ok(chatJs.includes("/api/comfy/health") && chatJs.includes("pollQueueOnce"),
    "chat must poll the health endpoint from the queue poller");
  assert.ok(assistantJs.includes("/api/comfy/health"),
    "assistant must poll the health endpoint from its heartbeat");

  // 4. Server: force 3 crashes via the real retry path with stubbed ComfyUI
  // (require-cache stub like image-gen.test.js; only ensure/generate are
  // stubbed — crashStats/alive/isLowVram stay real and share module state).
  const comfyPath = require.resolve("../comfy");
  require.cache[comfyPath] = {
    id: comfyPath, filename: comfyPath, loaded: true,
    exports: {
      ...realComfy,
      ensure: async () => true,
      generate: async () => { throw new Error("must not run in this test"); },
    },
    children: [], paths: [],
  };
  const server = require("../server");
  const listener = server.start(0);
  await new Promise((resolve) => listener.once("listening", resolve));
  const base = `http://127.0.0.1:${listener.address().port}`;
  try {
    for (let i = 0; i < 3; i++) {
      let n = 0;
      await realComfy.withComfyRetry(async () => {
        n++;
        if (n === 1) throw new TypeError("fetch failed");
        return "ok";
      }, async () => {});
    }
    const res = await fetch(base + "/api/comfy/health");
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.degraded, true, "3 crashes in the last hour must degrade");
    assert.ok(Number(body.crashesLastHour) >= 3, "crashesLastHour must count the forced crashes");
    assert.equal(typeof body.up, "boolean", "health must report up as a boolean");
    assert.equal(typeof body.lowVram, "boolean", "health must report lowVram as a boolean");
  } finally {
    await new Promise((resolve) => listener.close(resolve));
    listener.stopRunner();
  }

  // 5. Client (chat VM): degraded health shows the banner with the count;
  // healthy health hides it; #tunnelDot keeps working independently.
  {
    const healthRef = { health: { up: false, lowVram: false, degraded: true, crashesLastHour: 3 }, fail: false };
    const queueRef = { fail: false };
    const t = bootChat({ hostname: "abc.trycloudflare.com", origin: "https://abc.trycloudflare.com" }, queueRef, healthRef);
    await settle(30);
    await t.ui.pollQueueOnce();
    await settle(5);
    assert.equal(t.els.comfyHealth.hidden, false, "degraded health must show the banner");
    assert.ok(String(t.els.comfyHealth.textContent).includes("3"), "banner must show the crash count, got: " + t.els.comfyHealth.textContent);
    assert.ok(String(t.els.comfyHealth.textContent).includes("ComfyUI ล้มบ่อย"), "banner must use the Thai copy, got: " + t.els.comfyHealth.textContent);
    assert.equal(t.els.tunnelDot.classList.contains("is-ok"), true, "queue dot must stay ok while the banner shows");
    healthRef.health = { up: true, lowVram: false, degraded: false, crashesLastHour: 0 };
    await t.ui.pollQueueOnce();
    await settle(5);
    assert.equal(t.els.comfyHealth.hidden, true, "healthy ComfyUI must hide the banner");
    assert.equal(t.els.tunnelDot.classList.contains("is-ok"), true, "queue dot must be untouched by the banner");
    // A failed health fetch never throws out of the queue poll or flips the dot.
    healthRef.fail = true;
    await t.ui.pollQueueOnce();
    await settle(5);
    assert.equal(t.els.tunnelDot.classList.contains("is-ok"), true, "health outage must not flip the queue dot");
    // A failed queue poll still marks the dot dead while the banner keeps state.
    queueRef.fail = true;
    await t.ui.pollQueueOnce();
    await settle(5);
    assert.equal(t.els.tunnelDot.classList.contains("is-dead"), true, "failed queue poll must mark the dot dead");
  }

  console.log("figurine-comfy-health tests PASS");
}

function fakeEl(tag) {
  const el = {
    tagName: String(tag || "").toUpperCase(),
    children: [], attrs: {}, focused: false,
    classList: {
      set: new Set(),
      add(c) { this.set.add(c); },
      remove(c) { this.set.delete(c); },
      contains(c) { return this.set.has(c); },
    },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return Object.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; },
    removeAttribute(k) { delete this.attrs[k]; },
    appendChild(child) { this.children.push(child); child.parentElement = this; return child; },
    removeChild(child) {
      const i = this.children.indexOf(child);
      if (i >= 0) this.children.splice(i, 1);
      child.parentElement = null;
      return child;
    },
    replaceChildren(...nodes) { this.children = []; nodes.forEach((n) => this.appendChild(n)); },
    addEventListener(type, fn) { (this.listeners = this.listeners || {})[type] = fn; },
    removeEventListener() {},
    focus() { this.focused = true; },
    click() { if (this.listeners && this.listeners.click) this.listeners.click({ preventDefault() {}, stopPropagation() {} }); },
    value: "", textContent: "", disabled: false, hidden: false,
    files: [], parentElement: null, scrollTop: 0, scrollHeight: 100,
  };
  Object.defineProperty(el, "firstChild", { get() { return this.children[0] || null; } });
  return el;
}

async function settle(n) { for (let i = 0; i < (n || 40); i++) await new Promise((r) => setImmediate(r)); }

// Chat boot mirrors tests/tunnel-bar.test.js, plus the #comfyHealth banner
// el and a controllable /api/comfy/health branch.
function bootChat(location, failQueueRef, healthRef) {
  const els = {};
  for (const id of [
    "chatApp", "chatMessages", "chatModelPicker", "chatResolution", "chatVividness", "chatCfg", "chatSteps",
    "chatComposer", "chatAttach", "chatAttachButton", "chatPrompt", "chatSend", "chatClear",
    "chatModelStrength", "chatModelButton", "chatModelPanel", "chatModelSearch", "chatModelList",
    "chatSidebar", "chatNewSession", "chatSessionList", "chatSidebarToggle", "chatSidebarBackdrop",
    "chatProfileName", "chatSettings", "chatSettingsToggle", "chatQueuePill", "chatActiveNotice",
    "chatAttachStrip", "chatAttachPreview", "chatAttachPreviewWrap", "chatAttachRemove",
    "chatMaskIndicator", "chatMaskPaint", "chatBatchStrip",
    "tunnelBar", "tunnelLink", "tunnelCopy", "tunnelDot", "comfyHealth",
  ]) {
    els[id] = fakeEl("div");
  }
  els.chatResolution.value = "1024";
  const chatJs = fs.readFileSync(path.join(ROOT, "public", "chat.js"), "utf8");
  async function fakeFetch(url, options) {
    const u = String(url);
    if (u === "/api/jobs/queue") {
      if (failQueueRef && failQueueRef.fail) throw new Error("tunnel down");
      return { ok: true, json: async () => ({ running: 0, queued: 0, ids: [] }) };
    }
    if (u === "/api/comfy/health") {
      if (healthRef && healthRef.fail) throw new Error("health down");
      return { ok: true, json: async () => (healthRef && healthRef.health) || ({ up: true, lowVram: false, degraded: false, crashesLastHour: 0 }) };
    }
    if (u.startsWith("/api/chats?")) return { ok: true, json: async () => [] };
    if (u === "/api/chats") return { ok: true, json: async () => ({ id: "s1", title: "แชทใหม่", owner: "", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), messages: [] }) };
    if (u === "/api/chats/s1") return { ok: true, json: async () => ({ id: "s1", title: "แชทใหม่", owner: "", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), messages: [] }) };
    if (u === "/api/presets") return { ok: true, json: async () => ({ presets: [] }) };
    return { ok: true, json: async () => ({}) };
  }
  const sandbox = {
    window: {}, document: { getElementById: (id) => els[id] || null, createElement: (t) => fakeEl(t), querySelector: () => null, querySelectorAll: () => [], visibilityState: "hidden" },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    fetch: fakeFetch, Promise, setTimeout, clearTimeout, setInterval, clearInterval, console,
  };
  sandbox.window = sandbox;
  sandbox.location = location;
  const doc = sandbox.document;
  vm.runInNewContext(chatJs, sandbox);
  return { els, doc, ui: sandbox.window.ChatUI };
}

main().then(
  () => {},
  (err) => { console.error(err); process.exit(1); },
);
