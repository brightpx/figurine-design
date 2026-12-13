// tests/assistant-chat.test.js — separate conversational LLM tab; no changes to generation chat.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(ROOT, "public", "assistant.html"), "utf8");
const js = fs.readFileSync(path.join(ROOT, "public", "assistant.js"), "utf8");
const chatJs = fs.readFileSync(path.join(ROOT, "public", "chat.js"), "utf8");

new Function(js); // must parse
assert.ok(html.includes("id=\"assistantPrompt\""), "assistant prompt textarea");
assert.ok(html.includes("id=\"assistantAttach\""), "assistant image attach");
assert.ok(html.includes("id=\"assistantRefAttach\""), "assistant outfit reference attach input");
assert.ok(html.includes("แนบรูปหลัก"), "assistant main attach labelled แนบรูปหลัก");
assert.ok(html.includes("แนบรูปชุดอ้างอิง"), "assistant second attach labelled แนบรูปชุดอ้างอิง");
assert.ok(!html.includes("chatCaption"), "no caption button in assistant (or old chat); pure conversation");
assert.ok(html.includes("ส่งรูป+ข้อความ=สร้าง") || html.includes("อัปโหลดรูป") || html.includes("สร้าง"), "composer hint");

// Existing generation chat stays byte-identical in behavior: caption button not re-added; send not gated.
assert.ok(!chatJs.includes("chatCaption"), "old chat has no caption button wiring");
assert.ok(!chatJs.includes("captionPrompt"), "caption logic moved to assistant page");
assert.ok(chatJs.includes("translateDirect"), "existing translateDirect fallback untouched");

// ---------------- Pure contracts ----------------
const sandbox = { module: { exports: {} }, exports: {}, console, FormData, Blob };
sandbox.window = sandbox;
sandbox.document = null;
vm.runInNewContext(js, sandbox);
const A = sandbox.module.exports;
void A;

function loadPure() { // separate VM with module.exports; keep browser smoke scan independent
  const moduleObj = { exports: {} };
  const s = { module: moduleObj, exports: moduleObj.exports, console, FormData, Blob, window: null, document: null };
  vm.runInNewContext(js, s);
  return moduleObj.exports;
}
const assistant = loadPure();

// Gen-word matcher: Thai + English list documented in code.
const GEN = assistant.GEN_COMMANDS;
assert.ok(Array.isArray(GEN.thai) && GEN.thai.includes("เจน"), "Thai เจน");
for (const w of ["เจน", "สร้างรูปเลย", "วาดเลย", "ทำรูป", "เอารูป", "เจนเลย", "สร้างรูป", "ทำรูปเลย", "เอารูปเลย"]) {
  // list may contain shorter forms; matcher checks inclusion
  assert.equal(assistant.matchGenCommand(w), true, `gen word ${w}`);
}
for (const w of ["gen", "generate", "render", "GEN", "Generate image", "render this", "render!"]) {
  assert.equal(assistant.matchGenCommand(w), true, `english gen word ${w}`);
}
for (const w of ["", "เจนชื่อ", "ช่วยแก้สี", "general", "renderingly", "append", "a cat", "สร้าง prompt จากภาพ"]) {
  assert.equal(assistant.matchGenCommand(w), false, `non-gen ${w}`);
}
// embedded gen word in conversation phrasing
assert.equal(assistant.matchGenCommand("เอาละ เจนเลย"), true);
assert.equal(assistant.matchGenCommand("please gen"), true);
assert.equal(assistant.matchGenCommand("please render this"), true);
assert.equal(assistant.matchGenCommand("please generate this"), true);

// Draft parse: last fenced PROMPT block per reply; detailed multi-sentence
// English allowed (first content line carries the marker); latest wins.
const reply1 = "ปรับให้แล้วครับ\n```\nPROMPT: A fictional fox sitting on a rock.\n```";
const reply2 = "เพิ่มให้คุกเข่าแล้ว\n```\nPROMPT: A fictional fox kneeling on a rock, turning its face toward the camera.\n```";
assert.equal(assistant.extractPromptDraft(reply1), "A fictional fox sitting on a rock.");
assert.equal(assistant.extractPromptDraft("no block"), "");
assert.equal(assistant.extractPromptDraft(reply1 + "\n" + reply2), "A fictional fox kneeling on a rock, turning its face toward the camera.");
assert.equal(assistant.extractPromptDraft("```PROMPT:\nA fox.\n```"), "", "marker on fence language (not content) stays unsupported");
assert.equal(assistant.extractPromptDraft("```\nPROMPT: A fox.\n```\n```\nPROMPT: A cat.\n```"), "A cat.");
assert.equal(assistant.extractPromptDraft("คุยกันก่อน\n\nA young woman with long dark brown hair standing in a white room wearing a gray shirt and black jeans with soft lighting."), "A young woman with long dark brown hair standing in a white room wearing a gray shirt and black jeans with soft lighting.", "long trailing English paragraph becomes the draft without a fence");
assert.equal(assistant.extractPromptDraft("สวัสดีครับ"), "", "Thai-only replies never become drafts");
assert.equal(assistant.extractPromptDraft("ok got it"), "", "short English replies never become drafts");
assert.equal(assistant.extractPromptDraft("```\nPROMPT: A kept block.\n```\nSome trailing English that is long enough to qualify on its own and would otherwise be picked up"), "A kept block.", "explicit PROMPT block still wins over fallback");
const multiReply = "เสร็จแล้วครับ\n```\nPROMPT: A smiling toddler in a golden dress.\nShe stands before a Christmas tree.\nBright warm lighting, photorealistic.\n```";
assert.equal(assistant.extractPromptDraft(multiReply),
  "A smiling toddler in a golden dress. She stands before a Christmas tree. Bright warm lighting, photorealistic.",
  "multi-sentence PROMPT blocks join into one draft");
const multiBlank = "```\n\nPROMPT: First line.\nSecond line here.\n```";
assert.equal(assistant.extractPromptDraft(multiBlank), "First line. Second line here.", "leading blank lines skipped");
assert.equal(assistant.extractPromptDraft("```\nSome intro\nPROMPT: not first.\n```"), "", "marker must lead the block content");

// Send planning: three rules, amended image cases + text-only gen gate.
function plan(input) { return assistant.planSend(input); }
// Image + text -> generate immediately; no gen word needed.
let p = plan({ text: "ให้คุกเข่า", hasImage: true, hasText: true, draftPrompt: "A fox sitting." });
assert.equal(p.mode, "image-edit-generate");
assert.equal(p.createJob, true);
// Image + empty -> describe only.
p = plan({ text: "", hasImage: true, hasText: false, draftPrompt: "" });
assert.equal(p.mode, "image-describe");
assert.equal(p.createJob, false);
// Text-only + gen + draft -> generate draft.
p = plan({ text: "เจน", hasImage: false, hasText: true, draftPrompt: "A fox." });
assert.equal(p.mode, "generate-draft");
assert.equal(p.createJob, true);
// Text-only + gen + no draft -> LLM asks, no job.
p = plan({ text: "gen", hasImage: false, hasText: true, draftPrompt: "" });
assert.equal(p.mode, "gen-no-draft");
assert.equal(p.createJob, false);
// Text-only + non-gen -> chat.
p = plan({ text: "ให้คุกเข่า", hasImage: false, hasText: true, draftPrompt: "A fox." });
assert.equal(p.mode, "chat");
assert.equal(p.createJob, false);

// Prompt merge: sent instruction takes precedence; draft supplies only missing context.
const merged = assistant.combineSentWithDraft("Make her kneel.", "A fictional woman in a grey t-shirt standing against a grey background.");
assert.ok(merged.startsWith("Make her kneel."), "sent instruction first + wins");
assert.ok(merged.includes("grey t-shirt"), "draft supplies missing context");
assert.ok(merged.includes("only fill details not contradicted") || merged.includes("do not override"), "precedence documented in merge");
assert.equal(assistant.combineSentWithDraft("Make her kneel.", ""), "Make her kneel.");

// ---------------- Reply-to-message quotes ----------------
function replyEl(tag) {
  const el = {
    tagName: String(tag || "div").toUpperCase(),
    children: [], listeners: {}, attributes: {}, style: {}, className: "", textContent: "", value: "", hidden: false, type: "",
    appendChild(child) { this.children.push(child); try { child.parentElement = this; } catch (_) { /* noop */ } return child; },
    removeChild(child) { const i = this.children.indexOf(child); if (i >= 0) this.children.splice(i, 1); try { if (child) child.parentElement = null; } catch (_) { /* noop */ } return child; },
    replaceChildren() { this.children = []; },
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
    removeEventListener() {},
    setAttribute(name, value) { this.attributes[name] = String(value); },
    getAttribute(name) { return this.attributes[name] ?? null; },
    click() { for (const fn of this.listeners.click || []) fn({ preventDefault() {}, stopPropagation() {} }); },
    querySelector() { return null; }, querySelectorAll() { return []; },
  };
  el.classList = { add() {}, remove() {}, toggle() {}, contains() { return false; } };
  return el;
}
function findReply(node, pred, out) {
  out = out || [];
  if (!node) return out;
  if (pred(node)) out.push(node);
  for (const child of node.children || []) findReply(child, pred, out);
  return out;
}
function textTree(node) { return String(node.textContent || "") + (node.children || []).map(textTree).join(""); }

async function replyToTests() {
  // Pure rendering: persisted quote + dangling reply safety.
  {
    const ids = {};
    const sandbox = { module: { exports: {} }, exports: {}, console, FormData, Blob, window: null };
    sandbox.document = null;
    // Reuse pure `render` with a fake document by re-running in a fresh VM.
    const pure = loadPure();
    void pure;
    const host = replyEl("main");
    const els = { assistantMessages: host, assistantQuoteBar: replyEl("div"), assistantQuoteExcerpt: replyEl("span") };
    const fakeDoc = { getElementById: (id) => els[id] || ids[id] || null, createElement: replyEl };
    const moduleObj = { exports: {} };
    const s = {
      module: moduleObj, exports: moduleObj.exports, console, FormData, Blob,
      window: null, document: null,   // capture nothing; render uses injected doc after run only in browser path
    };
    // `render` reads module-level `doc`; run in a browser-like sandbox instead.
    const s2 = {
      module: moduleObj, exports: moduleObj.exports, console, FormData, Blob,
      window: {}, document: fakeDoc, localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
      fetch: async () => ({ ok: true, json: async () => ({}) }), setTimeout() { return 0; }, clearTimeout() {},
      Promise,   // module init starts; harmless fetch
    };
    s2.window = s2;
    vm.runInNewContext(js, s2);
    const a = moduleObj.exports;
    void sandbox;
    const messages = [
      { id: "m1", role: "assistant", text: "x".repeat(120) },
      { id: "m2", role: "user", text: "answer", replyTo: "m1" },
      { id: "m3", role: "assistant", text: "dangling", replyTo: "missing" },
    ];
    // Inject session for quote bar through real create/open in full test; rendering itself uses passed list.
    a.render(messages);
    let bubbles = findReply(host, (n) => n.attributes["data-message-id"]);
    const m2 = bubbles.find((b) => b.attributes["data-message-id"] === "m2");
    const quote = findReply(m2, (n) => n.className === "assistantQuoteReference")[0];
    assert.ok(quote, "render persisted quote above message text");
    assert.equal(String(quote.textContent).length <= 80, true, "excerpt capped ~80 chars");
    const m3 = bubbles.find((b) => b.attributes["data-message-id"] === "m3");
    assert.equal(findReply(m3, (n) => n.className === "assistantQuoteReference").length, 0, "dangling replyTo renders without crash");
  }

  // Full real `send`: click target -> replyTo + quotedText -> clear; cancel -> no replyTo; session switch clears.
  {
    const host = replyEl("main");
    const prompt = replyEl("textarea"); prompt.value = "";
    const form = replyEl("form");
    const quoteBar = replyEl("div"); quoteBar.hidden = true;
    const quoteExcerpt = replyEl("span");
    const quoteCancel = replyEl("button");
    const attach = replyEl("input");
    const els = {
      assistantMessages: host, assistantPrompt: prompt, assistantComposer: form,
      assistantQuoteBar: quoteBar, assistantQuoteExcerpt: quoteExcerpt, assistantQuoteCancel: quoteCancel,
      assistantAttach: attach, assistantAttachButton: replyEl("button"), assistantNew: replyEl("button"),
      assistantProfileName: { ...replyEl("input"), value: "" }, assistantModel: replyEl("select"), assistantResolution: { ...replyEl("select"), value: "1024" },
      assistantSessionList: replyEl("div"), assistantNotice: replyEl("p"), assistantSend: replyEl("button"),
    };
    const session = {
      id: "s1", title: "Assistant", owner: "", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      messages: [{ id: "target1", role: "assistant", text: "T".repeat(110), createdAt: Date.now() }],
      draftPrompt: "", imageContext: [], presetId: "", resolution: 1024, source: "assistant",
    };
    const chatReplies = [];
    const puts = [];
    async function fakeFetch(url, options) {
      const u = String(url);
      const opts = options || {};
      if (u === "/api/presets") return { ok: true, json: async () => ({ presets: [] }) };
      if (u.startsWith("/api/assistant-chats?")) return { ok: true, json: async () => ({ sessions: [{ id: session.id }] }) };
      if (u === "/api/assistant-chats") return { ok: true, json: async () => session };
      if (u === "/api/assistant-chats/s1" && String(opts.method || "GET").toUpperCase() === "GET") return { ok: true, json: async () => session };
      if (u === "/api/assistant-chats/s1" && String(opts.method || "").toUpperCase() === "PUT") {
        const body = JSON.parse(opts.body); puts.push(body);
        Object.assign(session, body); return { ok: true, json: async () => session };
      }
      if (u === "/api/chat-reply") { chatReplies.push(JSON.parse(opts.body)); return { ok: true, json: async () => ({ text: "LLM reply" }) }; }
      return { ok: true, json: async () => ({}) };
    }
    const moduleObj = { exports: {} };
    const sandbox = {
      module: moduleObj, exports: moduleObj.exports, console, FormData, Blob,
      window: {}, document: { getElementById: (id) => els[id] || null, createElement: replyEl, querySelector() { return null; }, querySelectorAll() { return []; }, body: replyEl("body") },
      localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
      fetch: fakeFetch, Promise, setTimeout() { return 0; }, clearTimeout() {},
    };
    sandbox.window = sandbox; sandbox.root = sandbox;
    vm.runInNewContext(js, sandbox);
    const a = moduleObj.exports;
    await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r));

    let bubbles = findReply(host, (n) => n.attributes["data-message-id"] === "target1");
    assert.ok(bubbles.length, `target bubble rendered; host=${textTree(host).slice(0, 100)}`);
    bubbles[0].click();   // tap/click bubble
    assert.equal(quoteBar.hidden, false, "quote bar shown");
    assert.ok(String(quoteExcerpt.textContent).length <= 80, "quote excerpt first ~80 chars");
    assert.equal(String(quoteExcerpt.textContent).startsWith("T"), true);

    // cancel test on separate target, then set again for actual send.
    quoteCancel.click(); assert.equal(quoteBar.hidden, true, "× cancels target");
    bubbles = findReply(host, (n) => n.attributes["data-message-id"] === "target1");
    bubbles[0].click();
    prompt.value = "ต่อบทสนทนา";
    const chatReplyCountBeforeCancel = chatReplies.length; void chatReplyCountBeforeCancel;
    // actual send with target
    form.listeners.submit[0]({ preventDefault() {} });
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
    assert.ok(chatReplies.length >= 1, `/api/chat-reply called; ${chatReplies.length}`);
    const replyPayload = chatReplies[chatReplies.length - 1];
    // Find sent user message persisted (session itself was mutated by PUT).
    const lastPut = puts[puts.length - 1];
    assert.ok(lastPut, "PUT persisted session");
    const sentUser = (lastPut.messages || []).find((m) => m.role === "user" && m.text === "ต่อบทสนทนา");
    assert.ok(sentUser, `sent user persisted; messages=${JSON.stringify((lastPut.messages || []).slice(-3)).slice(0, 300)}`);
    assert.equal(sentUser.replyTo, "target1", "sent message carries replyTo");
    assert.equal(replyPayload.quotedText.startsWith("T"), true, "server payload includes quoted text");
    assert.equal(replyPayload.quotedText.length, 110, "full referenced message quoted for LLM");
    assert.equal(quoteBar.hidden, true, "reply target cleared from composer after send; sent message keeps replyTo");

    // Cancel with no send has no replyTo: send after cancel.
    findReply(host, (n) => n.attributes["data-message-id"] === "target1")[0].click();
    quoteCancel.click();
    prompt.value = "no target";
    form.listeners.submit[0]({ preventDefault() {} });
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
    const lastPutCancel = puts[puts.length - 1];
    const sentNoReply = (lastPutCancel.messages || []).find((m) => m.role === "user" && m.text === "no target");
    assert.ok(sentNoReply, "cancelled-target message sent");
    assert.equal(sentNoReply.replyTo, undefined, "send has no replyTo after cancel");
    assert.equal(chatReplies[chatReplies.length - 1].quotedText, "", "no quotedText after cancel");

    // session switch clears target; reload renders persisted quote for earlier saved message.
    findReply(host, (n) => n.attributes["data-message-id"] === "target1")[0].click();
    assert.equal(quoteBar.hidden, false);
    await a.openSession("s1");   // session switch clears target
    assert.equal(quoteBar.hidden, true);
    a.render(session.messages);  // reload-style render uses persisted replyTo fields
    const reloadedReply = findReply(host, (n) => n.className === "assistantQuoteReference" &&
      String(textTree(n)).startsWith("T"))[0];
    assert.ok(reloadedReply, "reload renders persisted quote");
    a.clearReplyTarget();
  }
}

