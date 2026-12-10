// tests/assistant-progress.test.js — generation progress parity with /chat:
// determinate <progress> bar + %/step label + queue position + cancel.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(ROOT, "public", "assistant.html"), "utf8");
const js = fs.readFileSync(path.join(ROOT, "public", "assistant.js"), "utf8");
const css = fs.readFileSync(path.join(ROOT, "public", "assistant.css"), "utf8");

new Function(js); // must parse

// 1. Styles for the chat-like progress UI exist.
assert.ok(css.includes("assistantProgressBar"), "progress bar style like chat");
assert.ok(css.includes("assistantProgressWrap"), "progress wrap style like chat");
assert.ok(css.includes("assistantProgressLabel"), "progress label style like chat");
assert.ok(css.includes("assistantCancelJob"), "cancel button style like chat");

// 2. Cancel entry point is exposed like chat's cancelJob.
{
  const moduleObj = { exports: {} };
  const s = { module: moduleObj, exports: moduleObj.exports, console, FormData, Blob, window: null, document: null };
  vm.runInNewContext(js, s);
  const A = moduleObj.exports;
  assert.equal(typeof A.cancelAssistantJob, "function", "assistant exposes cancelAssistantJob like chat cancelJob");
}

function replyEl(tag) {
  const el = {
    tagName: String(tag || "div").toUpperCase(),
    children: [], listeners: {}, attributes: {}, style: {}, className: "", textContent: "", value: "", hidden: false, type: "",
    max: undefined,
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

function bootWithMessage(message, jobStub) {
  const host = replyEl("main");
  const prompt = replyEl("textarea"); prompt.value = "";
  const form = replyEl("form");
  const sessionList = replyEl("div");
  const notice = replyEl("p");
  const seed = Object.assign({ id: "m1", role: "assistant", createdAt: Date.now() }, message);
  const session = {
    id: "s1", title: "One", owner: "", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
    messages: [seed],
    draftPrompt: "", imageContext: [], presetId: "", resolution: 1024, source: "assistant",
  };
  const calls = [];
  // Default job stub echoes the message's own state (stable server);
  // a test may override it (e.g. server reports fresh pct).
  const stubFor = () => {
    if (jobStub) return jobStub;
    const m = session.messages.find((x) => String(x.jobId) === "j1") || seed;
    const out = { id: "j1", status: String(m.jobStatus || "running") };
    if (m.jobProgressPct != null) out.progressPct = m.jobProgressPct;
    if (m.jobPosition != null) out.queue = { position: m.jobPosition };
    else out.queue = {};
    return out;
  };
  async function fakeFetch(url, options) {
    const u = String(url);
    const opts = options || {};
    calls.push({ url: u, method: String(opts.method || "GET").toUpperCase() });
    if (u === "/api/presets") return { ok: true, json: async () => ({ presets: [] }) };
    if (u.startsWith("/api/assistant-chats?")) return { ok: true, json: async () => ({ sessions: [{ id: "s1", title: "One" }] }) };
    if (u === "/api/assistant-chats/s1") return { ok: true, json: async () => session };
    if (u.startsWith("/api/jobs/") && u.endsWith("/cancel")) return { ok: true, json: async () => ({ id: "j1", status: "failed", error: "ยกเลิกโดยผู้ใช้" }) };
    if (u === "/api/jobs/j1") return { ok: true, json: async () => stubFor() };
    // Another job is sampling on the shared backend: global step progress
    // must never leak onto another job's bubble (queued or otherwise).
    if (u === "/api/comfy/progress") return { ok: true, json: async () => ({ value: 20, max: 25, pct: 80 }) };
    return { ok: true, json: async () => ({}) };
  }
  const els = {
    assistantMessages: host, assistantPrompt: prompt, assistantComposer: form,
    assistantQuoteBar: replyEl("div"), assistantQuoteExcerpt: replyEl("span"), assistantQuoteCancel: replyEl("button"),
    assistantAttach: replyEl("input"), assistantAttachButton: replyEl("button"), assistantNew: replyEl("button"),
    assistantClear: replyEl("button"), assistantClearTop: replyEl("button"),
    assistantProfileName: { ...replyEl("input"), value: "" }, assistantModel: replyEl("select"), assistantResolution: { ...replyEl("select"), value: "1024" },
    assistantSessionList: sessionList, assistantNotice: notice, assistantSend: replyEl("button"),
    assistantApp: replyEl("div"), assistantSidebarToggle: replyEl("button"), assistantSidebarBackdrop: replyEl("div"),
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
  return { els, host, calls, session, api: moduleObj.exports };
}

async function progressTests() {
  // 3. Running job with numeric pct renders a determinate bar + % label (chat parity).
  {
    const t = bootWithMessage({ jobId: "j1", jobStatus: "running", jobProgressPct: 42, jobProgress: "ขั้นที่ 3/8 (42%) · รอมาแล้ว 5 วิ" });
    await settle(30);
    const bars = findAll(t.host, (n) => hasClass(n, "assistantProgressBar"));
    assert.equal(bars.length, 1, "running job shows one progress bar like chat");
    assert.equal(Number(bars[0].value), 42, "bar value matches pct");
    const labels = findAll(t.host, (n) => hasClass(n, "assistantProgressLabel"));
    assert.ok(labels.some((l) => String(l.textContent).includes("42%")), "label shows pct like chat: " + labels.map((l) => l.textContent).join("|"));
    t.api.stopAllJobPollers();
  }

  // 4. Running job without pct renders an indeterminate bar (no value), never NaN.
  {
    const t = bootWithMessage({ jobId: "j1", jobStatus: "running", jobProgress: "กำลังโหลดโมเดล... รอมาแล้ว 12 วิ" });
    await settle(30);
    const bars = findAll(t.host, (n) => hasClass(n, "assistantProgressBar"));
    assert.equal(bars.length, 1, "indeterminate bar still shown");
    assert.ok(bars[0].value === "" || bars[0].value == null || Number.isNaN(Number(bars[0].value)) === false && bars[0].attributes.value === undefined, "bar has no determinate value");
    const texts = findAll(t.host, (n) => hasClass(n, "assistantProgressLabel")).map((l) => String(l.textContent));
    assert.ok(!texts.some((x) => x.includes("NaN")), "progress never renders NaN");
    t.api.stopAllJobPollers();
  }

  // 5. Queued job with position shows queue order like chat ("ลำดับที่ N").
  {
    const t = bootWithMessage({ jobId: "j1", jobStatus: "queued", jobPosition: 3 });
    await settle(30);
    const labels = findAll(t.host, (n) => hasClass(n, "assistantProgressLabel") || hasClass(n, "assistantJobStatus"));
    assert.ok(labels.some((l) => String(l.textContent).includes("ลำดับที่ 3")), "queue position shown like chat: " + labels.map((l) => l.textContent).join("|"));
    t.api.stopAllJobPollers();
  }

  // 6. Unsettled job shows a cancel button that hits the cancel endpoint.
  {
    const t = bootWithMessage({ jobId: "j1", jobStatus: "running", jobProgressPct: 10, jobProgress: "กำลังทำ… 10%" });
    await settle(30);
    const cancels = findAll(t.host, (n) => hasClass(n, "assistantCancelJob"));
    assert.equal(cancels.length, 1, "unsettled job has a cancel button like chat");
    cancels[0].click();
    await settle(20);
    assert.ok(t.calls.some((c) => c.url === "/api/jobs/j1/cancel" && c.method === "POST"), "cancel hits POST /api/jobs/:id/cancel");
    t.api.stopAllJobPollers();
  }

  // 8. A queued job never mirrors the running job's global step progress:
  // its label keeps the queue order and no determinate pct is stored.
  {
    const t = bootWithMessage({ jobId: "j1", jobStatus: "queued", jobPosition: 2, createdAt: Date.now() });
    await settle(30);
    await t.api.refreshAssistantProgress("m1");
    await settle(10);
    const msg = t.session.messages.find((m) => String(m.jobId) === "j1");
    assert.ok(!String(msg.jobProgress || "").includes("ขั้นที่"), "queued keeps queue text, got: " + msg.jobProgress);
    assert.equal(msg.jobProgressPct, undefined, "no global pct stored on a queued job");
    const labels = findAll(t.host, (n) => hasClass(n, "assistantProgressLabel")).map((l) => String(l.textContent));
    assert.ok(labels.some((x) => x.includes("ลำดับที่ 2")), "queue order still shown: " + labels.join("|"));
    assert.ok(!labels.some((x) => x.includes("20/25") || x.includes("80%")), "no foreign numbers: " + labels.join("|"));
    t.api.stopAllJobPollers();
  }
  // 7. Polling a running job stores the numeric pct (feeds the bar on next render).
  {
    const t = bootWithMessage(
      { jobId: "j1", jobStatus: "running", createdAt: Date.now() },
      { id: "j1", status: "running", progressPct: 42, queue: {} },
    );
    await settle(30);
    await t.api.pollJobOnce("j1");
    await settle(20);
    const msg = t.session.messages.find((m) => String(m.jobId) === "j1");
    assert.equal(Number(msg.jobProgressPct), 42, "poll stores numeric pct from /api/jobs");
    t.api.stopAllJobPollers();
  }
}

progressTests().then(
  () => console.log("figurine-assistant-progress tests PASS"),
  (err) => { console.error(err); process.exit(1); },
);
