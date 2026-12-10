// tests/assistant-quote-draft.test.js — draft prompt boxes are quotable:
// tapping the prompt box quotes THAT draft so the next message continues it.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const js = fs.readFileSync(path.join(ROOT, "public", "assistant.js"), "utf8");
const css = fs.readFileSync(path.join(ROOT, "public", "assistant.css"), "utf8");

new Function(js); // must parse

// 1. The prompt box shows it is tappable (cursor affordance like chat bubbles).
assert.ok(
  /\.assistantDraftBlock\s*\{[^}]*cursor\s*:\s*pointer/.test(css),
  "draft box has pointer affordance",
);
// Bubbles must let horizontal swipes reach JS (vertical scroll stays native).
assert.ok(
  /\.assistantMsg[^{]*\{[^}]*touch-action\s*:\s*pan-y/.test(css),
  "assistant bubbles allow horizontal swipe",
);

function replyEl(tag) {
  const el = {
    tagName: String(tag || "div").toUpperCase(),
    children: [], listeners: {}, attributes: {}, style: {}, className: "", textContent: "", value: "", hidden: false, type: "",
    appendChild(child) { this.children.push(child); try { child.parentElement = this; } catch (_) {} return child; },
    removeChild(child) { const i = this.children.indexOf(child); if (i >= 0) this.children.splice(i, 1); try { if (child) child.parentElement = null; } catch (_) {} return child; },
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
function textTree(node) { return String(node.textContent || "") + (node.children || []).map(textTree).join(""); }

function bootDraft(sessionDraft) {
  const host = replyEl("main");
  const prompt = replyEl("textarea"); prompt.value = "";
  const form = replyEl("form");
  const quoteBar = replyEl("div"); quoteBar.hidden = true;
  const quoteExcerpt = replyEl("span");
  const session = {
    id: "s1", title: "One", owner: "", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
    messages: [{
      id: "d1", role: "assistant", text: "ปรับให้แล้วครับ ลองดูว่าโอเคไหม",
      hasDraft: true, draftSnapshot: "A red fox running in a field.",
      createdAt: Date.now(),
    }],
    draftPrompt: String(sessionDraft || ""),
    imageContext: [], presetId: "", resolution: 1024, source: "assistant",
  };
  const chatReplies = [];
  async function fakeFetch(url, options) {
    const u = String(url);
    const opts = options || {};
    if (u === "/api/presets") return { ok: true, json: async () => ({ presets: [] }) };
    if (u.startsWith("/api/assistant-chats?")) return { ok: true, json: async () => ({ sessions: [{ id: "s1", title: "One" }] }) };
    if (u === "/api/assistant-chats/s1") return { ok: true, json: async () => session };
    if (u === "/api/chat-reply") { chatReplies.push(JSON.parse(opts.body)); return { ok: true, json: async () => ({ text: "ok" }) }; }
    if (u === "/api/translate") return { ok: true, json: async () => ({ text: "" }) };
    return { ok: true, json: async () => ({}) };
  }
  const els = {
    assistantMessages: host, assistantPrompt: prompt, assistantComposer: form,
    assistantQuoteBar: quoteBar, assistantQuoteExcerpt: quoteExcerpt, assistantQuoteCancel: replyEl("button"),
    assistantAttach: replyEl("input"), assistantAttachButton: replyEl("button"), assistantNew: replyEl("button"),
    assistantProfileName: { ...replyEl("input"), value: "" }, assistantModel: replyEl("select"), assistantResolution: { ...replyEl("select"), value: "1024" },
    assistantSessionList: replyEl("div"), assistantNotice: replyEl("p"), assistantSend: replyEl("button"),
    assistantApp: replyEl("div"), assistantSidebarToggle: replyEl("button"), assistantSidebarBackdrop: replyEl("div"),
    assistantClear: replyEl("button"), assistantClearTop: replyEl("button"),
  };
  const moduleObj = { exports: {} };
  const sandbox = {
    module: moduleObj, exports: moduleObj.exports, console, FormData, Blob,
    window: {}, document: { getElementById: (id) => els[id] || null, createElement: replyEl, querySelector() { return null; }, querySelectorAll() { return []; }, body: replyEl("body") },
    localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    fetch: fakeFetch, Promise, setTimeout(fn) { return 0; }, clearTimeout() {},
  };
  sandbox.window = sandbox;
  vm.runInNewContext(js, sandbox);
  return { host, prompt, form, quoteBar, quoteExcerpt, session, chatReplies, api: moduleObj.exports };
}

async function quoteDraftTests() {
  // 2. Tapping the prompt box quotes THAT draft (bar shows, excerpt is the draft).
  {
    const t = bootDraft("");
    await settle(30);
    const blocks = findAll(t.host, (n) => hasClass(n, "assistantDraftBlock"));
    assert.equal(blocks.length, 1, "draft box rendered");
    blocks[0].click();   // tap the prompt box itself (not the bubble padding)
    await settle(10);
    assert.equal(t.quoteBar.hidden, false, "tapping the prompt box opens the quote bar");
    assert.ok(
      String(t.quoteExcerpt.textContent).includes("ปรับให้แล้วครับ"),
      "quote bar shows the message text, got: " + String(t.quoteExcerpt.textContent),
    );
    assert.ok(
      !String(t.quoteExcerpt.textContent).includes("red fox"),
      "prompt itself appears only in the code box, never repeated in the quote",
    );
    t.api.stopAllJobPollers();
  }

  // 4. Swipe left on a bubble quotes it, exactly like tapping it.
  {
    const t = bootDraft("");
    await settle(30);
    const bubbles = findAll(t.host, (n) => n.attributes && n.attributes["data-message-id"] === "d1");
    assert.ok(bubbles.length, "bubble rendered");
    const el = bubbles[0];
    assert.ok(el.listeners.touchstart && el.listeners.touchstart.length, "bubble listens for swipe start");
    assert.ok(el.listeners.touchend && el.listeners.touchend.length, "bubble listens for swipe end");
    el.listeners.touchstart[0]({ touches: [{ clientX: 150, clientY: 60 }] });
    el.listeners.touchend[0]({ changedTouches: [{ clientX: 60, clientY: 66 }] });
    await settle(10);
    assert.equal(t.quoteBar.hidden, false, "swipe left quotes the bubble like a tap");
    t.api.stopAllJobPollers();
  }

  // 5. A short drag is not a swipe: no quote opens.
  {
    const t = bootDraft("");
    await settle(30);
    const el = findAll(t.host, (n) => n.attributes && n.attributes["data-message-id"] === "d1")[0];
    assert.ok(el.listeners.touchstart && el.listeners.touchstart.length, "bubble listens for swipe start");
    assert.ok(el.listeners.touchend && el.listeners.touchend.length, "bubble listens for swipe end");
    el.listeners.touchstart[0]({ touches: [{ clientX: 150, clientY: 60 }] });
    el.listeners.touchend[0]({ changedTouches: [{ clientX: 130, clientY: 62 }] });
    await settle(10);
    assert.equal(t.quoteBar.hidden, true, "short drag must not quote");
    t.api.stopAllJobPollers();
  }

  // 3. Continuing a quoted draft refines THAT snapshot, not the session latest.
  {
    const t = bootDraft("A blue whale swimming in the ocean.");
    await settle(30);
    const foxBlock = findAll(t.host, (n) => hasClass(n, "assistantDraftBlock") && String(n.textContent).includes("red fox"))[0];
    assert.ok(foxBlock, "older draft box rendered");
    foxBlock.click();
    await settle(10);
    t.prompt.value = "ให้คุกเข่า";
    t.form.listeners.submit[0]({ preventDefault() {} });
    await settle(40);
    assert.ok(t.chatReplies.length >= 1, "chat-reply sent");
    const payload = t.chatReplies[t.chatReplies.length - 1];
    assert.equal(payload.draft, "A red fox running in a field.", "quoted snapshot is the refine base, not session latest");
    assert.equal(payload.quotedText, "ปรับให้แล้วครับ ลองดูว่าโอเคไหม", "quoted message text contract unchanged");
    t.api.stopAllJobPollers();
  }
}

quoteDraftTests().then(
  () => console.log("figurine-assistant-quote-draft tests PASS"),
  (err) => { console.error(err); process.exit(1); },
);