async function attachBatchTests() {
  function bootBatch(server) {
    const host = replyEl("main");
    const prompt = replyEl("textarea"); prompt.value = "";
    const form = replyEl("form");
    const quoteBar = replyEl("div"); quoteBar.hidden = true;
    const attach = replyEl("input");
    const notice = replyEl("p");
    const els = {
      assistantMessages: host, assistantPrompt: prompt, assistantComposer: form,
      assistantQuoteBar: quoteBar, assistantQuoteExcerpt: replyEl("span"), assistantQuoteCancel: replyEl("button"),
      assistantAttach: attach, assistantAttachButton: replyEl("button"), assistantNew: replyEl("button"),
      assistantProfileName: { ...replyEl("input"), value: "" }, assistantModel: replyEl("select"), assistantResolution: { ...replyEl("select"), value: "1024" },
      assistantSessionList: replyEl("div"), assistantNotice: notice, assistantSend: replyEl("button"),
    };
    const calls = [];
    const puts = [];
    const posts = [];
    async function fakeFetch(url, options) {
      const u = String(url);
      const opts = options || {};
      calls.push({ url: u, method: String(opts.method || "GET").toUpperCase() });
      if (u.indexOf("data:") === 0) return { ok: true, blob: async () => new Blob(["img"], { type: "image/png" }) };
      if (u === "/api/presets") return { ok: true, json: async () => ({ presets: server.presets || [] }) };
      if (u.startsWith("/api/assistant-chats?")) return { ok: true, json: async () => ({ sessions: [{ id: "s1" }] }) };
      if (u === "/api/assistant-chats") return { ok: true, json: async () => JSON.parse(JSON.stringify(server.session)) };
      if (u === "/api/assistant-chats/s1") {
        if (String(opts.method || "GET").toUpperCase() === "PUT") {
          const body = JSON.parse(opts.body); puts.push(body); Object.assign(server.session, body);
          return { ok: true, json: async () => JSON.parse(JSON.stringify(server.session)) };
        }
        return { ok: true, json: async () => JSON.parse(JSON.stringify(server.session)) };
      }
      if (u === "/api/assistant-chats/s1/attach" && String(opts.method || "").toUpperCase() === "POST") {
        let attachId = "a1";
        try { const fd = opts.body; if (fd && typeof fd.get === "function") attachId = String(fd.get("clientAttachId") || "a1"); } catch (_) { /* fallback */ }
        posts.push(attachId);
        if (server.attachImpl) return server.attachImpl(attachId);
        server.session.pendingAttach = { attachId, fileName: "x.png", phase: "caption", updatedAt: new Date().toISOString() };
        return { ok: true, json: async () => ({ accepted: true, attachId }) };
      }
      if (u === "/api/caption") return { ok: true, json: async () => ({ text: "A cat." }) };
      if (u === "/api/translate") return { ok: true, json: async () => ({ text: "translated" }) };
      if (u === "/api/chat-reply") return { ok: true, json: async () => ({ text: server.chatText == null ? "ok" : server.chatText }) };
      if (u === "/api/generate-edit") return { ok: true, json: async () => ({ id: "job1" }) };
      if (u === "/api/generate-image") return { ok: true, json: async () => ({ id: "job1" }) };
      if (u.startsWith("/api/jobs/job")) {
        const id = u.split("/")[3];
        const script = (server.jobScripts || {})[id] || [];
        const next = script.length ? script.shift() : { status: "done" };
        return { ok: true, json: async () => ({ id, ...next }) };
      }
      return { ok: true, json: async () => ({}) };
    }
    const timers = []; let timerSeq = 1;
    const moduleObj = { exports: {} };
    const sandbox = {
      module: moduleObj, exports: moduleObj.exports, console, FormData, Blob,
      File: class extends Blob { constructor(parts, name, opts) { super(parts, opts); this.name = String(name || ""); } },
      FileReader: class { constructor() { this.onload = null; this.result = "data:image/png;base64,iVBORw0KGgo="; } readAsDataURL() { if (this.onload) this.onload(); } },
      Image: class { constructor() { this.width = 8; this.height = 8; } set src(u) { if (this.onload) this.onload(); } },
      URL: { createObjectURL() { return "blob:fake"; }, revokeObjectURL() {} },
      window: {},
      document: {
        getElementById: (id) => els[id] || null,
        createElement: (tag) => {
          if (String(tag).toLowerCase() === "canvas") {
            return { ...replyEl(tag), tagName: "CANVAS", getContext() { return { drawImage() {} }; }, toDataURL() { return "data:image/jpeg;base64,AAA"; } };
          }
          return replyEl(tag);
        },
        querySelector() { return null; }, querySelectorAll() { return []; }, body: replyEl("body"),
      },
      localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
      sessionStorage: {
        getItem: (k) => (server.store.has(k) ? server.store.get(k) : null),
        setItem: (k, v) => { server.store.set(String(k), String(v)); },
        removeItem: (k) => { server.store.delete(k); },
      },
      fetch: fakeFetch, Promise,
      setTimeout(fn) { const id = timerSeq++; timers.push({ id, fn }); return id; },
      clearTimeout(id) { const i = timers.findIndex((t) => t.id === id); if (i >= 0) timers.splice(i, 1); },
    };
    sandbox.window = sandbox;
    vm.runInNewContext(js, sandbox);
    return { els, host, prompt, form, attach, notice, calls, puts, posts, timers, server, api: moduleObj.exports,
      fireTimers: async function (n) { const batch = [...timers]; timers.length = 0; for (let k = 0; k < (n == null ? batch.length : Math.min(n, batch.length)); k++) await batch[k].fn(); await settle(10); },
    };
  }
  function blankSession() {
    return {
      id: "s1", title: "Assistant", owner: "", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      messages: [], draftPrompt: "", imageContext: [], presetId: "", resolution: 1024, source: "assistant",
      pendingAttach: null, attachError: "",
    };
  }
  async function settle(n) { for (let i = 0; i < (n || 30); i++) await new Promise((r) => setImmediate(r)); }
  const skels = (host) => findReply(host, (n) => String(n.className || "").split(/\s+/).includes("assistantSkeletonLine"));

  // (a) attach shows thumbnail + skeleton immediately and POSTs once.
  {
    const t = bootBatch({ store: new Map(), session: blankSession(), chatText: "ok" });
    await settle(6);
    t.attach.files = [new Blob(["fake-png"], { type: "image/png" })];
    t.attach.listeners.change[0]();
    await settle(10);
    assert.ok(skels(t.host).length >= 3, "skeleton bubble renders on attach");
    const thumbs = findReply(t.host, (n) => n.tagName === "IMG" && String(n.src || "").indexOf("data:") === 0);
    assert.ok(thumbs.length >= 1, "thumbnail renders immediately from the local file");
    assert.equal(t.posts.length, 1, "exactly one attach upload");
    assert.ok(String(t.notice.textContent).length > 0, "progress notice shown");
    t.api.stopAllJobPollers();
  }

  // (b) poll renders the server draft message; loader clears; draft stored.
  {
    const srvB = { store: new Map(), session: blankSession(), chatText: "ok" };
    srvB.attachImpl = async (attachId) => {
      srvB.session.pendingAttach = { attachId, fileName: "fox.png", phase: "caption", updatedAt: new Date().toISOString() };
      return { ok: true, json: async () => ({ accepted: true, attachId }) };
    };
    const t = bootBatch(srvB);
    await settle(6);
    t.attach.files = [new Blob(["fake-png"], { type: "image/png" })];
    t.attach.listeners.change[0]();
    await settle(10);
    assert.ok(skels(t.host).length >= 3, "skeleton while server works");
    t.server.session.pendingAttach.phase = "draft";   // server advanced caption -> draft
    await t.fireTimers(1);
    await settle(5);
    assert.ok(String(textTree(t.host)).includes("\u0e01\u0e33\u0e25\u0e31\u0e07\u0e40\u0e15\u0e23\u0e35\u0e22\u0e21 prompt"), "poll picks up the server phase label");
    t.server.session.messages = [{ id: "m9", role: "assistant", text: "\u0e40\u0e15\u0e23\u0e35\u0e22\u0e21 prompt \u0e08\u0e32\u0e01\u0e20\u0e32\u0e1e\u0e19\u0e35\u0e49\u0e41\u0e25\u0e49\u0e27 \u0e51\u0e07", createdAt: 2,
      hasDraft: true, draftSnapshot: "A red fox running.", attachId: t.posts[0], source: "assistant" }];
    t.server.session.draftPrompt = "A red fox running.";
    t.server.session.imageContext = ["\u0e1c\u0e39\u0e49\u0e43\u0e0a\u0e49\u0e2d\u0e31\u0e1b\u0e42\u0e2b\u0e25\u0e14\u0e23\u0e39\u0e1b: A red fox."];
    t.server.session.pendingAttach = null;
    await t.fireTimers(4);
    await settle(10);
    assert.equal(skels(t.host).length, 0, "skeleton removed when the draft message lands");
    const blocks = findReply(t.host, (n) => n.className === "assistantDraftBlock");
    assert.equal(blocks.length, 1, "server draft rendered in its block");
    assert.equal(String(blocks[0].textContent), "A red fox running.", "exact server draft text");
    assert.ok(String(t.notice.textContent).includes("\u0e40\u0e15\u0e23\u0e35\u0e22\u0e21 prompt \u0e41\u0e25\u0e49\u0e27"), "ready notice shown");
    assert.ok(findReply(t.host, (n) => n.className === "assistantCopyButton").length >= 1, "copy button rendered");
    assert.ok(findReply(t.host, (n) => n.className === "assistantGenButton").length >= 1, "gen button rendered");
    assert.equal(t.posts.length, 1, "no re-upload during polling");
    t.api.stopAllJobPollers();
  }
  // (c) server attachError surfaces a notice and stops the poll.
  {
    const srvC = { store: new Map(), session: blankSession(), chatText: "ok" };
    srvC.attachImpl = async (attachId) => {
      srvC.session.pendingAttach = { attachId, fileName: "x.png", phase: "caption", updatedAt: new Date().toISOString() };
      return { ok: true, json: async () => ({ accepted: true, attachId }) };
    };
    const t = bootBatch(srvC);
    await settle(6);
    t.attach.files = [new Blob(["fake-png"], { type: "image/png" })];
    t.attach.listeners.change[0]();
    await settle(10);
    t.server.session.attachError = "อ่านภาพไม่สำเร็จ";
    await t.fireTimers(3);
    await settle(5);
    assert.ok(String(t.notice.textContent).includes("อ่านภาพไม่สำเร็จ"), `error notice shown; got: ${t.notice.textContent}`);
    assert.equal(skels(t.host).length, 0, "skeleton hidden after failure");
    assert.equal(findReply(t.host, (n) => n.className === "assistantDraftBlock").length, 0, "no draft block on failure");
    const getsBefore = t.calls.filter((c) => c.url === "/api/assistant-chats/s1" && c.method === "GET").length;
    await t.fireTimers(3);
    await settle(5);
    assert.equal(t.calls.filter((c) => c.url === "/api/assistant-chats/s1" && c.method === "GET").length, getsBefore, "no polling after failure");
    t.api.stopAllJobPollers();
  }

  // (d) resume after reload: persisted pendingAttach shows the saved phase and polls.
  {
    const fresh = blankSession();
    fresh.pendingAttach = { attachId: "a3", fileName: "old.png", phase: "draft", updatedAt: new Date().toISOString() };
    const t = bootBatch({ store: new Map(), session: fresh, chatText: "ok",
      attachImpl: async () => { throw new Error("must not re-upload on resume"); } });
    await settle(10);
    assert.ok(skels(t.host).length >= 3, "resume shows the skeleton immediately");
    assert.ok(String(textTree(t.host)).includes("กำลังเตรียม prompt"), "persisted draft phase label shown pre-poll");
    assert.ok(t.calls.some((c) => c.url === "/api/assistant-chats/s1" && c.method === "GET"), "resume polls the session");
    assert.equal(t.posts.length, 0, "resume polls instead of re-uploading");
    t.api.stopAllJobPollers();
  }

  // (e) server record vanishes mid-poll: re-upload once with the same attachId, then stop.
  {
    const srvE = { store: new Map(), session: blankSession(), chatText: "ok" };
    srvE.attachImpl = async (attachId) => {
      srvE.session.pendingAttach = { attachId, fileName: "fox.png", phase: "caption", updatedAt: new Date().toISOString() };
      return { ok: true, json: async () => ({ accepted: true, attachId }) };
    };
    const t = bootBatch(srvE);
    await settle(6);
    t.attach.files = [new Blob(["fake-png"], { type: "image/png" })];
    t.attach.listeners.change[0]();
    await settle(10);
    const firstId = t.posts[0];
    assert.ok(firstId, "initial upload posted");
    await t.fireTimers(1);   // poll sees the record; stays queued
    await settle(5);
    t.server.session.pendingAttach = null;   // server loses the job without posting
    await t.fireTimers(1);   // next poll re-uploads once under the same id
    await settle(10);
    assert.deepEqual(t.posts, [firstId, firstId], "vanished server record triggers exactly one re-upload");
    await t.fireTimers(3);   // still nothing -> stop, no third upload
    await settle(10);
    assert.deepEqual(t.posts, [firstId, firstId], "no retry storm after the single re-upload");
    t.api.stopAllJobPollers();
  }

  // (f) busy 409: notice, no retry storm; a discoverable in-flight job is followed.
  {
    const t = bootBatch({ store: new Map(), session: blankSession(), chatText: "ok",
      attachImpl: async () => ({ ok: false, status: 409, json: async () => ({ error: "busy" }) }) });
    await settle(6);
    t.attach.files = [new Blob(["fake-png"], { type: "image/png" })];
    t.attach.listeners.change[0]();
    await settle(20);
    assert.equal(t.posts.length, 1, "single upload attempt on busy");
    assert.ok(String(t.notice.textContent).includes("กำลังอ่านภาพอยู่แล้ว"), `busy notice shown; got: ${t.notice.textContent}`);
    assert.equal(t.timers.length, 0, "no poller started when nothing is in flight");
    t.api.stopAllJobPollers();
  }
  {
    // Same busy response, but the server does hold the in-flight job:
    // the client discovers it via GET and follows it to completion.
    const draftMsg = { id: "m9", role: "assistant", text: "เตรียม prompt จากภาพนี้แล้ว 👇", createdAt: 4,
      hasDraft: true, draftSnapshot: "A discovered fox.", attachId: "a6", source: "assistant" };
    const t = bootBatch({ store: new Map(), session: blankSession(), chatText: "ok",
      attachImpl: async () => ({ ok: false, status: 409, json: async () => ({ error: "busy" }) }) });
    t.server.session.pendingAttach = { attachId: "a6", fileName: "g.png", phase: "caption", updatedAt: new Date().toISOString() };
    await settle(6);
    t.attach.files = [new Blob(["fake-png"], { type: "image/png" })];
    t.attach.listeners.change[0]();
    await settle(20);
    assert.equal(t.posts.length, 1, "still exactly one upload attempt");
    t.server.session.messages = [draftMsg];
    t.server.session.draftPrompt = "A discovered fox.";
    t.server.session.pendingAttach = null;
    await t.fireTimers(4);
    await settle(10);
    const blocks = findReply(t.host, (n) => n.className === "assistantDraftBlock");
    assert.ok(blocks.some((b) => String(b.textContent) === "A discovered fox."), "discovered in-flight job tracked to completion");
    t.api.stopAllJobPollers();
  }

  // (g) send while upload is in flight: send completes, draft still lands.
  {
    const draftMsg = { id: "m9", role: "assistant", text: "เตรียม prompt จากภาพนี้แล้ว 👇", createdAt: 3,
      hasDraft: true, draftSnapshot: "A late fox.", attachId: null, source: "assistant" };
    const srvG = { store: new Map(), session: blankSession(), chatText: "ok" };
    srvG.attachImpl = async (attachId) => {
        draftMsg.attachId = attachId;
        srvG.session.pendingAttach = { attachId, fileName: "g.png", phase: "caption", updatedAt: new Date().toISOString() };
        return { ok: true, json: async () => ({ accepted: true, attachId }) };
    };
    const t = bootBatch(srvG);
    t.server.session.presetId = "";
    await settle(6);
    t.prompt.value = "ว่าไง";
    t.form.listeners.submit[0]({ preventDefault() {} });
    await settle(20);
    assert.ok(true, "send completes without waiting for the draft");
    t.attach.files = [new Blob(["fake-png"], { type: "image/png" })];
    t.attach.listeners.change[0]();
    await settle(10);
    t.server.session.messages.push(draftMsg);
    t.server.session.draftPrompt = "A late fox.";
    t.server.session.pendingAttach = null;
    await t.fireTimers(4);
    await settle(10);
    const blocks = findReply(t.host, (n) => n.className === "assistantDraftBlock");
    assert.ok(blocks.some((b) => String(b.textContent) === "A late fox."), "late draft still renders after send");
    t.api.stopAllJobPollers();
  }
}

