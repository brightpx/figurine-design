// tests/assistant-header.test.js — assistant header mirrors /chat: brand +
// growing model picker + queue pill + new-session button in one top row.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(ROOT, "public", "assistant.html"), "utf8");
const js = fs.readFileSync(path.join(ROOT, "public", "assistant.js"), "utf8");
const css = fs.readFileSync(path.join(ROOT, "public", "assistant.css"), "utf8");

new Function(js); // must parse

// 1. Top-row anatomy like /chat: toggle, brand, model picker, queue pill, new.
assert.ok(html.includes('id="assistantBrand"'), "brand element like chat");
assert.ok(html.includes("PLAYGROUND"), "brand text like chat");
assert.ok(html.includes('id="assistantNewTop"'), "header new-session button like chat +");
assert.ok(html.includes('id="assistantQueuePill"'), "queue pill like chat");
{
  const order = ["assistantSidebarToggle", "assistantBrand", "assistantModel", "assistantQueuePill", "assistantNewTop", "assistantClearTop"]
    .map((id) => html.indexOf(`id="${id}"`));
  assert.ok(order.every((i) => i >= 0), "all top-row controls present, got: " + order.join(","));
  const sorted = order.slice().sort((a, b) => a - b);
  assert.deepEqual(order, sorted, "top-row order mirrors chat: toggle, brand, picker, pill, new, clear");
}
// 2. Old controls keep working (ids preserved).
for (const id of ["assistantSidebarToggle", "assistantModel", "assistantResolution", "assistantClearTop", "assistantClear", "assistantNew"]) {
  assert.ok(html.includes(`id="${id}"`), "existing control kept: " + id);
}
// 3. Header + pill styling hooks exist.
assert.ok(/\.assistantTopRow\s*\{[^}]*display\s*:\s*flex/.test(css), "top row lays out like chat");
assert.ok(css.includes("assistantQueuePill"), "queue pill styled");
assert.ok(/\.assistantQueuePill\[hidden\]\s*\{[^}]*display\s*:\s*none/.test(css), "pill hides when idle like chat");
assert.ok(css.includes("assistantNewTop"), "new button styled");
assert.ok(css.includes("assistantBrand"), "brand styled");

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
  el.classList = { add() {}, remove() {}, toggle() {}, contains() { return false; } };
  return el;
}
async function settle(n) { for (let i = 0; i < (n || 40); i++) await new Promise((r) => setImmediate(r)); }

function bootHeader(session) {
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
  };
  els.assistantQueuePill.hidden = true;
  const calls = [];
  async function fakeFetch(url, options) {
    const u = String(url);
    const opts = options || {};
    calls.push({ url: u, method: String(opts.method || "GET").toUpperCase() });
    if (u === "/api/presets") return { ok: true, json: async () => ({ presets: [] }) };
    if (u.startsWith("/api/assistant-chats?")) return { ok: true, json: async () => ({ sessions: [{ id: session.id, title: "One" }] }) };
    if (u === "/api/assistant-chats") {
      if (String(opts.method || "").toUpperCase() === "POST") {
        return { ok: true, json: async () => ({ id: "fresh", title: "Assistant", owner: "", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), messages: [], draftPrompt: "", imageContext: [], presetId: "", resolution: 1024 }) };
      }
      return { ok: true, json: async () => session };
    }
    if (u === "/api/assistant-chats/s1") return { ok: true, json: async () => session };
    if (u === "/api/jobs/j1") return { ok: true, json: async () => ({ id: "j1", status: session.messages.some((m) => String(m.jobId) === "j1" && m.jobStatus === "done") ? "done" : "running" }) };
    if (u === "/api/comfy/progress") return { ok: true, json: async () => ({}) };
    return { ok: true, json: async () => ({}) };
  }
  const moduleObj = { exports: {} };
  const sandbox = {
    module: moduleObj, exports: moduleObj.exports, console, FormData, Blob,
    window: {}, document: { getElementById: (id) => els[id] || null, createElement: replyEl, querySelector() { return null; }, querySelectorAll() { return []; }, body: replyEl("body") },
    localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    fetch: fakeFetch, Promise, setTimeout(fn) { return 0; }, clearTimeout() {},
  };
  sandbox.window = sandbox;
  vm.runInNewContext(js, sandbox);
  return { els, host, calls, session, api: moduleObj.exports };
}

async function headerTests() {
  // 4. Header new button creates a session (same as the sidebar one).
  {
    const t = bootHeader({ id: "s1", title: "One", owner: "", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z", messages: [], draftPrompt: "", imageContext: [], presetId: "", resolution: 1024 });
    await settle(30);
    const postsBefore = t.calls.filter((c) => c.url === "/api/assistant-chats" && c.method === "POST").length;
    t.els.assistantNewTop.listeners.click[0]({ preventDefault() {}, stopPropagation() {} });
    await settle(20);
    const postsAfter = t.calls.filter((c) => c.url === "/api/assistant-chats" && c.method === "POST").length;
    assert.equal(postsAfter, postsBefore + 1, "header + creates a session");
    t.api.stopAllJobPollers();
  }

  // 5. Queue pill counts in-flight generations, hides when settled.
  {
    const session = { id: "s1", title: "One", owner: "", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z", messages: [{ id: "m1", role: "assistant", text: "เริ่มสร้างภาพแล้ว 🎨", jobId: "j1", jobStatus: "running", createdAt: Date.now() }], draftPrompt: "", imageContext: [], presetId: "", resolution: 1024 };
    const t = bootHeader(session);
    await settle(40);
    assert.equal(t.els.assistantQueuePill.hidden, false, "pill visible while a job runs");
    assert.ok(String(t.els.assistantQueuePill.textContent).match(/\d+/), "pill shows the count, got: " + t.els.assistantQueuePill.textContent);
    session.messages[0].jobStatus = "done";
    t.api.render(session.messages);
    await settle(10);
    assert.equal(t.els.assistantQueuePill.hidden, true, "pill hides when nothing runs");
    t.api.stopAllJobPollers();
  }
  // 6. The brand is a link back to /chat.
  {
    const m = html.match(/<(a|strong|span|div)[^>]*id="assistantBrand"[^>]*>/) || [];
    assert.equal(m[1], "a", "brand must be a link, got <" + (m[1] || "?") + ">");
    assert.ok(/<a[^>]*id="assistantBrand"[^>]*href="\/chat"[^>]*>|<a[^>]*href="\/chat"[^>]*id="assistantBrand"[^>]*>/.test(html), "brand links to /chat");
  }
}

headerTests().then(
  () => console.log("figurine-assistant-header tests PASS"),
  (err) => { console.error(err); process.exit(1); },
);
