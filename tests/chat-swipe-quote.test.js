// tests/chat-swipe-quote.test.js — swipe left on a chat bubble inserts its
// text into the composer (chat's answer to swipe-to-quote; chat has no
// reply-target system, so quoting means continuing from that text).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(ROOT, "public", "chat.html"), "utf8");
const js = fs.readFileSync(path.join(ROOT, "public", "chat.js"), "utf8");
const css = fs.readFileSync(path.join(ROOT, "public", "chat.css"), "utf8");

new Function(js); // must parse
assert.ok(html.includes('id="chatPrompt"'), "composer exists");
// Bubbles must let horizontal swipes reach JS (vertical scroll stays native).
assert.ok(
  /\.chatBubble[^{]*\{[^}]*touch-action\s*:\s*pan-y/.test(css),
  "chat bubbles allow horizontal swipe",
);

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
    value: "", textContent: "", label: "", title: "", disabled: false, hidden: false,
    files: [], parentElement: null, scrollTop: 0, scrollHeight: 100, style: {},
  };
  Object.defineProperty(el, "firstChild", { get() { return this.children[0] || null; } });
  return el;
}
function findBubble(host, id) {
  let hit = null;
  (function walk(n) {
    if (!n || hit) return;
    if (n.attrs && n.attrs["data-message-id"] === id) { hit = n; return; }
    (n.children || []).forEach(walk);
  })(host);
  return hit;
}
async function settle(n) { for (let i = 0; i < (n || 40); i++) await new Promise((r) => setImmediate(r)); }

function bootChat() {
  const els = {};
  for (const id of [
    "chatApp", "chatMessages", "chatModelPicker", "chatResolution", "chatVividness", "chatCfg", "chatSteps",
    "chatComposer", "chatAttach", "chatAttachButton", "chatPrompt", "chatSend", "chatClear",
    "chatModelStrength", "chatModelButton", "chatModelPanel", "chatModelSearch", "chatModelList",
    "chatSidebar", "chatNewSession", "chatSessionList", "chatSidebarToggle", "chatSidebarBackdrop",
    "chatProfileName", "chatSettings", "chatSettingsToggle", "chatQueuePill", "chatActiveNotice",
    "chatAttachStrip", "chatAttachPreview", "chatAttachPreviewWrap", "chatAttachRemove",
    "chatMaskIndicator", "chatMaskPaint", "chatBatchStrip",
  ]) {
    els[id] = fakeEl("div");
  }
  els.chatResolution.value = "1024";
  async function fakeFetch(url, options) {
    const u = String(url);
    if (u.startsWith("/api/chats?")) return { ok: true, json: async () => [] };
    if (u === "/api/chats") return { ok: true, json: async () => ({ id: "s1", title: "แชทใหม่", owner: "", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), messages: [] }) };
    if (u === "/api/chats/s1") return { ok: true, json: async () => ({ id: "s1", title: "แชทใหม่", owner: "", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), messages: [] }) };
    if (u === "/api/presets") return { ok: true, json: async () => ({ presets: [] }) };
    if (u === "/api/jobs/queue") return { ok: true, json: async () => ({ running: 0, queued: 0, ids: [] }) };
    if (u.includes("/image") || /\.(png|jpg|jpeg|webp)$/i.test(u)) {
      return {
        ok: true,
        headers: { get: () => "image/png" },
        arrayBuffer: async () => new Uint8Array([137, 80, 78, 71]).buffer,
      };
    }
    return { ok: true, json: async () => ({}) };
  }
  const sandbox = {
    window: {}, document: { getElementById: (id) => els[id] || null, createElement: (t) => fakeEl(t), querySelector: () => null, querySelectorAll: () => [], visibilityState: "hidden" },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    fetch: fakeFetch, Promise, setTimeout, clearTimeout, console,
    Blob, File, FormData,
  };
  sandbox.window = sandbox;
  vm.runInNewContext(js, sandbox);
  return { els, ui: sandbox.window.ChatUI };
}