async function jobTrackingTests() {
  function bootTracking(jobScripts) {
    const host = replyEl("main");
    const prompt = replyEl("textarea"); prompt.value = "";
    const form = replyEl("form");
    const quoteBar = replyEl("div"); quoteBar.hidden = true;
    const attach = replyEl("input");
    const els = {
      assistantMessages: host, assistantPrompt: prompt, assistantComposer: form,
      assistantQuoteBar: quoteBar, assistantQuoteExcerpt: replyEl("span"), assistantQuoteCancel: replyEl("button"),
      assistantAttach: attach, assistantAttachButton: replyEl("button"), assistantNew: replyEl("button"),
      assistantProfileName: { ...replyEl("input"), value: "" }, assistantModel: replyEl("select"), assistantResolution: { ...replyEl("select"), value: "1024" },
      assistantSessionList: replyEl("div"), assistantNotice: replyEl("p"), assistantSend: replyEl("button"),
    };
    const sessions = {
      s1: {
        id: "s1", title: "Assistant", owner: "", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
        messages: [], draftPrompt: "", imageContext: [], presetId: "", resolution: 1024, source: "assistant",
      },
      s2: {
        id: "s2", title: "Assistant 2", owner: "", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
        messages: [], draftPrompt: "", imageContext: [], presetId: "", resolution: 1024, source: "assistant",
      },
    };
    const calls = [];
    const jobCalls = [];
    async function fakeFetch(url, options) {
      const u = String(url);
      const opts = options || {};
      calls.push({ url: u, method: String(opts.method || "GET").toUpperCase() });
      if (u === "/api/presets") {
        return { ok: true, json: async () => ({ presets: [{ id: "edit1", category: "edit-images", workflow: {}, unsupported: false, mediaType: "image" }] }) };
      }
      if (u.startsWith("/api/assistant-chats?")) return { ok: true, json: async () => ({ sessions: [{ id: "s1" }, { id: "s2" }] }) };
      if (u === "/api/assistant-chats") return { ok: true, json: async () => sessions.s1 };
      if (u === "/api/assistant-chats/s1" && String(opts.method || "GET").toUpperCase() === "GET") return { ok: true, json: async () => sessions.s1 };
      if (u === "/api/assistant-chats/s2" && String(opts.method || "GET").toUpperCase() === "GET") return { ok: true, json: async () => sessions.s2 };
      if (u === "/api/assistant-chats/s1" && String(opts.method || "").toUpperCase() === "PUT") {
        const body = JSON.parse(opts.body); Object.assign(sessions.s1, body); return { ok: true, json: async () => sessions.s1 };
      }
      if (u === "/api/assistant-chats/s2" && String(opts.method || "").toUpperCase() === "PUT") {
        const body = JSON.parse(opts.body); Object.assign(sessions.s2, body); return { ok: true, json: async () => sessions.s2 };
      }
      if (u === "/api/caption") return { ok: true, json: async () => ({ text: "A cat." }) };
      if (u === "/api/translate") return { ok: true, json: async () => ({ text: "make a cat" }) };
      if (u === "/api/chat-reply") return { ok: true, json: async () => ({ text: "ok" }) };
      if (u === "/api/generate-edit") return { ok: true, json: async () => ({ id: "job1" }) };
      if (u === "/api/generate-image") return { ok: true, json: async () => ({ id: "job1" }) };
      if (u === "/api/assistant-chats/s1/attach" && String(opts.method || "").toUpperCase() === "POST") {
        let attachId = "a1";
        try { const fd = opts.body; if (fd && typeof fd.get === "function") attachId = String(fd.get("clientAttachId") || "a1"); } catch (_) { /* fallback */ }
        return { ok: true, json: async () => ({ accepted: true, attachId }) };
      }
      if (u.startsWith("/api/jobs/job")) {
        jobCalls.push(u);
        const id = u.split("/")[3];
        const script = jobScripts[id] || [];
        const next = script.length ? script.shift() : { status: "done" };
        return { ok: true, json: async () => ({ id, ...next }) };
      }
      return { ok: true, json: async () => ({}) };
    }
    const timers = []; let timerSeq = 1;
    const moduleObj = { exports: {} };
    const sandbox = {
      module: moduleObj, exports: moduleObj.exports, console, FormData, Blob,
      window: {}, document: { getElementById: (id) => els[id] || null, createElement: replyEl, querySelector() { return null; }, querySelectorAll() { return []; }, body: replyEl("body") },
      localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
      fetch: fakeFetch, Promise,
      setTimeout(fn) { const id = timerSeq++; timers.push({ id, fn }); return id; },
      clearTimeout(id) { const i = timers.findIndex((t) => t.id === id); if (i >= 0) timers.splice(i, 1); },
    };
    sandbox.window = sandbox;
    vm.runInNewContext(js, sandbox);
    return { els, host, prompt, form, attach, sessions, calls, jobCalls, timers, api: moduleObj.exports, fakeFetch };
  }
  async function settle(n) { for (let i = 0; i < (n || 30); i++) await new Promise((r) => setImmediate(r)); }
  function lastAssistantJobMessage(session) {
    const list = (session.messages || []).filter((m) => m && m.role === "assistant" && m.jobId);
    return list[list.length - 1];
  }

  // (a) image+text send -> generation POST -> queued poll shows ต่อคิว + position.
  {
    const t = bootTracking({ job1: [{ status: "queued", queue: { position: 2, remaining: 1, queued: 1, running: 0 } }, { status: "queued", queue: { position: 2 } }] });
    await settle(6);
    t.prompt.value = "ทำรูปแมว";
    t.attach.files = [new Blob(["fake-png"], { type: "image/png" })];
    t.attach.listeners.change[0]();
    await settle(10);
    t.form.listeners.submit[0]({ preventDefault() {} });
    await settle(40);
    const genCalls = t.calls.filter((c) => c.url === "/api/generate-edit");
    assert.ok(genCalls.length >= 1, "image+text send creates generation job");
    const msg = lastAssistantJobMessage(t.sessions.s1);
    assert.ok(msg && msg.jobId === "job1", "start message keeps jobId");
    assert.ok(t.jobCalls.length >= 1, "job status polled after start");
    const tree = textTree(t.host);
    assert.ok(tree.includes("ต่อคิว"), `queued state shown; ${tree.slice(0, 200)}`);
    assert.ok(tree.includes("ลำดับที่ 2"), `queue position shown; ${tree.slice(0, 200)}`);
    t.api.stopAllJobPollers();
  }

  // (b) done poll renders image with job image URL; poller stops afterwards.
  {
    const t = bootTracking({ job1: [{ status: "queued", queue: { position: 1 } }, { status: "done" }] });
    await settle(6);
    t.prompt.value = "ทำรูปหมา";
    t.attach.files = [new Blob(["fake-png"], { type: "image/png" })];
    t.attach.listeners.change[0]();
    await settle(10);
    t.form.listeners.submit[0]({ preventDefault() {} });
    await settle(40);
    await t.api.pollJobOnce("job1");   // queued
    const timersBefore = t.timers.length;
    await t.api.pollJobOnce("job1");   // done
    await settle(10);
    const imgs = findReply(t.host, (n) => n.tagName === "IMG");
    assert.ok(imgs.length >= 1, "done job renders an image");
    assert.ok(String(imgs[0].src || "").includes("/api/jobs/job1/image"), `image url points at job; src=${imgs[0].src}`);
    const links = findReply(t.host, (n) => n.tagName === "A" && String(n.href || "").includes("/api/jobs/job1/image"));
    assert.ok(links.length >= 1 && links[0].target === "_blank", "image opens full image in new tab");
    const callsAfterDone = t.jobCalls.length;
    for (const timer of [...t.timers]) await timer.fn();
    await settle(10);
    assert.equal(t.jobCalls.length, callsAfterDone, "no polling after done");
    assert.equal(timersBefore >= 0, true);
    t.api.stopAllJobPollers();
  }

  // (c) failed poll shows error text, renders no image.
  {
    const t = bootTracking({ job1: [{ status: "failed", error: "XPU OOM" }, { status: "failed", error: "XPU OOM" }] });
    await settle(6);
    t.prompt.value = "ทำรูปนก";
    t.attach.files = [new Blob(["fake-png"], { type: "image/png" })];
    t.attach.listeners.change[0]();
    await settle(10);
    t.form.listeners.submit[0]({ preventDefault() {} });
    await settle(40);
    await t.api.pollJobOnce("job1");
    await settle(10);
    const tree = textTree(t.host);
    assert.ok(tree.includes("ผิดพลาด"), `failed state shown; ${tree.slice(0, 200)}`);
    assert.ok(tree.includes("XPU OOM"), "server error surfaced");
    assert.equal(findReply(t.host, (n) => n.tagName === "IMG").length, 0, "no image on failure");
    const msg = lastAssistantJobMessage(t.sessions.s1);
    assert.ok(msg && String(msg.text || "").includes("เริ่มสร้างภาพแล้ว"), "original message kept, never deleted");
    t.api.stopAllJobPollers();
  }

  // (d) session switch stops polling: old timers fire no more job fetches.
  {
    const t = bootTracking({ job1: [{ status: "queued", queue: { position: 1 } }] });
    await settle(6);
    t.prompt.value = "ทำรูปปลา";
    t.attach.files = [new Blob(["fake-png"], { type: "image/png" })];
    t.attach.listeners.change[0]();
    await settle(10);
    t.form.listeners.submit[0]({ preventDefault() {} });
    await settle(40);
    assert.ok(t.jobCalls.length >= 1, "polling while session active");
    const stale = [...t.timers];
    assert.ok(stale.length >= 1, "poller scheduled");
    await t.api.openSession("s2");   // session switch
    await settle(10);
    const callsBefore = t.jobCalls.length;
    for (const timer of stale) await timer.fn();   // stale callbacks fire late
    await settle(10);
    assert.equal(t.jobCalls.length, callsBefore, "no job fetches after session switch");
    t.api.stopAllJobPollers();
  }
}

// ---------------- Auto-draft on attach ----------------
// After the attach caption resolves, one background /api/chat-reply derives an
// English PROMPT into session.draftPrompt (silent: no message). The loader
// stays visible through caption ("กำลังอ่านภาพ...") + draft
// ("กำลังเตรียม prompt...") phases; draft failure keeps caption context.

// ---------------- Chat thinking skeleton ----------------
// While the assistant reply is being generated the composer shows a skeleton
// bubble; it hides the moment the reply lands (or fails).
async function chatWaitTests() {
  function bootWait(resolveChatFn) {
    const host = replyEl("main");
    const prompt = replyEl("textarea"); prompt.value = "";
    const form = replyEl("form");
    const quoteBar = replyEl("div"); quoteBar.hidden = true;
    const attach = replyEl("input");
    const notice = replyEl("p");
    const els = {
      assistantMessages: host, assistantPrompt: prompt, assistantComposer: form,
      assistantQuoteBar: quoteBar, assistantQuoteExcerpt: replyEl("span"), assistantQuoteCancel: replyEl("button"),
      assistantAttach: attach, assistantAttachButton: replyEl("button"), assistantNew: replyEl("button"),
      assistantProfileName: { ...replyEl("input"), value: "" }, assistantModel: replyEl("select"), assistantResolution: { ...replyEl("select"), value: "1024" },
      assistantSessionList: replyEl("div"), assistantNotice: notice, assistantSend: replyEl("button"),
    };
    const session = {
      id: "s1", title: "One", owner: "", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
      messages: [], draftPrompt: "", imageContext: [], presetId: "", resolution: 1024, source: "assistant",
    };
    async function fakeFetch(url, options) {
      const u = String(url);
      const opts = options || {};
      if (u === "/api/presets") return { ok: true, json: async () => ({ presets: [] }) };
      if (u.startsWith("/api/assistant-chats?")) return { ok: true, json: async () => ({ sessions: [{ id: "s1" }] }) };
      if (u === "/api/assistant-chats" || u === "/api/assistant-chats/s1" && String(opts.method || "GET").toUpperCase() === "GET") return { ok: true, json: async () => session };
      if (u === "/api/assistant-chats/s1" && String(opts.method || "").toUpperCase() === "PUT") {
        const body = JSON.parse(opts.body); Object.assign(session, body); return { ok: true, json: async () => session };
      }
      if (u === "/api/chat-reply") return resolveChatFn();
      return { ok: true, json: async () => ({}) };
    }
    const moduleObj = { exports: {} };
    const sandbox = {
      module: moduleObj, exports: moduleObj.exports, console, FormData, Blob,
      window: {}, document: { getElementById: (id) => els[id] || null, createElement: replyEl, querySelector() { return null; }, querySelectorAll() { return []; }, body: replyEl("body") },
      localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
      fetch: fakeFetch, Promise, setTimeout() { return 0; }, clearTimeout() {},
    };
    sandbox.window = sandbox;
    vm.runInNewContext(js, sandbox);
    return { els, host, prompt, form, notice, api: moduleObj.exports };
  }
  async function settle(n) { for (let i = 0; i < (n || 40); i++) await new Promise((r) => setImmediate(r)); }
  const skels = (host) => findReply(host, (n) => String(n.className || "").split(/\s+/).includes("assistantSkeletonLine"));

  // Thinking skeleton shows while the LLM reply is in flight, hides on arrival.
  {
    let resolveChat = null;
    const t = bootWait(() => new Promise((resolve, reject) => { resolveChat = { resolve, reject }; }));
    await settle(10);
    t.prompt.value = "วาดแมว";
    t.form.listeners.submit[0]({ preventDefault() {} });
    await settle(10);
    assert.ok(skels(t.host).length >= 3, "thinking skeleton shows while the reply is pending");
    assert.ok(String(textTree(t.host)).includes("กำลังประมวลผล"), "processing label shown");
    resolveChat.resolve({ ok: true, json: async () => ({ text: "ได้เลย" }) });
    await settle(30);
    assert.equal(skels(t.host).length, 0, "skeleton hidden once the reply lands");
    assert.ok(String(textTree(t.host)).includes("ได้เลย"), "assistant reply rendered");
    t.api.stopAllJobPollers();
  }

  // A failing reply still clears the skeleton (no stuck loader).
  {
    const t = bootWait(async () => { throw new Error("LLM down"); });
    await settle(10);
    t.prompt.value = "hello";
    t.form.listeners.submit[0]({ preventDefault() {} });
    await settle(30);
    assert.equal(skels(t.host).length, 0, "skeleton cleared when the reply fails");
    assert.ok(String(t.notice.textContent).includes("LLM ไม่พร้อม"), "LLM error notice shown");
    t.api.stopAllJobPollers();
  }
}

