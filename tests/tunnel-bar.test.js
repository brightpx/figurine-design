// tests/tunnel-bar.test.js — Task 1: tunnel link bar with copy + connection dot.
// Sidebar footer on /chat + /assistant shows the shareable tunnel URL
// (never hardcoded; rendered from window.location) with a copy button and
// a connection dot driven by the queue poller (is-ok / is-dead).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const chatHtml = fs.readFileSync(path.join(ROOT, "public", "chat.html"), "utf8");
const assistantHtml = fs.readFileSync(path.join(ROOT, "public", "assistant.html"), "utf8");
const chatCss = fs.readFileSync(path.join(ROOT, "public", "chat.css"), "utf8");
const assistantCss = fs.readFileSync(path.join(ROOT, "public", "assistant.css"), "utf8");
const chatJs = fs.readFileSync(path.join(ROOT, "public", "chat.js"), "utf8");
const assistantJs = fs.readFileSync(path.join(ROOT, "public", "assistant.js"), "utf8");

new Function(chatJs); // must parse
new Function(assistantJs); // must parse

// 1. Both pages expose the same sidebar-footer ids; the link is rendered by
// JS, never hardcoded in HTML.
for (const [name, html] of [["chat", chatHtml], ["assistant", assistantHtml]]) {
  for (const id of ["tunnelBar", "tunnelLink", "tunnelCopy", "tunnelDot"]) {
    assert.ok(html.includes(`id="${id}"`), `${name} sidebar must expose #${id}`);
  }
  assert.ok(!/trycloudflare\.com|localhost:\d+|ngrok\.io/.test(html),
    `${name} must never hardcode a tunnel/server URL in HTML`);
}
// 2. Both stylesheets paint the bar + dot states.
for (const [name, css] of [["chat", chatCss], ["assistant", assistantCss]]) {
  assert.ok(/\.tunnelBar\s*\{/.test(css), `${name} CSS must style .tunnelBar`);
  assert.ok(/\.tunnelDot\.is-ok/.test(css), `${name} CSS must paint the ok dot`);
  assert.ok(/\.tunnelDot\.is-dead/.test(css), `${name} CSS must paint the dead dot`);
}
// 3. Chat wires the dot into the existing queue poll; assistant runs a 30s
// heartbeat guarded by visibilityState.
assert.ok(chatJs.includes("updateTunnelDot") && chatJs.includes("pollQueueOnce"),
  "chat must update the tunnel dot from the queue poller");
assert.ok(/30000|30_?000|30 \* 1000/.test(assistantJs),
  "assistant must heartbeat every 30s");
assert.ok(assistantJs.includes("visibilityState"),
  "assistant heartbeat must respect tab visibility");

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
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; },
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

function bootChat(location, failQueueRef) {
  const els = {};
  for (const id of [
    "chatApp", "chatMessages", "chatModelPicker", "chatResolution", "chatVividness", "chatCfg", "chatSteps",
    "chatComposer", "chatAttach", "chatAttachButton", "chatPrompt", "chatSend", "chatClear",
    "chatModelStrength", "chatModelButton", "chatModelPanel", "chatModelSearch", "chatModelList",
    "chatSidebar", "chatNewSession", "chatSessionList", "chatSidebarToggle", "chatSidebarBackdrop",
    "chatProfileName", "chatSettings", "chatSettingsToggle", "chatQueuePill", "chatActiveNotice",
    "chatAttachStrip", "chatAttachPreview", "chatAttachPreviewWrap", "chatAttachRemove",
    "chatMaskIndicator", "chatMaskPaint", "chatBatchStrip",
    "tunnelBar", "tunnelLink", "tunnelCopy", "tunnelDot",
  ]) {
    els[id] = fakeEl("div");
  }
  els.chatResolution.value = "1024";
  async function fakeFetch(url, options) {
    const u = String(url);
    if (u === "/api/jobs/queue") {
      if (failQueueRef && failQueueRef.fail) throw new Error("tunnel down");
      return { ok: true, json: async () => ({ running: 0, queued: 0, ids: [] }) };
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
  vm.runInNewContext(chatJs, sandbox);
  return { els, ui: sandbox.window.ChatUI };
}

async function tunnelTests() {
  const TUNNEL = { hostname: "abc.trycloudflare.com", origin: "https://abc.trycloudflare.com" };
  // 4. On a tunnel host the bar links the live origin and the dot is not dead.
  {
    const t = bootChat(TUNNEL, null);
    await settle(30);
    assert.ok(String(t.els.tunnelLink.textContent).includes(TUNNEL.origin),
      "tunnel link must show the live origin, got: " + t.els.tunnelLink.textContent);
    assert.equal(t.els.tunnelLink.getAttribute("href"), TUNNEL.origin, "tunnel link href must be the live origin");
    assert.equal(t.els.tunnelDot.classList.contains("is-dead"), false, "dot must not start dead");
  }
  // 5. On localhost the bar shows the share hint instead of a link.
  {
    const t = bootChat({ hostname: "localhost", origin: "http://localhost:3000" }, null);
    await settle(30);
    assert.ok(String(t.els.tunnelLink.textContent).includes("เปิดผ่าน tunnel เพื่อแชร์"),
      "localhost must show the share hint, got: " + t.els.tunnelLink.textContent);
    assert.equal(t.els.tunnelLink.getAttribute("href"), null, "localhost must render no link");
  }
  // 6. A failed queue poll flips the dot to dead (never a stuck green dot).
  {
    const ref = { fail: false };
    const t = bootChat(TUNNEL, ref);
    await settle(30);
    assert.equal(t.els.tunnelDot.classList.contains("is-dead"), false, "dot alive while polls succeed");
    ref.fail = true;
    await t.ui.pollQueueOnce();
    await settle(5);
    assert.equal(t.els.tunnelDot.classList.contains("is-dead"), true, "failed poll must mark the dot dead");
    assert.equal(t.els.tunnelDot.classList.contains("is-ok"), false, "dead dot must not also read ok");
  }
}

tunnelTests().then(
  () => console.log("figurine-tunnel-bar tests PASS"),
  (err) => { console.error(err); process.exit(1); },
);