async function swipeTests() {
  // 1. Swipe left on a text bubble puts its text into the composer + focuses it.
  {
    const t = bootChat();
    await settle(30);
    t.ui.render([{ id: "m1", role: "user", type: "text", text: "สวัสดีจ้า" }]);
    await settle(10);
    const bubble = findBubble(t.els.chatMessages, "m1");
    assert.ok(bubble, "bubble rendered");
    assert.equal(typeof bubble.listeners.touchstart, "function", "bubble listens for swipe start");
    assert.equal(typeof bubble.listeners.touchend, "function", "bubble listens for swipe end");
    bubble.listeners.touchstart({ touches: [{ clientX: 150, clientY: 60 }] });
    bubble.listeners.touchend({ changedTouches: [{ clientX: 60, clientY: 66 }] });
    await settle(10);
    assert.ok(String(t.els.chatPrompt.value).includes("สวัสดีจ้า"), "bubble text inserted into composer, got: " + t.els.chatPrompt.value);
    assert.equal(t.els.chatPrompt.focused, true, "composer focused for immediate typing");
  }

  // 2. A short drag is not a swipe: composer untouched.
  {
    const t = bootChat();
    await settle(30);
    t.ui.render([{ id: "m1", role: "user", type: "text", text: "สวัสดีจ้า" }]);
    await settle(10);
    const bubble = findBubble(t.els.chatMessages, "m1");
    bubble.listeners.touchstart({ touches: [{ clientX: 150, clientY: 60 }] });
    bubble.listeners.touchend({ changedTouches: [{ clientX: 130, clientY: 62 }] });
    await settle(10);
    assert.equal(String(t.els.chatPrompt.value), "", "short drag must not insert");
  }

  // 3. Swiping a textless, imageless bubble inserts nothing (and never throws).
  {
    const t = bootChat();
    await settle(30);
    t.ui.render([{ id: "m2", role: "assistant", type: "text", text: "" }]);
    await settle(10);
    const bubble = findBubble(t.els.chatMessages, "m2");
    assert.ok(bubble, "empty bubble rendered");
    bubble.listeners.touchstart({ touches: [{ clientX: 150, clientY: 60 }] });
    bubble.listeners.touchend({ changedTouches: [{ clientX: 60, clientY: 60 }] });
    await settle(10);
    assert.equal(String(t.els.chatPrompt.value), "", "no text to quote, composer untouched");
    assert.equal(t.els.chatAttachStrip.children.length, 0, "no image to attach");
  }

  // 4. Swiping an image-only bubble attaches its image to the composer.
  {
    const t = bootChat();
    await settle(30);
    t.ui.render([{ id: "m3", role: "assistant", type: "image", text: "", imageUrl: "/api/jobs/j1/image" }]);
    await settle(10);
    const bubble = findBubble(t.els.chatMessages, "m3");
    assert.ok(bubble, "image bubble rendered");
    bubble.listeners.touchstart({ touches: [{ clientX: 150, clientY: 60 }] });
    bubble.listeners.touchend({ changedTouches: [{ clientX: 60, clientY: 60 }] });
    await settle(10);
    assert.equal(t.els.chatAttachStrip.children.length, 1, "swiped image attached to composer");
    assert.equal(String(t.els.chatPrompt.value), "", "no text to quote, composer text untouched");
    assert.equal(t.els.chatPrompt.focused, true, "composer focused for immediate typing");
  }

  // 5. Swiping a bubble with both text and image quotes the text AND attaches.
  {
    const t = bootChat();
    await settle(30);
    t.ui.render([{ id: "m4", role: "user", type: "image", text: "ทำแบบนี้", imageUrl: "/api/jobs/j2/image" }]);
    await settle(10);
    const bubble = findBubble(t.els.chatMessages, "m4");
    assert.ok(bubble, "text+image bubble rendered");
    bubble.listeners.touchstart({ touches: [{ clientX: 150, clientY: 60 }] });
    bubble.listeners.touchend({ changedTouches: [{ clientX: 60, clientY: 60 }] });
    await settle(10);
    assert.ok(String(t.els.chatPrompt.value).includes("ทำแบบนี้"), "bubble text inserted into composer");
    assert.equal(t.els.chatAttachStrip.children.length, 1, "bubble image attached to composer");
  }

  // 6. While dragging left, the bubble follows the finger; release snaps back.
  {
    const t = bootChat();
    await settle(30);
    t.ui.render([{ id: "m5", role: "user", type: "text", text: "ลากดูหน่อย" }]);
    await settle(10);
    const bubble = findBubble(t.els.chatMessages, "m5");
    assert.ok(bubble, "bubble rendered");
    bubble.listeners.touchstart({ touches: [{ clientX: 150, clientY: 60 }] });
    bubble.listeners.touchmove({ touches: [{ clientX: 80, clientY: 62 }] });
    assert.ok(String(bubble.style.transform || "").includes("-70px"),
      "bubble tracks the finger mid-drag, got: " + bubble.style.transform);
    bubble.listeners.touchend({ changedTouches: [{ clientX: 60, clientY: 62 }] });
    await settle(10);
    assert.equal(String(bubble.style.transform || ""), "", "bubble snaps back after release");
    assert.ok(String(t.els.chatPrompt.value).includes("ลากดูหน่อย"), "full swipe still quotes");
  }
}

swipeTests().then(
  () => console.log("figurine-chat-swipe-quote tests PASS"),
  (err) => { console.error(err); process.exit(1); },
);