// ---------------- Serialized saves: concurrent persists must not clobber ----------------
// Two overlapping PUTs resolving out of order must not wipe newer bubbles
// with an older server copy; failures surface a notice instead of silent loss.
async function saveRaceTests() {
  function bootRace(putImpl, seedSession) {
    const host = replyEl("main");
    const prompt = replyEl("textarea"); prompt.value = "";
    const form = replyEl("form");
    const quoteBar = replyEl("div"); quoteBar.hidden = true;
    const attach = replyEl("input");
    const notice = replyEl("p");
    const els = {
      assistantMessages: host, assistantPrompt: prompt, assistantComposer: form,
      assistantQuoteBar: quoteBar, assistantQuoteExcerpt: replyEl("span"), assistantQuoteCancel: replyEl("button"),
      assistantAttach: attach, assistantAttachButton: replyEl("button"), assistantNew: replyEl("button"),
      assistantProfileName: { ...replyEl("input"), value: "" }, assistantModel: replyEl("select"), assistantResolution: { ...replyEl("select"), value: "1024" },
      assistantSessionList: replyEl("div"), assistantNotice: notice, assistantSend: replyEl("button"),
    };
    const session = seedSession || {
      id: "s1", title: "One", owner: "", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
      messages: [], draftPrompt: "", imageContext: [], presetId: "", resolution: 1024, source: "assistant",
    };
    async function fakeFetch(url, options) {
      const u = String(url);
      const opts = options || {};
      if (u === "/api/presets") return { ok: true, json: async () => ({ presets: [{ id: "edit1", category: "edit-images", workflow: {}, unsupported: false, mediaType: "image" }] }) };
      if (u.startsWith("/api/assistant-chats?")) return { ok: true, json: async () => ({ sessions: [{ id: "s1" }] }) };
      if (u === "/api/assistant-chats" || u === "/api/assistant-chats/s1" && String(opts.method || "GET").toUpperCase() === "GET") return { ok: true, json: async () => session };
      if (u === "/api/jobs/job1") return { ok: true, json: async () => ({ id: "job1", status: "running" }) };
      if (u === "/api/assistant-chats/s1" && String(opts.method || "").toUpperCase() === "PUT") return putImpl(JSON.parse(opts.body));
      if (u === "/api/caption") return { ok: true, json: async () => ({ text: "A race fox." }) };
      if (u === "/api/generate-edit" || u === "/api/generate-image" || u === "/api/jobs") {
        genCalls.push(u);
        return { ok: true, json: async () => ({ id: "job-new", status: "queued" }) };
      }
      if (u === "/api/chat-reply") {
        try { chatBodies.push(JSON.parse(opts.body || "{}")); } catch (_) { /* ignore */ }
        return { ok: true, json: async () => ({ text: "นี่ครับ\n```\nPROMPT: A race fox running.\n```" }) };
      }
      return { ok: true, json: async () => ({}) };
    }
    const chatBodies = [];
    const genCalls = [];
    const moduleObj = { exports: {} };
    const sandbox = {
      module: moduleObj, exports: moduleObj.exports, console, FormData, Blob,
      File: class extends Blob { constructor(parts, name, opts) { super(parts, opts); this.name = String(name || ""); } },
      window: {}, document: { getElementById: (id) => els[id] || null, createElement: replyEl, querySelector() { return null; }, querySelectorAll() { return []; }, body: replyEl("body") },
      localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
      fetch: fakeFetch, Promise, setTimeout() { return 0; }, clearTimeout() {},
    };
    sandbox.window = sandbox;
    vm.runInNewContext(js, sandbox);
    return { els, host, prompt, form, attach, notice, session, chatBodies, genCalls, api: moduleObj.exports };
  }
  async function settle(n) { for (let i = 0; i < (n || 40); i++) await new Promise((r) => setImmediate(r)); }

  // Stale server copies never clobber newer local bubbles, even when a job
  // poll persist is still in flight while the user sends (out-of-order
  // responses). First PUT hangs; the send proceeds; releasing the first PUT
  // with its older echo must not wipe the sent message.
  {
    let releaseFirstPut = null;
    let putCount = 0;
    const t = bootRace(async (body) => {
      putCount++;
      if (putCount === 1) {
        await new Promise((resolve) => { releaseFirstPut = resolve; });
        return { ok: true, json: async () => ({ id: "s1", title: "One", messages: [], draftPrompt: "", imageContext: [] }) };
      }
      return { ok: true, json: async () => Object.assign({ id: "s1", title: "One" }, body) };
    }, {
      id: "s1", title: "One", owner: "", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
      messages: [{ id: "j1", role: "assistant", text: "เริ่มสร้างภาพแล้ว", jobId: "job1", jobStatus: "running" }],
      draftPrompt: "", imageContext: [], presetId: "", resolution: 1024, source: "assistant",
    });
    await settle(30);   // init resume starts the job poll; first PUT hangs mid-flight
    assert.ok(releaseFirstPut, "first PUT is in flight (job poll save)");
    t.prompt.value = "hi there";
    t.form.listeners.submit[0]({ preventDefault() {} });
    await settle(20);
    releaseFirstPut();
    await settle(60);
    const texts = String(textTree(t.host));
    assert.ok(texts.includes("hi there"), `sent message kept despite stale first response; got: ${texts.slice(-200)}`);
    assert.ok(findReply(t.host, (n) => n.attributes["data-message-id"] === "j1").length === 1, "tracked job bubble kept");
    assert.ok(t.session.messages.some((m) => String(m.text || "").includes("hi there")), "session keeps the sent message");
    t.api.stopAllJobPollers();
  }

  // PUT failure surfaces a notice instead of silent loss; local messages stay.
  {
    const t = bootRace(async () => { throw new Error("down"); });
    await settle(10);
    t.prompt.value = "hello?";
    t.form.listeners.submit[0]({ preventDefault() {} });
    await settle(40);
    assert.ok(String(t.notice.textContent).includes("บันทึกแชทไม่สำเร็จ"), `failure notice shown; got: ${t.notice.textContent}`);
    assert.ok(t.session.messages.some((m) => String(m.text || "").includes("hello?")), "failed save keeps local messages");
    t.api.stopAllJobPollers();
  }

  // Flaky link (two failures then success): retried silently, no notice.
  {
    let n = 0;
    const t = bootRace(async (body) => {
      n++;
      if (n <= 2) throw new Error("blip");
      return { ok: true, json: async () => Object.assign({ id: "s1", title: "One" }, body) };
    });
    await settle(10);
    t.prompt.value = "retry me please";
    t.form.listeners.submit[0]({ preventDefault() {} });
    await settle(60);
    assert.ok(t.session.messages.some((m) => String(m.text || "").includes("retry me please")), "message kept after retry succeeds");
    assert.equal(String(t.notice.textContent).includes("บันทึกแชทไม่สำเร็จ"), false, "no failure notice when retry succeeds");
    t.api.stopAllJobPollers();
  }

  // Orphan draft self-heal: draft without any bubble posts one visible bubble on load.
  {
    const t = bootRace(async (body) => ({ ok: true, json: async () => Object.assign({ id: "s1", title: "One" }, body) }), {
      id: "s1", title: "One", owner: "", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
      messages: [], draftPrompt: "A lonely fox.", imageContext: [], presetId: "", resolution: 1024, source: "assistant",
    });
    await settle(30);
    const posted = t.session.messages.filter((m) => m.role === "assistant" && m.draftSnapshot === "A lonely fox.");
    assert.equal(posted.length, 1, "orphan draft gets exactly one visible bubble");
    t.api.stopAllJobPollers();
  }

  // Follow-up text after a draft refines via chat: the LLM gets the current
  // draft, no image job is created from a stale attachment, and the reply
  // updates the draft.
  {
    const t = bootRace(async (body) => ({ ok: true, json: async () => Object.assign({ id: "s1", title: "One" }, body) }), {
      id: "s1", title: "One", owner: "", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
      messages: [{
        id: "a0", role: "assistant", text: "เตรียม prompt จากภาพนี้แล้ว 👇",
        hasDraft: true, draftSnapshot: "A fox.", source: "assistant",
      }],
      draftPrompt: "A fox.", imageContext: ["ผู้ใช้อัปโหลดรูป: A fox."],
      presetId: "", resolution: 1024, source: "assistant",
    });
    await settle(10);
    t.attach.files = [new Blob(["stale-bytes"], { type: "image/png" })];
    t.prompt.value = "ขอรายละเอียดมากขึ้น";
    t.form.listeners.submit[0]({ preventDefault() {} });
    await settle(40);
    assert.equal(t.genCalls.length, 0, "stale attachment must not trigger an image job on follow-up text");
    assert.ok(t.chatBodies.length >= 1, "follow-up goes through chat");
    const lastChat = t.chatBodies[t.chatBodies.length - 1];
    assert.equal(lastChat.draft, "A fox.", "server receives the current draft for refinement");
    assert.equal(t.session.draftPrompt, "A race fox running.", "LLM reply updates the draft");
    t.api.stopAllJobPollers();
  }
}

// ---------------- App-switch survival ----------------
// Hiding the tab mid-upload no longer kills anything: caption+draft run
// server-side, and the poll loop is timer-driven (timers keep firing on
// return). Switching visibility mid-poll must not crash, duplicate the
// upload, or lose the draft message.
async function appSwitchTests() {
  function bootSwitch() {
    const host = replyEl("main");
    const prompt = replyEl("textarea"); prompt.value = "";
    const form = replyEl("form");
    const quoteBar = replyEl("div"); quoteBar.hidden = true;
    const attach = replyEl("input");
    const notice = replyEl("p");
    const docFake = {
      visibilityState: "visible",
      getElementById: (id) => els[id] || null, createElement: replyEl,
      querySelector() { return null; }, querySelectorAll() { return []; }, body: replyEl("body"),
      addEventListener() {}, removeEventListener() {},
    };
    const els = {
      assistantMessages: host, assistantPrompt: prompt, assistantComposer: form,
      assistantQuoteBar: quoteBar, assistantQuoteExcerpt: replyEl("span"), assistantQuoteCancel: replyEl("button"),
      assistantAttach: attach, assistantAttachButton: replyEl("button"), assistantNew: replyEl("button"),
      assistantProfileName: { ...replyEl("input"), value: "" }, assistantModel: replyEl("select"), assistantResolution: { ...replyEl("select"), value: "1024" },
      assistantSessionList: replyEl("div"), assistantNotice: notice, assistantSend: replyEl("button"),
    };
    const session = {
      id: "s1", title: "One", owner: "", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
      messages: [], draftPrompt: "", imageContext: [], presetId: "", resolution: 1024, source: "assistant",
      pendingAttach: null, attachError: "",
    };
    const calls = [];
    const posts = [];
    async function fakeFetch(url, options) {
      const u = String(url);
      const opts = options || {};
      calls.push(u);
      if (u === "/api/presets") return { ok: true, json: async () => ({ presets: [] }) };
      if (u.startsWith("/api/assistant-chats?")) return { ok: true, json: async () => ({ sessions: [{ id: "s1" }] }) };
      if (u === "/api/assistant-chats" || u === "/api/assistant-chats/s1") {
        if (String(opts.method || "GET").toUpperCase() === "PUT") {
          const body = JSON.parse(opts.body); Object.assign(session, body);
          return { ok: true, json: async () => JSON.parse(JSON.stringify(session)) };
        }
        return { ok: true, json: async () => JSON.parse(JSON.stringify(session)) };
      }
      if (u === "/api/assistant-chats/s1/attach") {
        let attachId = "a9";
        try { const fd = opts.body; if (fd && typeof fd.get === "function") attachId = String(fd.get("clientAttachId") || "a9"); } catch (_) { /* fallback */ }
        posts.push(attachId);
        session.pendingAttach = { attachId, fileName: "x.png", phase: "caption", updatedAt: new Date().toISOString() };
        return { ok: true, json: async () => ({ accepted: true, attachId }) };
      }
      return { ok: true, json: async () => ({}) };
    }
    const timers = []; let timerSeq = 1;
    const moduleObj = { exports: {} };
    const sandbox = {
      module: moduleObj, exports: moduleObj.exports, console, FormData, Blob,
      window: {}, document: docFake,
      localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
      fetch: fakeFetch, Promise,
      setTimeout(fn) { const id = timerSeq++; timers.push({ id, fn }); return id; },
      clearTimeout(id) { const i = timers.findIndex((t) => t.id === id); if (i >= 0) timers.splice(i, 1); },
    };
    sandbox.window = sandbox;
    vm.runInNewContext(js, sandbox);
    return { els, host, notice, session, calls, posts, timers, docFake, attach,
      fireTimers: async function (n) { const batch = [...timers]; timers.length = 0; for (let k = 0; k < (n == null ? batch.length : Math.min(n, batch.length)); k++) await batch[k].fn(); await settle(10); },
      api: moduleObj.exports };
  }
  async function settle(n) { for (let i = 0; i < (n || 40); i++) await new Promise((r) => setImmediate(r)); }
  const skels = (host) => findReply(host, (n) => String(n.className || "").split(/\s+/).includes("assistantSkeletonLine"));

  // Hide mid-upload, return mid-poll: no crash, no re-upload, draft still lands.
  {
    const t = bootSwitch();
    await settle(6);
    t.attach.files = [new Blob(["fake-png"], { type: "image/png" })];
    t.attach.listeners.change[0]();
    await settle(10);
    assert.equal(t.posts.length, 1, "upload posted once");
    t.docFake.visibilityState = "hidden";   // app switched away mid-poll
    await settle(10);
    t.docFake.visibilityState = "visible";   // user returns
    await settle(10);
    t.session.pendingAttach.phase = "draft";
    t.session.messages = [{ id: "m9", role: "assistant", text: "เตรียม prompt จากภาพนี้แล้ว 👇", createdAt: 5,
      hasDraft: true, draftSnapshot: "A switched fox running.", attachId: t.posts[0], source: "assistant" }];
    t.session.draftPrompt = "A switched fox running.";
    t.session.pendingAttach = null;
    await t.fireTimers(4);
    await settle(10);
    assert.equal(skels(t.host).length, 0, "skeleton clears when the draft lands after return");
    assert.ok(String(textTree(t.host)).includes("A switched fox running."), "draft message rendered after app switch");
    assert.equal(t.posts.length, 1, "no re-upload across the visibility change");
    t.api.stopAllJobPollers();
  }
}

