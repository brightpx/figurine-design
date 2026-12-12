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
      return { ok: true, json: async () => (failQueueRef && failQueueRef.queueStats) || ({ running: 0, queued: 0, ids: [] }) };
    }
    if (u.startsWith("/api/chats?")) {
      if (failQueueRef && failQueueRef.chatsFail) throw new Error("sidebar refresh down");
      return { ok: true, json: async () => [] };
    }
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

function replyEl(tag) {
  const el = {
    tagName: String(tag || "div").toUpperCase(),
    children: [], listeners: {}, attributes: {}, style: {}, className: "", textContent: "", value: "", hidden: false, type: "",
    appendChild(child) { this.children.push(child); try { child.parentElement = this; } catch (_) {} return child; },
    removeChild(child) { const i = this.children.indexOf(child); if (i >= 0) this.children.splice(i, 1); return child; },
    replaceChildren(...a) { this.children = a.length ? a : []; },
    insertBefore(child, before) { const i = before ? this.children.indexOf(before) : -1; if (i >= 0) this.children.splice(i, 0, child); else this.children.unshift(child); try { child.parentElement = this; } catch (_) {} return child; },
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
    removeEventListener() {},
    setAttribute(name, value) { this.attributes[String(name)] = String(value); },
    getAttribute(name) { return this.attributes[name] ?? null; },
    removeAttribute(name) { delete this.attributes[name]; },
    click() { for (const fn of this.listeners.click || []) fn({ preventDefault() {}, stopPropagation() {} }); },
    focus() {},
    querySelector() { return null; }, querySelectorAll() { return []; },
  };
  el.classList = { set: new Set(), add(c) { this.set.add(c); }, remove(c) { this.set.delete(c); }, contains(c) { return this.set.has(c); } };
  return el;
}

// Assistant boot mirrors tests/assistant-header.test.js, plus the tunnel
// footer els. Hidden tab + no setInterval: if the dot still reads is-ok
// after boot, only the immediate heartbeat poll could have set it.
function bootAssistant(location) {
  const host = replyEl("main");
  const els = {
    assistantMessages: host, assistantPrompt: replyEl("textarea"), assistantComposer: replyEl("form"),
    assistantQuoteBar: replyEl("div"), assistantQuoteExcerpt: replyEl("span"), assistantQuoteCancel: replyEl("button"),
    assistantAttach: replyEl("input"), assistantAttachButton: replyEl("button"), assistantNew: replyEl("button"),
    assistantClear: replyEl("button"), assistantClearTop: replyEl("button"),
    assistantSidebarToggle: replyEl("button"), assistantSidebarBackdrop: replyEl("div"), assistantApp: replyEl("div"),
    assistantNewTop: replyEl("button"), assistantQueuePill: replyEl("span"),
    assistantProfileName: { ...replyEl("input"), value: "" }, assistantModel: replyEl("select"), assistantResolution: { ...replyEl("select"), value: "1024" },
    assistantSessionList: replyEl("div"), assistantNotice: replyEl("p"), assistantSend: replyEl("button"),
    tunnelBar: replyEl("div"), tunnelLink: replyEl("a"), tunnelCopy: replyEl("button"), tunnelDot: replyEl("span"),
  };
  els.assistantQueuePill.hidden = true;
  const now = new Date().toISOString();
  async function fakeFetch(url, options) {
    const u = String(url);
    const opts = options || {};
    if (u === "/api/jobs/queue") return { ok: true, json: async () => ({ running: 0, queued: 0, ids: [] }) };
    if (u === "/api/presets") return { ok: true, json: async () => ({ presets: [] }) };
    if (u.startsWith("/api/assistant-chats?")) return { ok: true, json: async () => ({ sessions: [] }) };
    if (u === "/api/assistant-chats") {
      if (String(opts.method || "").toUpperCase() === "POST") {
        return { ok: true, json: async () => ({ id: "fresh", title: "Assistant", owner: "", createdAt: now, updatedAt: now, messages: [], draftPrompt: "", imageContext: [], presetId: "", resolution: 1024 }) };
      }
      return { ok: true, json: async () => ({ sessions: [] }) };
    }
    if (u === "/api/assistant-chats/fresh") return { ok: true, json: async () => ({ id: "fresh", title: "Assistant", owner: "", createdAt: now, updatedAt: now, messages: [], draftPrompt: "", imageContext: [], presetId: "", resolution: 1024 }) };
    if (u === "/api/comfy/progress") return { ok: true, json: async () => ({}) };
    return { ok: true, json: async () => ({}) };
  }
  const moduleObj = { exports: {} };
  const sandbox = {
    module: moduleObj, exports: moduleObj.exports, console, FormData, Blob,
    window: {}, document: { getElementById: (id) => els[id] || null, createElement: replyEl, querySelector() { return null; }, querySelectorAll() { return []; }, body: replyEl("body"), visibilityState: "hidden" },
    localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    // NOTE: no setInterval here — startTunnelHeartbeat must no-op; the
    // immediate poll is what flips the dot.
    fetch: fakeFetch, Promise, setTimeout(fn) { return 0; }, clearTimeout() {},
  };
  sandbox.window = sandbox;
  sandbox.location = location;
  vm.runInNewContext(assistantJs, sandbox);
  return { els, api: moduleObj.exports };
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
  // 7. A sidebar-refresh failure must propagate (not be swallowed) and must
  // not paint the dot ok: the queue fetch succeeded but the follow-up work
  // did not. Poison createElement so renderSessionList (reached via the
  // active-queue refresh) throws deterministically.
  {
    const ref = { fail: false, queueStats: { running: 1, queued: 0, ids: ["j1"] } };
    const t = bootChat(TUNNEL, ref);
    await settle(30);
    t.doc.createElement = () => { throw new Error("dom down"); };
    await assert.rejects(t.ui.pollQueueOnce(), "refresh failure must propagate out of pollQueueOnce");
    assert.equal(t.els.tunnelDot.classList.contains("is-ok"), false, "failed refresh must not read ok");
    assert.equal(t.els.tunnelDot.classList.contains("is-dead"), true, "failed refresh must mark the dot dead");
  }
  // 8. IPv6 loopback ("::1", the form location.hostname returns) is local too.
  {
    const t = bootChat({ hostname: "::1", origin: "http://[::1]:3000" }, null);
    await settle(30);
    assert.ok(String(t.els.tunnelLink.textContent).includes("เปิดผ่าน tunnel เพื่อแชร์"),
      "::1 must show the share hint, got: " + t.els.tunnelLink.textContent);
    assert.equal(t.els.tunnelLink.getAttribute("href"), null, "::1 must render no link");
  }
  // 9. Assistant boots the bar too — and polls immediately, so the dot is
  // live on arrival even with the tab hidden and no 30s timer having fired.
  {
    const t = bootAssistant(TUNNEL);
    await settle(40);
    assert.ok(String(t.els.tunnelLink.textContent).includes(TUNNEL.origin),
      "assistant tunnel link must show the live origin, got: " + t.els.tunnelLink.textContent);
    assert.equal(t.els.tunnelLink.getAttribute("href"), TUNNEL.origin, "assistant tunnel link href must be the live origin");
    assert.equal(t.els.tunnelDot.classList.contains("is-ok"), true, "assistant dot must be ok right after boot (immediate poll)");
    t.api.stopAllJobPollers();
  }
}

tunnelTests().then(
  () => console.log("figurine-tunnel-bar tests PASS"),
  (err) => { console.error(err); process.exit(1); },
);