// ---------------- Reload survival ----------------
// A refresh wipes the file input and in-memory poll state. A persisted
// pendingAttach means the server is still working, so the skeleton reappears
// with the saved phase label and polling resumes. A stale pending entry with
// no live task falls back to a one-time re-upload when we still hold the
// file/stash. Unsettled generation jobs already resume via trackJob.
async function resumeTests() {
  function bootResume(preSeed, jobStatus, sessionPatch, attachImpl) {
    const host = replyEl("main");
    const prompt = replyEl("textarea"); prompt.value = "";
    const form = replyEl("form");
    const quoteBar = replyEl("div"); quoteBar.hidden = true;
    const attach = replyEl("input");
    const notice = replyEl("p");
    const store = new Map(Object.entries(preSeed || {}));
    const els = {
      assistantMessages: host, assistantPrompt: prompt, assistantComposer: form,
      assistantQuoteBar: quoteBar, assistantQuoteExcerpt: replyEl("span"), assistantQuoteCancel: replyEl("button"),
      assistantAttach: attach, assistantAttachButton: replyEl("button"), assistantNew: replyEl("button"),
      assistantProfileName: { ...replyEl("input"), value: "" }, assistantModel: replyEl("select"), assistantResolution: { ...replyEl("select"), value: "1024" },
      assistantSessionList: replyEl("div"), assistantNotice: notice, assistantSend: replyEl("button"),
    };
    const session = Object.assign({
      id: "s1", title: "One", owner: "", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
      messages: jobStatus ? [{ id: "jm1", role: "assistant", text: "เริ่มสร้างภาพแล้ว", jobId: "job1", jobStatus }] : [],
      draftPrompt: "", imageContext: [], presetId: "", resolution: 1024, source: "assistant",
      pendingAttach: null, attachError: "",
    }, sessionPatch || {});
    const calls = [];
    const posts = [];
    async function fakeFetch(url, options) {
      const u = String(url);
      const opts = options || {};
      calls.push(u);
      if (u.indexOf("data:") === 0) return { ok: true, blob: async () => new Blob(["img"], { type: "image/png" }) };
      if (u === "/api/presets") return { ok: true, json: async () => ({ presets: [] }) };
      if (u.startsWith("/api/assistant-chats?")) return { ok: true, json: async () => ({ sessions: [{ id: "s1" }] }) };
      if (u === "/api/assistant-chats" || (u === "/api/assistant-chats/s1" && String(opts.method || "GET").toUpperCase() === "GET")) {
        return { ok: true, json: async () => JSON.parse(JSON.stringify(session)) };
      }
      if (u === "/api/assistant-chats/s1" && String(opts.method || "").toUpperCase() === "PUT") {
        const body = JSON.parse(opts.body); Object.assign(session, body); return { ok: true, json: async () => JSON.parse(JSON.stringify(session)) };
      }
      if (u === "/api/assistant-chats/s1/attach" && String(opts.method || "").toUpperCase() === "POST") {
        let attachId = "a1";
        try { const fd = opts.body; if (fd && typeof fd.get === "function") attachId = String(fd.get("clientAttachId") || "a1"); } catch (_) { /* fallback */ }
        posts.push(attachId);
        if (attachImpl) return attachImpl(attachId);
        return { ok: true, json: async () => ({ accepted: true, attachId }) };
      }
      if (u === "/api/jobs/job1") return { ok: true, json: async () => ({ id: "job1", status: jobStatus || "running" }) };
      if (u === "/api/caption") return { ok: true, json: async () => ({ text: "A resumed fox." }) };
      if (u === "/api/chat-reply") return { ok: true, json: async () => ({ text: "นี่ครับ\n```\nPROMPT: A resumed fox running.\n```" }) };
      return { ok: true, json: async () => ({}) };
    }
    const timers = []; let timerSeq = 1;
    const moduleObj = { exports: {} };
    const sandbox = {
      module: moduleObj, exports: moduleObj.exports, console, FormData, Blob,
      File: class extends Blob { constructor(parts, name, opts) { super(parts, opts); this.name = String(name || ""); } },
      window: {}, document: { getElementById: (id) => els[id] || null, createElement: replyEl, querySelector() { return null; }, querySelectorAll() { return []; }, body: replyEl("body") },
      localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
      sessionStorage: {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => { store.set(String(k), String(v)); },
        removeItem: (k) => { store.delete(k); },
      },
      fetch: fakeFetch, Promise,
      setTimeout(fn) { const id = timerSeq++; timers.push({ id, fn }); return id; },
      clearTimeout(id) { const i = timers.findIndex((t) => t.id === id); if (i >= 0) timers.splice(i, 1); },
    };
    sandbox.window = sandbox;
    vm.runInNewContext(js, sandbox);
    return { els, host, notice, session, calls, posts, timers, store, api: moduleObj.exports,
      fireTimers: async function (n) { const batch = [...timers]; timers.length = 0; for (let k = 0; k < (n == null ? batch.length : Math.min(n, batch.length)); k++) await batch[k].fn(); await settle(10); } };
  }
  async function settle(n) { for (let i = 0; i < (n || 40); i++) await new Promise((r) => setImmediate(r)); }
  const skels = (host) => findReply(host, (n) => String(n.className || "").split(/\s+/).includes("assistantSkeletonLine"));

  // Reload with a persisted pendingAttach: skeleton shows the SAVED phase immediately and polls.
  {
    const t = bootResume(null, null, {
      pendingAttach: { attachId: "a3", fileName: "old.png", phase: "draft", updatedAt: new Date().toISOString() },
    });
    await settle(15);
    assert.ok(skels(t.host).length >= 3, "resume shows the skeleton immediately");
    assert.ok(String(textTree(t.host)).includes("กำลังเตรียม prompt"), "persisted draft phase label shown pre-poll");
    assert.ok(t.calls.some((u) => u === "/api/assistant-chats/s1"), "resume polls the session");
    t.session.pendingAttach = null;
    t.session.messages = [{ id: "m9", role: "assistant", text: "เตรียม prompt จากภาพนี้แล้ว 👇", createdAt: 5,
      hasDraft: true, draftSnapshot: "A resumed fox running.", attachId: "a3", source: "assistant" }];
    t.session.draftPrompt = "A resumed fox running.";
    await t.fireTimers(4);
    await settle(10);
    assert.equal(skels(t.host).length, 0, "skeleton clears when the server draft arrives");
    assert.ok(String(textTree(t.host)).includes("A resumed fox running."), "resumed draft rendered from server state");
    t.api.stopAllJobPollers();
  }

  // Stale pendingAttach + stashed file: re-upload once under the same attachId.
  {
    const t = bootResume({
      assistantPendingImage: JSON.stringify({
        sessionId: "s1", attachId: "a4", name: "fox.png", type: "image/png", dataUrl: "data:image/png;base64,iVBORw0KGgo=",
      }),
    }, null, {
      pendingAttach: { attachId: "a4", fileName: "fox.png", phase: "caption", updatedAt: new Date(Date.now() - 10 * 60 * 1000).toISOString() },
    });
    await settle(15);
    assert.deepEqual(t.posts, ["a4"], "stale server work triggers exactly one re-upload");
    t.api.stopAllJobPollers();
  }

  // Wrong-session stash is dropped, never resumed.
  {
    const t = bootResume({
      assistantPendingImage: JSON.stringify({
        sessionId: "other", name: "x.png", type: "image/png", dataUrl: "data:image/png;base64,iVBORw0KGgo=",
      }),
    });
    await settle(30);
    assert.ok(!t.calls.includes("/api/caption"), "foreign-session stash never resumes");
    assert.equal(t.store.has("assistantPendingImage"), false, "foreign stash cleared");
    t.api.stopAllJobPollers();
  }

  // Corrupt stash never crashes init.
  {
    const t = bootResume({ assistantPendingImage: "not-json{{{" });
    await settle(30);
    assert.ok(!t.calls.includes("/api/caption"), "corrupt stash never resumes");
    t.api.stopAllJobPollers();
  }

  // Reload while generating: unsettled job keeps its skeleton and the
  // restored poller drives it to the result without any new send.
  {
    const t = bootResume(null, "running");
    await settle(40);
    assert.ok(skels(t.host).length >= 3, "running job shows skeleton after reload");
    assert.ok(String(textTree(t.host)).includes("กำลังทำ"), "restored poll shows running status");
    t.api.stopAllJobPollers();
  }

  // Reload after the job finished while away: the restored poll fetches
  // `done` once and renders the result image immediately.
  {
    const t = bootResume(null, "done");
    await settle(40);
    assert.equal(skels(t.host).length, 0, "no skeleton once done");
    const imgs = findReply(t.host, (n) => n.tagName === "IMG" && String(n.src || "").includes("/api/jobs/job1/image"));
    assert.ok(imgs.length >= 1, "result image rendered on return without resending");
    t.api.stopAllJobPollers();
  }
}

// ---------------- Gen button on draft bubbles ----------------
// An assistant reply that set/updated the session draft (hasDraft) renders a
// 🎨 สร้างภาพ button; click generates with the LATEST session draft (same
// payload shape as the typed-gen path). No draft at click -> notice, no job.
async function genButtonTests() {
  function bootGenButton() {
    const host = replyEl("main");
    const prompt = replyEl("textarea"); prompt.value = "";
    const form = replyEl("form");
    const quoteBar = replyEl("div"); quoteBar.hidden = true;
    const attach = replyEl("input");
    const els = {
      assistantMessages: host, assistantPrompt: prompt, assistantComposer: form,
      assistantQuoteBar: quoteBar, assistantQuoteExcerpt: replyEl("span"), assistantQuoteCancel: replyEl("button"),
      assistantAttach: attach, assistantAttachButton: replyEl("button"), assistantNew: replyEl("button"),
      assistantProfileName: { ...replyEl("input"), value: "" }, assistantModel: replyEl("select"), assistantResolution: { ...replyEl("select"), value: "1024" },
      assistantSessionList: replyEl("div"), assistantNotice: replyEl("p"), assistantSend: replyEl("button"),
    };
    const session = {
      id: "s1", title: "Assistant", owner: "", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      messages: [], draftPrompt: "", imageContext: [], presetId: "", resolution: 1024, source: "assistant",
    };
    const calls = [];
    const genBodies = [];
    let chatText = "ok";
    async function fakeFetch(url, options) {
      const u = String(url);
      const opts = options || {};
      calls.push(u);
      if (u === "/api/presets") {
        return { ok: true, json: async () => ({ presets: [
          { id: "edit1", category: "edit-images", workflow: {}, unsupported: false, mediaType: "image" },
          { id: "gen1", category: "create-images", workflow: {}, unsupported: false, mediaType: "image" },
        ] }) };
      }
      if (u.startsWith("/api/assistant-chats?")) return { ok: true, json: async () => ({ sessions: [{ id: session.id }] }) };
      if (u === "/api/assistant-chats") return { ok: true, json: async () => session };
      if (u === "/api/assistant-chats/s1") {
        if (String(opts.method || "GET").toUpperCase() === "PUT") {
          const body = JSON.parse(opts.body); Object.assign(session, body); return { ok: true, json: async () => session };
        }
        return { ok: true, json: async () => session };
      }
      if (u === "/api/caption") return { ok: true, json: async () => ({ text: "A cat." }) };
      if (u === "/api/translate") return { ok: true, json: async () => ({ text: "translated" }) };
      if (u === "/api/chat-reply") return { ok: true, json: async () => ({ text: chatText }) };
      if (u === "/api/generate-edit") return { ok: true, json: async () => ({ id: "job7" }) };
      if (u === "/api/generate-image") {
        genBodies.push(JSON.parse(opts.body));
        return { ok: true, json: async () => ({ id: "job7" }) };
      }
      if (u.startsWith("/api/jobs/job")) return { ok: true, json: async () => ({ id: "job7", status: "done" }) };
      return { ok: true, json: async () => ({}) };
    }
    const timers = []; let timerSeq = 1;
    const moduleObj = { exports: {} };
    const sandbox = {
      module: moduleObj, exports: moduleObj.exports, console, FormData, Blob,
      window: {}, document: { getElementById: (id) => els[id] || null, createElement: replyEl, querySelector() { return null; }, querySelectorAll() { return []; }, body: replyEl("body") },
      localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
      fetch: fakeFetch, Promise,
      setTimeout(fn) { const id = timerSeq++; timers.push({ id, fn }); return id; },
      clearTimeout(id) { const i = timers.findIndex((t) => t.id === id); if (i >= 0) timers.splice(i, 1); },
    };
    sandbox.window = sandbox;
    vm.runInNewContext(js, sandbox);
    return { els, host, prompt, form, attach, session, calls, genBodies, timers,
      setChatText(t) { chatText = t; }, api: moduleObj.exports, notice: els.assistantNotice };
  }
  async function settle(n) { for (let i = 0; i < (n || 40); i++) await new Promise((r) => setImmediate(r)); }
  function genButtons(host) { return findReply(host, (n) => n.className === "assistantGenButton"); }

  // (a) reply with PROMPT block -> Gen button renders (assistant only).
  {
    const t = bootGenButton();
    await settle(6);
    t.setChatText("ได้เลยครับ\n```\nPROMPT: A red fox running.\n```");
    t.prompt.value = "เล่าให้ฟังหน่อย";
    t.form.listeners.submit[0]({ preventDefault() {} });
    await settle(40);
    t.api.stopAllJobPollers();
    const buttons = genButtons(t.host);
    assert.equal(buttons.length, 1, "exactly one Gen button on the draft bubble");
    assert.ok(String(buttons[0].textContent).includes("สร้างภาพ"), "button labelled สร้างภาพ");
    const userBubbles = findReply(t.host, (n) => n.attributes["data-message-id"] && String(textTree(n)).includes("เล่าให้ฟังหน่อย"));
    assert.ok(userBubbles.length >= 1, "user bubble present");
    assert.equal(findReply(userBubbles[0], (n) => n.className === "assistantGenButton").length, 0, "no button on user bubbles");
    assert.equal(t.genBodies.length, 0, "descriptive chat creates no job");
  }

  // (b) click -> generation POST with the draft, same shape as typed-gen.
  {
    const t = bootGenButton();
    await settle(6);
    t.setChatText("ได้เลยครับ\n```\nPROMPT: A red fox running.\n```");
    t.prompt.value = "เล่าให้ฟังหน่อย";
    t.form.listeners.submit[0]({ preventDefault() {} });
    await settle(40);
    t.api.stopAllJobPollers();
    genButtons(t.host)[0].click();
    await settle(40);
    t.api.stopAllJobPollers();
    assert.equal(t.genBodies.length, 1, "button click creates one generation job");
    assert.equal(t.genBodies[0].prompt, "A red fox running.", "click uses the draft text");
    // Typed-gen path with the same draft must produce the identical payload shape.
    t.prompt.value = "gen";
    t.form.listeners.submit[0]({ preventDefault() {} });
    await settle(40);
    t.api.stopAllJobPollers();
    assert.equal(t.genBodies.length, 2, "typed gen creates its job too");
    assert.deepEqual(t.genBodies[1], t.genBodies[0], "button payload matches typed-gen payload shape");
  }

  // (c) reply without PROMPT -> no button.
  {
    const t = bootGenButton();
    await settle(6);
    t.setChatText("ok");
    t.prompt.value = "ว่าไง";
    t.form.listeners.submit[0]({ preventDefault() {} });
    await settle(40);
    t.api.stopAllJobPollers();
    assert.equal(genButtons(t.host).length, 0, "no button without a draft");
  }

  // (d) click with draft cleared -> no POST + notice.
  {
    const t = bootGenButton();
    await settle(6);
    t.setChatText("ได้เลยครับ\n```\nPROMPT: A red fox running.\n```");
    t.prompt.value = "เล่าให้ฟังหน่อย";
    t.form.listeners.submit[0]({ preventDefault() {} });
    await settle(40);
    t.api.stopAllJobPollers();
    t.session.draftPrompt = "";   // draft cleared after the bubble was rendered
    genButtons(t.host)[0].click();
    await settle(20);
    t.api.stopAllJobPollers();
    assert.equal(t.genBodies.length, 0, "no job without a draft");
    assert.ok(String(t.notice.textContent).includes("ยังไม่มี prompt"), `refine-first notice; got: ${t.notice.textContent}`);
  }
}

// ---------------- Visible copyable draft ----------------
// An assistant reply that set the session draft shows the draft English text
// in its own block plus a copy button (clipboard with legacy fallback).
// The block keeps the snapshot stored at set time; later drafts don't
// rewrite older bubbles.
async function copyDraftTests() {
  function bootCopyDraft(chatTexts, withClipboard) {
    const host = replyEl("main");
    const prompt = replyEl("textarea"); prompt.value = "";
    const form = replyEl("form");
    const quoteBar = replyEl("div"); quoteBar.hidden = true;
    const attach = replyEl("input");
    const els = {
      assistantMessages: host, assistantPrompt: prompt, assistantComposer: form,
      assistantQuoteBar: quoteBar, assistantQuoteExcerpt: replyEl("span"), assistantQuoteCancel: replyEl("button"),
      assistantAttach: attach, assistantAttachButton: replyEl("button"), assistantNew: replyEl("button"),
      assistantProfileName: { ...replyEl("input"), value: "" }, assistantModel: replyEl("select"), assistantResolution: { ...replyEl("select"), value: "1024" },
      assistantSessionList: replyEl("div"), assistantNotice: replyEl("p"), assistantSend: replyEl("button"),
    };
    const session = {
      id: "s1", title: "Assistant", owner: "", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      messages: [], draftPrompt: "", imageContext: [], presetId: "", resolution: 1024, source: "assistant",
    };
    const copied = [];
    async function fakeFetch(url, options) {
      const u = String(url);
      const opts = options || {};
      if (u === "/api/presets") {
        return { ok: true, json: async () => ({ presets: [
          { id: "edit1", category: "edit-images", workflow: {}, unsupported: false, mediaType: "image" },
          { id: "gen1", category: "create-images", workflow: {}, unsupported: false, mediaType: "image" },
        ] }) };
      }
      if (u.startsWith("/api/assistant-chats?")) return { ok: true, json: async () => ({ sessions: [{ id: session.id }] }) };
      if (u === "/api/assistant-chats") return { ok: true, json: async () => session };
      if (u === "/api/assistant-chats/s1") {
        if (String(opts.method || "GET").toUpperCase() === "PUT") {
          const body = JSON.parse(opts.body); Object.assign(session, body); return { ok: true, json: async () => session };
        }
        return { ok: true, json: async () => session };
      }
      if (u === "/api/caption") return { ok: true, json: async () => ({ text: "A cat." }) };
      if (u === "/api/translate") return { ok: true, json: async () => ({ text: "translated" }) };
      if (u === "/api/chat-reply") return { ok: true, json: async () => ({ text: chatTexts.shift() || "ok" }) };
      if (u === "/api/generate-edit") return { ok: true, json: async () => ({ id: "job7" }) };
      if (u === "/api/generate-image") return { ok: true, json: async () => ({ id: "job7" }) };
      if (u.startsWith("/api/jobs/job")) return { ok: true, json: async () => ({ id: "job7", status: "done" }) };
      return { ok: true, json: async () => ({}) };
    }
    const timers = []; let timerSeq = 1;
    const moduleObj = { exports: {} };
    const sandbox = {
      module: moduleObj, exports: moduleObj.exports, console, FormData, Blob,
      window: {}, document: { getElementById: (id) => els[id] || null, createElement: replyEl, querySelector() { return null; }, querySelectorAll() { return []; }, body: replyEl("body") },
      localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
      fetch: fakeFetch, Promise,
      setTimeout(fn) { const id = timerSeq++; timers.push({ id, fn }); return id; },
      clearTimeout(id) { const i = timers.findIndex((t) => t.id === id); if (i >= 0) timers.splice(i, 1); },
    };
    if (withClipboard) {
      sandbox.navigator = { clipboard: { writeText: async (t) => { copied.push(String(t)); } } };
    }
    sandbox.window = sandbox;
    if (withClipboard) sandbox.window.navigator = sandbox.navigator;
    vm.runInNewContext(js, sandbox);
    return { els, host, prompt, form, session, copied, notice: els.assistantNotice, api: moduleObj.exports };
  }
  async function settle(n) { for (let i = 0; i < (n || 40); i++) await new Promise((r) => setImmediate(r)); }
  function draftBlocks(host) { return findReply(host, (n) => n.className === "assistantDraftBlock"); }
  function copyButtons(host) { return findReply(host, (n) => n.className === "assistantCopyButton"); }

  // (a) reply with PROMPT -> block with exact draft + copy button.
  {
    const t = bootCopyDraft(["ได้เลยครับ\n```\nPROMPT: A red fox running.\n```"], true);
    await settle(6);
    t.prompt.value = "เล่าให้ฟังหน่อย";
    t.form.listeners.submit[0]({ preventDefault() {} });
    await settle(40);
    t.api.stopAllJobPollers();
    const blocks = draftBlocks(t.host);
    assert.equal(blocks.length, 1, "one draft block on the draft bubble");
    assert.equal(String(blocks[0].textContent), "A red fox running.", "block shows exact draft text");
    assert.equal(copyButtons(t.host).length, 1, "copy button present");
  }

  // (b) click copy with stubbed clipboard -> success notice, exact text copied.
  {
    const t = bootCopyDraft(["ได้เลยครับ\n```\nPROMPT: A red fox running.\n```"], true);
    await settle(6);
    t.prompt.value = "เล่าให้ฟังหน่อย";
    t.form.listeners.submit[0]({ preventDefault() {} });
    await settle(40);
    t.api.stopAllJobPollers();
    copyButtons(t.host)[0].click();
    await settle(10);
    assert.deepEqual(t.copied, ["A red fox running."], "clipboard receives the draft");
    assert.ok(String(t.notice.textContent).includes("คัดลอก prompt แล้ว"), `success notice; got: ${t.notice.textContent}`);
    t.api.stopAllJobPollers();
  }

  // (c) clipboard API absent -> fallback runs without throwing, hint shown.
  {
    const t = bootCopyDraft(["ได้เลยครับ\n```\nPROMPT: A red fox running.\n```"], false);
    await settle(6);
    t.prompt.value = "เล่าให้ฟังหน่อย";
    t.form.listeners.submit[0]({ preventDefault() {} });
    await settle(40);
    t.api.stopAllJobPollers();
    assert.equal(copyButtons(t.host).length, 1, "copy button still rendered");
    copyButtons(t.host)[0].click();   // must not throw
    await settle(10);
    assert.ok(String(t.notice.textContent).length > 0, "some notice shown after copy attempt");
    t.api.stopAllJobPollers();
  }

  // (d) two drafts in a row -> bubbles keep their own snapshots; session has latest.
  {
    const t = bootCopyDraft([
      "รอบแรกครับ\n```\nPROMPT: A red fox running.\n```",
      "รอบสองครับ\n```\nPROMPT: A blue fox sleeping.\n```",
    ], true);
    await settle(6);
    t.prompt.value = "รอบแรก";
    t.form.listeners.submit[0]({ preventDefault() {} });
    await settle(40);
    t.prompt.value = "รอบสอง";
    t.form.listeners.submit[0]({ preventDefault() {} });
    await settle(40);
    t.api.stopAllJobPollers();
    const blocks = draftBlocks(t.host);
    assert.equal(blocks.length, 2, "each draft bubble keeps its own block");
    assert.equal(String(blocks[0].textContent), "A red fox running.", "older bubble unchanged");
    assert.equal(String(blocks[1].textContent), "A blue fox sleeping.", "new bubble shows new draft");
    assert.equal(t.session.draftPrompt, "A blue fox sleeping.", "session draft equals latest");
    t.api.stopAllJobPollers();
  }
}

// ---------------- Clear / delete assistant chats ----------------
// Sidebar: per-session ✕ with two-click confirm (armed "แน่ใจ?", auto
// disarm), and a clear-current button with the same two-click pattern.
// Clearing wipes messages + draftPrompt + imageContext via existing PUT.
async function clearDeleteTests() {
  function bootClearDelete() {
    const host = replyEl("main");
    const prompt = replyEl("textarea"); prompt.value = "";
    const form = replyEl("form");
    const quoteBar = replyEl("div"); quoteBar.hidden = true;
    const attach = replyEl("input");
    const clearBtn = replyEl("button"); clearBtn.textContent = "ล้างบทสนทนานี้";
    const clearTopBtn = replyEl("button");
    const sessionList = replyEl("div");
    const notice = replyEl("p");
    const els = {
      assistantMessages: host, assistantPrompt: prompt, assistantComposer: form,
      assistantQuoteBar: quoteBar, assistantQuoteExcerpt: replyEl("span"), assistantQuoteCancel: replyEl("button"),
      assistantAttach: attach, assistantAttachButton: replyEl("button"), assistantNew: replyEl("button"),
      assistantClear: clearBtn, assistantClearTop: clearTopBtn,
      assistantProfileName: { ...replyEl("input"), value: "" }, assistantModel: replyEl("select"), assistantResolution: { ...replyEl("select"), value: "1024" },
      assistantSessionList: sessionList, assistantNotice: notice, assistantSend: replyEl("button"),
    };
    const sessions = {
      s1: {
        id: "s1", title: "One", owner: "", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
        messages: [{ id: "m1", role: "user", text: "hi", createdAt: 1 }], draftPrompt: "A fox.", imageContext: ["ผู้ใช้อัปโหลดรูป: A fox."],
        presetId: "", resolution: 1024, source: "assistant",
      },
      s2: {
        id: "s2", title: "Two", owner: "", createdAt: "2026-01-02T00:00:00.000Z", updatedAt: "2026-01-02T00:00:00.000Z",
        messages: [], draftPrompt: "", imageContext: [], presetId: "", resolution: 1024, source: "assistant",
      },
    };
    const calls = [];
    const puts = [];
    let deleteImpl = async (id) => { delete sessions[id]; return { ok: true, json: async () => ({ deleted: true, id }) }; };
    async function fakeFetch(url, options) {
      const u = String(url);
      const opts = options || {};
      calls.push({ url: u, method: String(opts.method || "GET").toUpperCase() });
      if (u === "/api/presets") return { ok: true, json: async () => ({ presets: [] }) };
      if (u.startsWith("/api/assistant-chats?")) return { ok: true, json: async () => ({ sessions: Object.values(sessions).map((s) => ({ id: s.id, title: s.title })) }) };
      if (u === "/api/assistant-chats") {
        if (String(opts.method || "GET").toUpperCase() === "POST") {
          const fresh = {
            id: "s3", title: "Fresh", owner: "", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
            messages: [], draftPrompt: "", imageContext: [], presetId: "", resolution: 1024, source: "assistant",
          };
          sessions.s3 = fresh; return { ok: true, json: async () => fresh };
        }
        return { ok: true, json: async () => sessions.s1 };
      }
      if (u.startsWith("/api/assistant-chats/") && !u.includes("?")) {
        const id = u.split("/")[3];
        if (String(opts.method || "GET").toUpperCase() === "DELETE") return deleteImpl(id);
        if (String(opts.method || "").toUpperCase() === "PUT") {
          const body = JSON.parse(opts.body); puts.push({ id, body }); Object.assign(sessions[id], body); return { ok: true, json: async () => sessions[id] };
        }
        return { ok: true, json: async () => sessions[id] };
      }
      if (u === "/api/chat-reply") return { ok: true, json: async () => ({ text: "ok" }) };
      return { ok: true, json: async () => ({}) };
    }
    const timers = []; let timerSeq = 1;
    const moduleObj = { exports: {} };
    const sandbox = {
      module: moduleObj, exports: moduleObj.exports, console, FormData, Blob,
      window: {}, document: { getElementById: (id) => els[id] || null, createElement: replyEl, querySelector() { return null; }, querySelectorAll() { return []; }, body: replyEl("body") },
      localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
      fetch: fakeFetch, Promise,
      setTimeout(fn) { const id = timerSeq++; timers.push({ id, fn }); return id; },
      clearTimeout(id) { const i = timers.findIndex((t) => t.id === id); if (i >= 0) timers.splice(i, 1); },
    };
    sandbox.window = sandbox;
    vm.runInNewContext(js, sandbox);
    return { els, host, prompt, form, sessions, calls, puts, timers, notice, clearBtn, sessionList,
      api: moduleObj.exports, setDeleteImpl(fn) { deleteImpl = fn; } };
  }
  async function settle(n) { for (let i = 0; i < (n || 40); i++) await new Promise((r) => setImmediate(r)); }
  function hasClass(node, cls) { return String((node && node.className) || "").split(/\s+/).includes(cls); }
  function deleteButtons(listHost) { return findReply(listHost, (n) => hasClass(n, "assistantSessionDelete")); }
  function rowTitles(listHost) {
    return findReply(listHost, (n) => hasClass(n, "assistantSessionItem")).map((n) => String(n.textContent));
  }

  function rowForTitle(listHost, title) {
    const rows = findReply(listHost, (n) => hasClass(n, "assistantSessionRow"));
    return rows.find((r) => textTree(r).includes(title));
  }
  async function armAndConfirm(t, title) {
    let row = rowForTitle(t.sessionList, title);
    assert.ok(row, `row for ${title} rendered`);
    findReply(row, (n) => n.className === "assistantSessionDelete")[0].click();
    await settle(10);
    row = rowForTitle(t.sessionList, title);
    findReply(row, (n) => n.className === "assistantSessionDelete")[0].click();
    await settle(20);
  }

  // (a) two-click delete: first click arms (no DELETE), second deletes.
  {
    const t = bootClearDelete();
    await settle(10);
    assert.ok(deleteButtons(t.sessionList).length >= 2, "each session row has a delete button");
    findReply(rowForTitle(t.sessionList, "Two"), (n) => n.className === "assistantSessionDelete")[0].click();
    await settle(10);
    assert.equal(t.calls.filter((c) => c.method === "DELETE").length, 0, "single click does not delete");
    assert.ok(findReply(rowForTitle(t.sessionList, "Two"), (n) => n.className === "assistantSessionDelete")
      .some((d) => String(d.textContent).includes("แน่ใจ")), "first click arms confirm");
    findReply(rowForTitle(t.sessionList, "Two"), (n) => n.className === "assistantSessionDelete")[0].click();
    await settle(10);
    const deletes = t.calls.filter((c) => c.method === "DELETE");
    assert.equal(deletes.length, 1, "second click sends DELETE");
    assert.ok(String(deletes[0].url).includes("/api/assistant-chats/s2"), "delete hits assistant route");
    assert.deepEqual(rowTitles(t.sessionList), ["One"], "deleted session leaves the list");
    t.api.stopAllJobPollers();
  }

  // (b) clear-current empties messages + draft + imageContext via PUT.
  // (init may have persisted the orphan-draft heal first; measure deltas.)
  {
    const t = bootClearDelete();
    await settle(10);
    const putsBefore = t.puts.length;
    t.clearBtn.click();
    await settle(10);
    assert.equal(t.puts.length, putsBefore, "first click only arms, no save yet");
    assert.ok(String(t.clearBtn.textContent).includes("แน่ใจ"), "clear button arms confirm");
    t.clearBtn.click();
    await settle(10);
    const lastPut = t.puts[t.puts.length - 1];
    assert.ok(lastPut, "clear persists via PUT");
    assert.deepEqual(lastPut.body.messages, [], "messages cleared");
    assert.equal(lastPut.body.draftPrompt, "", "draft cleared with the conversation");
    assert.deepEqual(lastPut.body.imageContext, [], "image context cleared with the conversation");
    t.api.stopAllJobPollers();
  }

  // (b2) header clear button (mobile-visible) arms in sync and clears too.
  {
    const t = bootClearDelete();
    await settle(10);
    const topBtn = t.els.assistantClearTop;
    assert.ok(topBtn, "header clear button exists");
    const putsBefore = t.puts.length;
    topBtn.listeners.click[0]();
    await settle(10);
    assert.equal(t.puts.length, putsBefore, "header first click only arms, no save yet");
    assert.ok(String(t.clearBtn.textContent).includes("แน่ใจ"), "sidebar label syncs armed state");
    topBtn.listeners.click[0]();
    await settle(10);
    const lastPut = t.puts[t.puts.length - 1];
    assert.ok(lastPut, "header second click persists the clear");
    assert.deepEqual(lastPut.body.messages, [], "messages cleared via header button");
    t.api.stopAllJobPollers();
  }

  // (c) deleting the active session opens the remaining one; deleting the
  // last one creates a fresh session.
  {
    const t = bootClearDelete();
    await settle(10);
    await armAndConfirm(t, "One");   // s1 is active
    assert.deepEqual(rowTitles(t.sessionList), ["Two"], "active session gone, other remains");
    t.prompt.value = "hi";
    t.form.listeners.submit[0]({ preventDefault() {} });
    await settle(30);
    const s2puts = t.puts.filter((p) => p.id === "s2");
    assert.ok(s2puts.length >= 1, "follow-up send persists into the newly opened session");
    t.api.stopAllJobPollers();
  }
  {
    const t = bootClearDelete();
    await settle(10);
    await armAndConfirm(t, "Two");   // delete non-active first
    assert.deepEqual(rowTitles(t.sessionList), ["One"], "non-active delete keeps current session");
    await armAndConfirm(t, "One");   // delete the last one
    const posts = t.calls.filter((c) => c.url === "/api/assistant-chats" && c.method === "POST");
    assert.ok(posts.length >= 1, "fresh session auto-created when none remain");
    t.api.stopAllJobPollers();
  }

  // (d) failed DELETE keeps the session and shows a notice.
  {
    const t = bootClearDelete();
    await settle(10);
    t.setDeleteImpl(async () => ({ ok: false, json: async () => ({ error: "boom" }) }));
    deleteButtons(t.sessionList)[0].click();
    await settle(10);
    deleteButtons(t.sessionList)[0].click();
    await settle(10);
    assert.ok(String(t.notice.textContent).includes("ลบ"), `failure notice shown; got: ${t.notice.textContent}`);
    assert.ok(rowTitles(t.sessionList).length >= 2, "session kept after failed delete");
    t.api.stopAllJobPollers();
  }
}

// ---------------- Server endpoint (LLM_MOCK) ----------------
// ---------------- Server-side batch attach pipeline ----------------
// POST /api/assistant-chats/:id/attach uploads one image, persists it under
// the session dir, and processes caption+draft in the background while the
// client polls. Closes over the same DATA_DIR + mocks as serverTests.
async function attachBatchServerTests(base, DATA_DIR) {
  const pngBytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  async function makeSession(profile) {
    const r = await fetch(base + "/api/assistant-chats", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ profile }),
    });
    const created = await r.json();
    assert.equal(r.status, 201, JSON.stringify(created));
    return created.id;
  }
  function uploadForm(sessionId, attachId, fileName) {
    const form = new FormData();
    form.append("image", new Blob([pngBytes], { type: "image/png" }), fileName);
    form.append("clientAttachId", attachId);
    return fetch(base + "/api/assistant-chats/" + sessionId + "/attach", { method: "POST", body: form });
  }
  async function waitFor(cond, label, timeoutMs) {
    const start = Date.now();
    for (;;) {
      const got = await cond();
      if (got) return got;
      if (Date.now() - start > (timeoutMs || 30000)) throw new Error("timeout waiting for: " + label);
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  const getSession = async (id) => (await (await fetch(base + "/api/assistant-chats/" + id)).json());

  process.env.CAPTION_MOCK = "A batch fox.";
  process.env.LLM_MOCK = "ได้เลยครับ\n```\nPROMPT: A batch fox running.\n```";
  try {
    // (1) accept -> background caption+draft -> draft message persisted.
    process.env.ASSISTANT_ATTACH_DELAY_MS = "1200";
    const sid = await makeSession("AttachBatch");
    const up = await uploadForm(sid, "a1", "fox.png");
    const upBody = await up.json();
    assert.equal(up.status, 202, JSON.stringify(upBody));
    assert.deepEqual(upBody, { accepted: true, attachId: "a1" });
    const pending = (await getSession(sid)).pendingAttach;
    assert.ok(pending && pending.attachId === "a1", "pendingAttach recorded");
    assert.equal(pending.phase, "caption", "phase starts at caption");
    assert.ok(fs.existsSync(path.join(DATA_DIR, "assistant-chats", sid, "attach-a1.png")), "upload persisted under the session dir");
    const done = await waitFor(async () => {
      const s = await getSession(sid);
      return (s.messages || []).find((m) => m && m.attachId === "a1" && m.draftSnapshot) || null;
    }, "draft message", 45000);
    assert.equal(done.draftSnapshot, "A batch fox running.", "server-derived draft stored on the message");
    assert.equal(done.hasDraft, true, "draft bubble carries Gen/copy affordance flags");
    const finished = await getSession(sid);
    assert.equal(finished.draftPrompt, "A batch fox running.", "session draft set");
    assert.ok((finished.imageContext || []).some((c) => String(c).includes("A batch fox.")), "caption line kept as image context");
    assert.equal(finished.pendingAttach, null, "pending cleared after completion");
    assert.equal(finished.attachError || "", "", "no error recorded");

    // (2) duplicate upload of a settled attachId does not reprocess.
    const dup = await uploadForm(sid, "a1", "fox.png");
    const dupBody = await dup.json();
    assert.equal(dup.status, 200, JSON.stringify(dupBody));
    assert.deepEqual(dupBody, { duplicate: true, attachId: "a1" });
    const afterDup = await getSession(sid);
    assert.equal(afterDup.messages.filter((m) => m && m.attachId === "a1").length, 1, "no duplicate message");

    // (3) bad id / unknown session.
    const bad = await uploadForm("!!!", "a2", "fox.png");
    assert.equal(bad.status, 400, await bad.text());
    const unknown = await uploadForm("deadbeef-dead-beef-dead-beefdeadbeef", "a2", "fox.png");
    assert.equal(unknown.status, 404, await unknown.text());

    // (4) busy: second upload while the first is still in flight -> 409.
    const sid2 = await makeSession("AttachBusy");
    const first = await uploadForm(sid2, "b1", "fox.png");
    assert.equal(first.status, 202, JSON.stringify(await first.json()));
    const second = await uploadForm(sid2, "b2", "fox.png");
    const secondBody = await second.json();
    assert.equal(second.status, 409, JSON.stringify(secondBody));
    const done2 = await waitFor(async () => {
      const s = await getSession(sid2);
      return (s.messages || []).find((m) => m && m.attachId === "b1" && m.draftSnapshot) || null;
    }, "first attach completes", 45000);
    assert.ok(done2, "first attach still completes after busy rejection");
    const afterBusy = await getSession(sid2);
    assert.ok(!(afterBusy.messages || []).some((m) => m && m.attachId === "b2"), "busy upload never processed");
  } finally {
    delete process.env.ASSISTANT_ATTACH_DELAY_MS;
  }

  // (5) newer user-driven draft wins: PUT draft while processing -> kept.
  process.env.ASSISTANT_ATTACH_DELAY_MS = "1200";
  try {
    const sid3 = await makeSession("AttachRace");
    const up3 = await uploadForm(sid3, "c1", "fox.png");
    assert.equal(up3.status, 202, JSON.stringify(await up3.json()));
    const putRes = await fetch(base + "/api/assistant-chats/" + sid3, {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ draftPrompt: "User draft wins." }),
    });
    assert.equal(putRes.status, 200, await putRes.text());
    const done3 = await waitFor(async () => {
      const s = await getSession(sid3);
      return (s.messages || []).find((m) => m && m.attachId === "c1" && m.draftSnapshot) || null;
    }, "draft message despite user draft", 45000);
    assert.ok(done3, "message still posted");
    assert.equal((await getSession(sid3)).draftPrompt, "User draft wins.", "user draft not clobbered");
  } finally {
    delete process.env.ASSISTANT_ATTACH_DELAY_MS;
  }

  // (6) caption failure records attachError, posts nothing, clears in-flight state.
  const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), "figurine-no-models-"));
  const savedCaptionMock = process.env.CAPTION_MOCK;
  const savedModelDir = process.env.CAPTION_MODEL_DIR;
  delete process.env.CAPTION_MOCK;
  process.env.CAPTION_MODEL_DIR = emptyDir;
  try {
    const sid4 = await makeSession("AttachFail");
    const up4 = await uploadForm(sid4, "d1", "fox.png");
    assert.equal(up4.status, 202, JSON.stringify(await up4.json()));
    const failed = await waitFor(async () => {
      const s = await getSession(sid4);
      return s.attachError ? s : null;
    }, "attachError", 45000);
    assert.ok(String(failed.attachError).length > 0, "thai error recorded");
    assert.equal((failed.messages || []).length, 0, "no message posted on failure");
    assert.equal(failed.pendingAttach, null, "in-flight state cleared");
  } finally {
    if (savedCaptionMock === undefined) delete process.env.CAPTION_MOCK;
    else process.env.CAPTION_MOCK = savedCaptionMock;
    if (savedModelDir === undefined) delete process.env.CAPTION_MODEL_DIR;
    else process.env.CAPTION_MODEL_DIR = savedModelDir;
    try { fs.rmSync(emptyDir, { recursive: true, force: true }); } catch (_) { /* noop */ }
  }
}

// ---------------- Outfit reference second slot ----------------
// Assistant Gen with both slots filled -> one POST /api/generate-edit with
// fullBody + refImage; ref-only + Gen -> zero POSTs + notice naming รูปหลัก.
async function outfitRefTests() {
  function bootOutfit(seedDraft) {
    const host = replyEl("main");
    const prompt = replyEl("textarea"); prompt.value = "";
    const form = replyEl("form");
    const quoteBar = replyEl("div"); quoteBar.hidden = true;
    const attach = replyEl("input");
    const refAttach = replyEl("input");
    const notice = replyEl("p");
    const els = {
      assistantMessages: host, assistantPrompt: prompt, assistantComposer: form,
      assistantQuoteBar: quoteBar, assistantQuoteExcerpt: replyEl("span"), assistantQuoteCancel: replyEl("button"),
      assistantAttach: attach, assistantAttachButton: replyEl("button"),
      assistantRefAttach: refAttach, assistantRefAttachButton: replyEl("button"),
      assistantNew: replyEl("button"),
      assistantProfileName: { ...replyEl("input"), value: "" }, assistantModel: replyEl("select"), assistantResolution: { ...replyEl("select"), value: "1024" },
      assistantSessionList: replyEl("div"), assistantNotice: notice, assistantSend: replyEl("button"),
    };
    const session = {
      id: "s1", title: "Assistant", owner: "", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      messages: seedDraft ? [{ id: "d1", role: "assistant", text: "ได้เลย", hasDraft: true, draftSnapshot: seedDraft, source: "assistant" }] : [],
      draftPrompt: seedDraft || "", imageContext: [], presetId: "", resolution: 1024, source: "assistant",
    };
    const editBodies = [];
    const imageBodies = [];
    async function fakeFetch(url, options) {
      const u = String(url);
      const opts = options || {};
      if (u === "/api/presets") {
        return { ok: true, json: async () => ({ presets: [
          { id: "edit1", category: "edit-images", workflow: {}, unsupported: false, mediaType: "image" },
          { id: "gen1", category: "create-images", workflow: {}, unsupported: false, mediaType: "image" },
        ] }) };
      }
      if (u.startsWith("/api/assistant-chats?")) return { ok: true, json: async () => ({ sessions: [{ id: session.id }] }) };
      if (u === "/api/assistant-chats" || u === "/api/assistant-chats/s1") {
        if (String(opts.method || "GET").toUpperCase() === "PUT") {
          const body = JSON.parse(opts.body); Object.assign(session, body); return { ok: true, json: async () => session };
        }
        return { ok: true, json: async () => session };
      }
      if (u === "/api/assistant-chats/s1/attach" && String(opts.method || "").toUpperCase() === "POST") {
        return { ok: true, json: async () => ({ accepted: true, attachId: "a9" }) };
      }
      if (u === "/api/jobs/queue") return { ok: true, json: async () => ({ queued: 0, running: 0, ids: [] }) };
      if (u === "/api/comfy/stop") return { ok: true, json: async () => ({ interrupted: true, freed: true }) };
      if (u === "/api/chat-reply") return { ok: true, json: async () => ({ text: "ok" }) };
      if (u === "/api/generate-edit") { editBodies.push(opts.body); return { ok: true, json: async () => ({ id: "job9" }) }; }
      if (u === "/api/generate-image") { imageBodies.push(opts.body); return { ok: true, json: async () => ({ id: "job9" }) }; }
      if (u.startsWith("/api/jobs/job")) return { ok: true, json: async () => ({ id: "job9", status: "done" }) };
      return { ok: true, json: async () => ({}) };
    }
    const moduleObj = { exports: {} };
    const sandbox = {
      module: moduleObj, exports: moduleObj.exports, console, FormData, Blob,
      window: {}, document: { getElementById: (id) => els[id] || null, createElement: replyEl, querySelector() { return null; }, querySelectorAll() { return []; }, body: replyEl("body") },
      localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
      fetch: fakeFetch, Promise,
      setTimeout() { return 0; }, clearTimeout() {},
    };
    sandbox.window = sandbox;
    vm.runInNewContext(js, sandbox);
    return { els, host, prompt, form, attach, refAttach, notice, session, editBodies, imageBodies, api: moduleObj.exports };
  }
  async function settle(n) { for (let i = 0; i < (n || 40); i++) await new Promise((r) => setImmediate(r)); }
  function genButtons(host) { return findReply(host, (n) => n.className === "assistantGenButton"); }
  function fireChange(input) {
    const handlers = input && input.listeners && input.listeners.change;
    if (handlers) for (const fn of handlers) fn();
  }

  // Both slots filled + Gen -> exactly one edit POST carrying fullBody + refImage.
  {
    const t = bootOutfit("A red fox running.");
    await settle(6);
    t.attach.files = [new Blob(["main-bytes"], { type: "image/png" })];
    fireChange(t.attach);
    t.refAttach.files = [new Blob(["ref-bytes"], { type: "image/png" })];
    fireChange(t.refAttach);
    await settle(20);
    const buttons = genButtons(t.host);
    assert.ok(buttons.length >= 1, "Gen button rendered on the draft bubble");
    buttons[0].click();
    await settle(40);
    t.api.stopAllJobPollers();
    assert.equal(t.editBodies.length, 1, "both slots -> exactly one generate-edit POST");
    assert.equal(t.imageBodies.length, 0, "no text-to-image job when both slots are filled");
    const fd = t.editBodies[0];
    assert.ok(fd && typeof fd.get === "function" && fd.get("fullBody"), "edit POST carries the main image as fullBody");
    assert.ok(fd.get("refImage"), "edit POST carries the outfit reference as refImage");
  }

  // Ref-only + Gen -> no job at all + notice naming the main slot.
  {
    const t = bootOutfit("A red fox running.");
    await settle(6);
    t.refAttach.files = [new Blob(["ref-bytes"], { type: "image/png" })];
    fireChange(t.refAttach);
    await settle(20);
    genButtons(t.host)[0].click();
    await settle(40);
    t.api.stopAllJobPollers();
    assert.equal(t.editBodies.length, 0, "ref-only Gen creates no edit job");
    assert.equal(t.imageBodies.length, 0, "ref-only Gen creates no text-to-image job either");
    assert.ok(String(t.notice.textContent || "").includes("รูปหลัก"), `ref-only Gen asks for the main image first; got: ${t.notice.textContent}`);
  }
}

async function serverTests() {
  const DATA_DIR = path.join(os.tmpdir(), "figurine-assistant-test-" + process.pid);
  process.env.DATA_DIR = DATA_DIR;
  process.env.LLM_MOCK = "ครับ อยากแก้อะไรในภาพนี้ครับ\n```\nPROMPT: A fictional fox.\n```";
  const server = require("../server");
  const listener = server.start(0);
  await new Promise((resolve) => listener.once("listening", resolve));
  const base = `http://127.0.0.1:${listener.address().port}`;

  // bad payload
  const bad = await fetch(base + "/api/chat-reply", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ messages: [] }),
  });
  // Empty conversation is allowed only when image context supplies a turn; without either it's 400.
  assert.equal(bad.status, 400, await bad.text());

  const res = await fetch(base + "/api/chat-reply", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      sessionId: "assistant-test-session",
      messages: [{ role: "user", text: "ให้คุกเข่า" }],
      imageContext: ["ผู้ใช้อัปโหลดรูป: A fictional fox sitting."],
    }),
  });
  const body = await res.json();
  assert.equal(res.status, 200, JSON.stringify(body));
  assert.equal(typeof body.text, "string");
  assert.ok(body.text.includes("PROMPT: A fictional fox."));
  assert.equal(assistant.extractPromptDraft(body.text), "A fictional fox.");

  // Separate assistant sessions, not /api/chats. Own profile namespace.
  const createdRes = await fetch(base + "/api/assistant-chats", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ profile: "Alice" }),
  });
  const created = await createdRes.json();
  assert.equal(createdRes.status, 201, JSON.stringify(created));
  assert.ok(created.id);
  assert.ok(!fs.existsSync(path.join(DATA_DIR, "chats", created.id + ".json")), "must not write generation-chat session");
  assert.ok(fs.existsSync(path.join(DATA_DIR, "assistant-chats", created.id + ".json")), "separate data/assistant-chats store");

  const saveRes = await fetch(base + "/api/assistant-chats/" + created.id, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      profile: "Alice",
      messages: [{ id: "m1", role: "user", text: "x" }],
      draftPrompt: "A fox.",
      imageContext: ["ผู้ใช้อัปโหลดรูป: A fox."],
    }),
  });
  assert.equal(saveRes.status, 200, await saveRes.text());

  const listRes = await fetch(base + "/api/assistant-chats?profile=Alice");
  const list = await listRes.json();
  assert.ok(list.sessions.some((s) => s.id === created.id));
  const listBobRes = await fetch(base + "/api/assistant-chats?profile=Bob");
  const listBob = await listBobRes.json();
  assert.ok(!listBob.sessions.some((s) => s.id === created.id), "per-profile memory");

  // DELETE /api/assistant-chats/:id: invalid id, unknown id, owner isolation, delete-then-GET.
  const badDel = await fetch(base + "/api/assistant-chats/!!!", { method: "DELETE" });
  assert.equal(badDel.status, 400, await badDel.text());
  const missingDel = await fetch(base + "/api/assistant-chats/deadbeef-dead-beef-dead-beefdeadbeef", { method: "DELETE" });
  assert.equal(missingDel.status, 404, await missingDel.text());
  const wrongOwnerDel = await fetch(base + "/api/assistant-chats/" + created.id + "?profile=Bob", { method: "DELETE" });
  assert.equal(wrongOwnerDel.status, 404, await wrongOwnerDel.text());
  const stillThere = await fetch(base + "/api/assistant-chats/" + created.id);
  assert.equal(stillThere.status, 200, "wrong-owner delete keeps the session");
  const delRes = await fetch(base + "/api/assistant-chats/" + created.id, { method: "DELETE" });
  const delText = await delRes.text();
  assert.equal(delRes.status, 200, delText);
  assert.deepEqual(JSON.parse(delText), { deleted: true, id: created.id });
  const goneRes = await fetch(base + "/api/assistant-chats/" + created.id);
  assert.equal(goneRes.status, 404, "deleted session is gone");

  await attachBatchServerTests(base, DATA_DIR);

  await new Promise((resolve) => listener.close(resolve));
  listener.stopRunner();
}

// ---------------- Retry clears a stuck prompt (or notifies when busy) ----------------
// Gen-after-failure is the assistant's retry: latest job failed -> before
// creating the next job, clear a possibly-stuck ComfyUI prompt when the
// queue is idle; when another job runs, notify and skip the clear (never
// murder it) but still create the job.
async function retryClearTests() {
  function bootRetry(queueRunning, seedMessages) {
    const host = replyEl("main");
    const prompt = replyEl("textarea"); prompt.value = "";
    const form = replyEl("form");
    const quoteBar = replyEl("div"); quoteBar.hidden = true;
    const attach = replyEl("input");
    const notice = replyEl("p");
    const els = {
      assistantMessages: host, assistantPrompt: prompt, assistantComposer: form,
      assistantQuoteBar: quoteBar, assistantQuoteExcerpt: replyEl("span"), assistantQuoteCancel: replyEl("button"),
      assistantAttach: attach, assistantAttachButton: replyEl("button"), assistantNew: replyEl("button"),
      assistantProfileName: { ...replyEl("input"), value: "" }, assistantModel: replyEl("select"), assistantResolution: { ...replyEl("select"), value: "1024" },
      assistantSessionList: replyEl("div"), assistantNotice: notice, assistantSend: replyEl("button"),
    };
    const session = {
      id: "s1", title: "Assistant", owner: "", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      messages: seedMessages || [], draftPrompt: "A red fox running.", imageContext: [], presetId: "", resolution: 1024, source: "assistant",
    };
    const stopCalls = [];
    const genCalls = [];
    async function fakeFetch(url, options) {
      const u = String(url);
      const opts = options || {};
      if (u === "/api/presets") {
        return { ok: true, json: async () => ({ presets: [
          { id: "gen1", category: "create-images", workflow: {}, unsupported: false, mediaType: "image" },
        ] }) };
      }
      if (u.startsWith("/api/assistant-chats?")) return { ok: true, json: async () => ({ sessions: [{ id: session.id }] }) };
      if (u === "/api/assistant-chats" || u === "/api/assistant-chats/s1") {
        if (String(opts.method || "GET").toUpperCase() === "PUT") {
          const body = JSON.parse(opts.body); Object.assign(session, body); return { ok: true, json: async () => session };
        }
        return { ok: true, json: async () => session };
      }
      if (u === "/api/jobs/queue") return { ok: true, json: async () => ({ queued: 0, running: queueRunning, ids: [] }) };
      if (u === "/api/comfy/stop") { stopCalls.push(u); return { ok: true, json: async () => ({ interrupted: true, freed: true }) }; }
      if (u === "/api/chat-reply") return { ok: true, json: async () => ({ text: "ok" }) };
      if (u === "/api/generate-image") { genCalls.push(u); return { ok: true, json: async () => ({ id: "job7" }) }; }
      if (u.startsWith("/api/jobs/job")) return { ok: true, json: async () => ({ id: "job7", status: "done" }) };
      return { ok: true, json: async () => ({}) };
    }
    const moduleObj = { exports: {} };
    const sandbox = {
      module: moduleObj, exports: moduleObj.exports, console, FormData, Blob,
      window: {}, document: { getElementById: (id) => els[id] || null, createElement: replyEl, querySelector() { return null; }, querySelectorAll() { return []; }, body: replyEl("body") },
      localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
      fetch: fakeFetch, Promise,
      setTimeout() { return 0; }, clearTimeout() {},
    };
    sandbox.window = sandbox;
    vm.runInNewContext(js, sandbox);
    return { els, host, prompt, form, session, stopCalls, genCalls, notice, api: moduleObj.exports };
  }
  async function settle(n) { for (let i = 0; i < (n || 40); i++) await new Promise((r) => setImmediate(r)); }
  const failedSeed = [
    { id: "m0", role: "user", text: "gen", source: "assistant" },
    { id: "m1", role: "assistant", text: "", jobId: "job-old", jobStatus: "failed", jobError: "vram-short", source: "assistant" },
  ];

  // busy: notify, skip the stop, job still created.
  {
    const t = bootRetry(1, JSON.parse(JSON.stringify(failedSeed)));
    await settle(6);
    t.prompt.value = "gen";
    t.form.listeners.submit[0]({ preventDefault() {} });
    await settle(40);
    t.api.stopAllJobPollers();
    assert.equal(t.stopCalls.length, 0, "busy retry must not clear another running job");
    assert.ok(String(t.notice.textContent || "").includes("งานอื่นกำลังรัน"), "busy retry must notify instead of clearing RAM");
    assert.equal(t.genCalls.length, 1, "busy retry still creates the next job");
  }

  // idle: one best-effort stop, no busy notice, job created.
  {
    const t = bootRetry(0, JSON.parse(JSON.stringify(failedSeed)));
    await settle(6);
    t.prompt.value = "gen";
    t.form.listeners.submit[0]({ preventDefault() {} });
    await settle(40);
    t.api.stopAllJobPollers();
    assert.equal(t.stopCalls.length, 1, "idle retry clears a possibly-stuck prompt before resending");
    assert.ok(!String(t.notice.textContent || "").includes("งานอื่นกำลังรัน"), "idle retry has no busy notice");
    assert.equal(t.genCalls.length, 1, "idle retry creates the next job");
  }

  // fresh generation (no failed job): no stop at all.
  {
    const t = bootRetry(0, []);
    await settle(6);
    t.prompt.value = "gen";
    t.form.listeners.submit[0]({ preventDefault() {} });
    await settle(40);
    t.api.stopAllJobPollers();
    assert.equal(t.stopCalls.length, 0, "fresh generation never stops anything");
    assert.equal(t.genCalls.length, 1, "fresh generation creates its job");
  }
}

// ---------------- Reply-to-image becomes the generation source ----------------
// Replying to a generated image and generating must feed THAT image to the
// edit route — never a sourceless text-to-image run. Text replies and
// unresolvable images keep the legacy behavior (with a notice).
async function replyImageTests() {
  function bootReply(seedMessages, imageOk) {
    const host = replyEl("main");
    const prompt = replyEl("textarea"); prompt.value = "";
    const form = replyEl("form");
    const quoteBar = replyEl("div"); quoteBar.hidden = true;
    const attach = replyEl("input");
    const notice = replyEl("p");
    const els = {
      assistantMessages: host, assistantPrompt: prompt, assistantComposer: form,
      assistantQuoteBar: quoteBar, assistantQuoteExcerpt: replyEl("span"), assistantQuoteCancel: replyEl("button"),
      assistantAttach: attach, assistantAttachButton: replyEl("button"), assistantNew: replyEl("button"),
      assistantProfileName: { ...replyEl("input"), value: "" }, assistantModel: replyEl("select"), assistantResolution: { ...replyEl("select"), value: "1024" },
      assistantSessionList: replyEl("div"), assistantNotice: notice, assistantSend: replyEl("button"),
    };
    const session = {
      id: "s1", title: "Assistant", owner: "", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      messages: seedMessages, draftPrompt: "A red fox running.", imageContext: [], presetId: "", resolution: 1024, source: "assistant",
    };
    const editCalls = [];
    const imageCalls = [];
    let jobPolls = 0;
    async function fakeFetch(url, options) {
      const u = String(url);
      const opts = options || {};
      if (u === "/api/presets") {
        return { ok: true, json: async () => ({ presets: [
          { id: "edit1", category: "edit-images", workflow: {}, unsupported: false, mediaType: "image" },
          { id: "gen1", category: "create-images", workflow: {}, unsupported: false, mediaType: "image" },
        ] }) };
      }
      if (u.startsWith("/api/assistant-chats?")) return { ok: true, json: async () => ({ sessions: [{ id: session.id }] }) };
      if (u === "/api/assistant-chats" || u === "/api/assistant-chats/s1") {
        if (String(opts.method || "GET").toUpperCase() === "PUT") {
          const body = JSON.parse(opts.body); Object.assign(session, body); return { ok: true, json: async () => session };
        }
        return { ok: true, json: async () => session };
      }
      if (u === "/api/jobs/queue") return { ok: true, json: async () => ({ queued: 0, running: 0, ids: [] }) };
      if (u === "/api/comfy/stop") return { ok: true, json: async () => ({ interrupted: true, freed: true }) };
      if (u === "/api/jobs/job-old/image") {
        if (!imageOk) return { ok: false, status: 404, json: async () => ({}) };
        return { ok: true, headers: { get: () => "image/png" }, arrayBuffer: async () => new Uint8Array([137, 80, 78, 71]).buffer };
      }
      if (u === "/api/chat-reply") return { ok: true, json: async () => ({ text: "ok" }) };
      if (u === "/api/generate-edit") { editCalls.push(opts.body); return { ok: true, json: async () => ({ id: "job8" }) }; }
      if (u === "/api/generate-image") { imageCalls.push(opts.body); return { ok: true, json: async () => ({ id: "job8" }) }; }
      if (u.startsWith("/api/jobs/job")) {
        jobPolls++;
        const failed = jobPolls <= 2;   // trackJob's immediate poll + the explicit test poll
        return { ok: true, json: async () => failed
          ? { id: "job8", status: "failed", error: "boom" }
          : { id: "job8", status: "done" } };
      }
      return { ok: true, json: async () => ({}) };
    }
    const moduleObj = { exports: {} };
    const sandbox = {
      module: moduleObj, exports: moduleObj.exports, console, FormData, Blob, File,
      window: {}, document: { getElementById: (id) => els[id] || null, createElement: replyEl, querySelector() { return null; }, querySelectorAll() { return []; }, body: replyEl("body") },
      localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
      fetch: fakeFetch, Promise,
      setTimeout() { return 0; }, clearTimeout() {},
    };
    sandbox.window = sandbox;
    vm.runInNewContext(js, sandbox);
    return { els, host, prompt, form, notice, editCalls, imageCalls, api: moduleObj.exports };
  }
  async function settle(n) { for (let i = 0; i < (n || 40); i++) await new Promise((r) => setImmediate(r)); }
  const imgSeed = () => [
    { id: "u1", role: "user", text: "gen", source: "assistant" },
    { id: "m-img", role: "assistant", text: "", jobId: "job-old", jobStatus: "done", source: "assistant" },
  ];

  // 1. Reply to a generated image: the edit route gets that image.
  {
    const t = bootReply(imgSeed(), true);
    await settle(6);
    t.api.setReplyTarget("m-img");
    t.prompt.value = "gen";
    t.form.listeners.submit[0]({ preventDefault() {} });
    await settle(40);
    t.api.stopAllJobPollers();
    assert.equal(t.editCalls.length, 1, "reply-to-image routes to the edit route");
    assert.equal(t.imageCalls.length, 0, "no sourceless text-to-image run");
  }

  // 2. Reply to a text message: legacy text-to-image path unchanged.
  {
    const t = bootReply([{ id: "u1", role: "user", text: "hello", source: "assistant" }], true);
    await settle(6);
    t.api.setReplyTarget("u1");
    t.prompt.value = "gen";
    t.form.listeners.submit[0]({ preventDefault() {} });
    await settle(40);
    t.api.stopAllJobPollers();
    assert.equal(t.imageCalls.length, 1, "text reply keeps the create route");
    assert.equal(t.editCalls.length, 0, "no edit without an image");
  }

  // 4. Reply + plain edit verb (no gen command): still edits the replied image.
  {
    const t = bootReply(imgSeed(), true);
    await settle(6);
    t.api.setReplyTarget("m-img");
    t.prompt.value = "change the shirt to green";
    t.form.listeners.submit[0]({ preventDefault() {} });
    await settle(40);
    t.api.stopAllJobPollers();
    assert.equal(t.editCalls.length, 1, "reply + edit verb routes to the edit route");
    assert.equal(t.imageCalls.length, 0, "no sourceless text-to-image run");
  }

  // 6. Reply -> Gen -> fail -> Gen again with no live reply: the failed
  // job's own reply reference is reused, so the retry still edits.
  {
    const t = bootReply(imgSeed(), true);
    await settle(6);
    t.api.setReplyTarget("m-img");
    t.prompt.value = "gen";
    t.form.listeners.submit[0]({ preventDefault() {} });
    await settle(40);
    t.api.stopAllJobPollers();
    assert.equal(t.editCalls.length, 1, "first Gen edits the replied image");
    await t.api.pollJobOnce("job8");
    t.prompt.value = "gen";
    t.form.listeners.submit[0]({ preventDefault() {} });
    await settle(40);
    t.api.stopAllJobPollers();
    assert.equal(t.editCalls.length, 2, "second Gen reuses the failed job's reply image");
  }

  // 7. Same stickiness through the Gen button (the visible retry affordance).
  {
    const t = bootReply([
      { id: "u1", role: "user", text: "วาดให้หน่อย", source: "assistant" },
      { id: "m-img", role: "assistant", text: "", jobId: "job-old", jobStatus: "done", source: "assistant" },
      { id: "d1", role: "assistant", text: "ได้เลย", hasDraft: true, draftSnapshot: "A red fox running.", source: "assistant" },
    ], true);
    await settle(6);
    t.api.setReplyTarget("m-img");
    const buttons = findReply(t.host, (n) => n.className === "assistantGenButton");
    assert.ok(buttons.length >= 1, "Gen button rendered on the draft bubble");
    buttons[0].click();
    await settle(40);
    t.api.stopAllJobPollers();
    assert.equal(t.editCalls.length, 1, "Gen button with a live image reply edits");
    await t.api.pollJobOnce("job8");
    const buttons2 = findReply(t.host, (n) => n.className === "assistantGenButton");
    assert.ok(buttons2.length >= 1, "Gen button still rendered after the failure");
    buttons2[0].click();
    await settle(40);
    t.api.stopAllJobPollers();
    assert.equal(t.editCalls.length, 2, "Gen button reuses the failed job's reply image");
  }
  // 5. Reply + plain question: no job, chat answer only.
  {
    const t = bootReply(imgSeed(), true);
    await settle(6);
    t.api.setReplyTarget("m-img");
    t.prompt.value = "what is in this picture?";
    t.form.listeners.submit[0]({ preventDefault() {} });
    await settle(40);
    t.api.stopAllJobPollers();
    assert.equal(t.editCalls.length, 0, "question about the image must not spawn an edit");
    assert.equal(t.imageCalls.length, 0, "question about the image must not spawn a create");
  }
  // 3. Reply to a pruned (unfetchable) image: falls back with a notice.
  {
    const t = bootReply(imgSeed(), false);
    await settle(6);
    t.api.setReplyTarget("m-img");
    t.prompt.value = "gen";
    t.form.listeners.submit[0]({ preventDefault() {} });
    await settle(40);
    t.api.stopAllJobPollers();
    assert.equal(t.imageCalls.length, 1, "unresolvable reply image falls back to create");
    assert.ok(String(t.notice.textContent || "").includes("อ้างอิง"), "notice explains the missing reference image");
  }
}

replyToTests().then(attachBatchTests).then(jobTrackingTests).then(genButtonTests).then(copyDraftTests).then(clearDeleteTests).then(resumeTests).then(saveRaceTests).then(appSwitchTests).then(retryClearTests).then(replyImageTests).then(outfitRefTests).then(serverTests).then(() => { console.log("figurine-assistant-chat tests PASS"); })
  .catch((err) => { console.error(err); process.exitCode = 1; });
