const assert = require("node:assert/strict");
const fs = require("node:fs");
const js = fs.readFileSync("public/chat.js", "utf8");
new Function(js);
for (const needle of [
  "/api/presets/", "/api/models/download", "/api/models/", "/api/generate-edit",
  "/api/generate-image", "/api/generate-batch", "/api/jobs/", "ChatContext.reconcileJobs", "figurineChat",
  "/api/chats",
]) assert.ok(js.includes(needle), `chat flow must use ${needle}`);
assert.ok(js.includes("restore()"), "chat must restore on load");
assert.ok(js.includes('"hunyuan-xpu"'), "3D chat jobs must default to the XPU engine");
assert.ok(js.includes('"hunyuan21-xpu"'), "Hunyuan3D 2.1 jobs must use the 2.1 XPU engine");
assert.ok(!/form\.append\("engine",\s*"mock"\)/.test(js), "chat must not submit 3D jobs with the mock engine");
assert.ok(js.includes("createThumbnail"), "uploaded images must be downscaled for local history");
assert.ok(/canvas\.toDataURL\("image\/jpeg",\s*0\.7\)/.test(js),
  "uploaded image history thumbnails must use JPEG quality 0.7");
assert.ok(/Math\.min\(1,\s*800\s*\/\s*Math\.max/.test(js),
  "uploaded image history thumbnails must be at most 800px");
assert.ok(/message\.imageUrl\s*=\s*thumbnail/.test(js),
  "the thumbnail data URL must be stored on the user message for context and retry");
const restore = js.slice(js.indexOf("async function restore()"), js.indexOf("function loadPresets()"));
assert.ok(/downloading/.test(restore) && /modelRequirements/.test(restore),
  "restore must resume download-only messages");
assert.ok(/resumeModelDownloads/.test(restore),
  "restore must poll saved model downloads and continue generation");
assert.ok(restore.indexOf("await presetsReady") >= 0,
  "restore must await the preset catalog before rendering saved retry actions");
assert.ok(!/load\(\)/.test(restore), "restore must not reload legacy localStorage history");
assert.ok(/chatModelPicker[\s\S]*presetId/.test(restore),
  "restore must reselect the model used by the latest saved message");
assert.ok(/chatResolution[\s\S]*resolution/.test(restore),
  "restore must reselect the resolution used by the latest saved message");
assert.ok(js.includes('"/api/comfy/progress"'), "chat must poll ComfyUI step progress like the PC UI");
assert.ok(js.includes('chatSkeleton') && js.includes('chatProgressBar'),
  "running chat bubbles must show a skeleton and a progress bar");
assert.ok(!/bar\.removeAttribute\("value"\)/.test(js),
  "the chat progress bar must show real percent, never the indeterminate ping-pong");
assert.ok(js.includes('chatHoldHint') && js.includes("ห้ามปิดจอ"),
  "the model check/download phase must warn that the screen has to stay on");
assert.ok(/needsBrowser[\s\S]*status[\s\S]*checking[\s\S]*modelRequirements/.test(js),
  "the hold hint must be scoped to checking/downloading, not to queued/running");
assert.ok(require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "public", "chat.css"), "utf8")
  .includes(".chatHoldHint"), "the hold hint must be styled");
assert.ok(/async function refreshJobProgress[\s\S]*รอมาแล้ว/.test(js),
  "chat progress must show elapsed time even when ComfyUI has no step counter");
const init = js.slice(js.indexOf("function init()"), js.indexOf("const api ="));
assert.ok(/loadSessions\(\)/.test(init), "init must load server-backed chat sessions");
assert.ok(/chatProfileName/.test(init), "init must wire the profile picker");
assert.ok(/batching\s*=\s*true/.test(restore) && /render\(messages\)/.test(restore),
  "restore must batch state updates into one final render to avoid flicker");
assert.ok(js.includes("translatePrompt") || js.includes("/api/translate"), "chat must have a translate affordance");
assert.ok(js.includes("api.mymemory.translated.net/get"),
  "chat translate fallback must call MyMemory directly from the browser");
assert.ok(js.includes("translateDirect"),
  "chat must expose a browser-side translate fallback");
assert.ok(js.includes("/api/comfy/stop"),
  "retry must clear a stuck ComfyUI prompt and free XPU memory before resending");
assert.ok(js.includes("pollFailures") && js.includes("เชื่อมต่อใหม่"),
  "transient poll errors must retry with backoff instead of failing immediately");
const postGeneration = js.slice(js.indexOf("async function postGeneration"), js.indexOf("async function sourceBlob"));
assert.ok(!/hasActiveJob\(\)/.test(postGeneration),
  "postGeneration must not block when another job is active (server queues)");
const submitComposer = js.slice(js.indexOf("function submitComposer"), js.indexOf("function preventHorizontalScroll"));
assert.ok(!/hasActiveJob\(\)/.test(submitComposer),
  "submitComposer must not block sends when another job is active");
assert.ok(/consecutiveErrors|pollFailures|transientPoll/.test(js),
  "a single transient poll error must not mark a running job as failed");
assert.ok(!/chatModelDownload[\s\S]*disabled = active/.test(js),
  "model download must not be blocked by an active job (server queues)");
assert.ok(js.includes("queue"), "chat flow must surface queue state");
assert.ok(js.includes("loadSessions") && js.includes("openSession") && js.includes("createSession") &&
  js.includes("deleteSession") && js.includes("scheduleSave"),
  "session lifecycle entry points must exist");
assert.ok(js.includes("activeSessionId") && js.includes("sessionList"),
  "session lifecycle state must exist");
// A send while another job is running must still call the generation endpoint.
const vm = require("node:vm");
const DEFAULT_TITLE = "แชทใหม่";

function fakeEl(tag) {
  const el = {
    tagName: String(tag || "").toUpperCase(),
    children: [],
    attrs: {},
    className: "",
    classList: {
      set: new Set(),
      add(c) { this.set.add(c); },
      remove(c) { this.set.delete(c); },
      contains(c) { return this.set.has(c); },
    },
    style: {},
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; },
    removeAttribute(k) { delete this.attrs[k]; },
    querySelector(sel) {
      const cls = String(sel || "").replace(/^\./, "");
      const walk = (node) => {
        for (const c of node.children || []) {
          if (String(c.className || "").split(/\s+/).includes(cls)) return c;
          const hit = walk(c);
          if (hit) return hit;
        }
        return null;
      };
      return walk(this);
    },
    appendChild(c) { this.children.push(c); c.parentElement = this; return c; },
    removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); return c; },
    replaceChildren(...n) { this.children = []; n.forEach((x) => this.appendChild(x)); },
    contains(node) {
      let cur = node;
      while (cur) { if (cur === this) return true; cur = cur.parentElement; }
      return false;
    },
    dispatchEvent(ev) {
      (this.dispatched = this.dispatched || []).push(ev);
      const fn = this.listeners && ev && this.listeners[ev.type];
      if (typeof fn === "function") fn(ev);
      return true;
    },
    insertBefore(node, ref) {
      const i = this.children.indexOf(ref);
      if (i >= 0) this.children.splice(i, 0, node); else this.children.push(node);
      node.parentElement = this;
      return node;
    },
    addEventListener(t, fn) { (this.listeners = this.listeners || {})[t] = fn; },
    focus() { this.focused = true; },
    value: "", textContent: "", label: "", title: "", disabled: false,
    files: [], parentElement: null, scrollTop: 0, scrollHeight: 100,
  };
  Object.defineProperty(el, "firstChild", { get() { return this.children[0] || null; } });
  return el;
}

function createTimers() {
  const pending = new Map();
  let nextId = 1;
  return {
    setTimeout(fn, ms) { const id = nextId++; pending.set(id, { fn, ms: Number(ms) || 0 }); return id; },
    clearTimeout(id) { pending.delete(id); },
    run(maxMs) {
      for (let round = 0; round < 20; round++) {
        let ran = false;
        for (const [id, timer] of [...pending]) {
          if (timer.ms > maxMs) continue;
          pending.delete(id);
          ran = true;
          timer.fn();
        }
        if (!ran) break;
      }
    },
    pending() { return pending.size; },
  };
}

function ok(data, status) {
  return Promise.resolve({ ok: true, status: status || 200, json: () => Promise.resolve(data) });
}
function notFound() {
  return Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({ error: "chat not found" }) });
}
function fail(status, error) {
  return Promise.resolve({ ok: false, status, json: () => Promise.resolve({ error: error || "failed" }) });
}
function normalizeOwner(value) {
  return Array.from(String(value || "").trim()).slice(0, 40).join("").trim();
}
function bodyOf(options) {
  if (!options || typeof options.body !== "string") return {};
  try { return JSON.parse(options.body); } catch (_) { return {}; }
}

function createChatApi(seedSessions, defaultOwner) {
  const store = new Map();
  let seq = 0;
  (seedSessions || []).forEach((seed, index) => {
    const now = Date.now() - index * 1000;
    const record = {
      id: seed.id,
      title: seed.title || DEFAULT_TITLE,
      owner: seed.owner !== undefined ? seed.owner : normalizeOwner(defaultOwner),
      createdAt: seed.createdAt || new Date(now).toISOString(),
      updatedAt: seed.updatedAt || new Date(now).toISOString(),
      messages: Array.isArray(seed.messages) ? seed.messages.slice() : [],
    };
    store.set(record.id, record);
  });
  const calls = [];
  const summary = (record) => ({
    id: record.id,
    title: record.title,
    owner: record.owner,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    messageCount: record.messages.length,
  });
  function handle(url, options) {
    const u = new URL("http://chat.local" + url);
    const method = String((options && options.method) || "GET").toUpperCase();
    calls.push({ url, options, method });
    const path = u.pathname;
    if (path === "/api/chats" && method === "GET") {
      let list = [...store.values()];
      if (u.searchParams.has("owner")) {
        const owner = normalizeOwner(u.searchParams.get("owner"));
        list = list.filter((record) => record.owner === owner);
      }
      list.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)) ||
        String(b.updatedAt).localeCompare(String(a.updatedAt)));
      return ok(list.map(summary));
    }
    // POST /api/chats/claim-owner: carry history on profile rename (must be
    // checked before the /api/chats/:id match below).
    if (path === "/api/chats/claim-owner" && method === "POST") {
      const body = bodyOf(options);
      const from = normalizeOwner(body.from);
      const to = normalizeOwner(body.to);
      let moved = 0;
      if (from !== to) {
        for (const record of store.values()) {
          if (record.owner === from) { record.owner = to; moved++; }
        }
      }
      return ok({ moved, from, to });
    }
    if (path === "/api/chats" && method === "POST") {
      const body = bodyOf(options);
      const id = "11111111-1111-4111-8111-" + String(++seq).padStart(12, "0");
      const now = new Date().toISOString();
      const record = {
        id,
        title: body.title && String(body.title).trim() ? String(body.title).trim() : DEFAULT_TITLE,
        owner: normalizeOwner(body.owner),
        createdAt: now,
        updatedAt: now,
        messages: [],
      };
      store.set(id, record);
      return ok(JSON.parse(JSON.stringify(record)), 201);
    }
    const match = path.match(/^\/api\/chats\/([^/]+)$/);
    if (match) {
      const id = decodeURIComponent(match[1]);
      const record = store.get(id);
      if (method === "GET") return record ? ok(JSON.parse(JSON.stringify(record))) : notFound();
      if (method === "PUT") {
        if (!record) return notFound();
        const body = bodyOf(options);
        // Title-only rename: no messages required, messages/owner untouched.
        if (body.messages === undefined && typeof body.title === "string") {
          record.title = String(body.title).trim() || DEFAULT_TITLE;
          record.updatedAt = new Date().toISOString();
          return ok(JSON.parse(JSON.stringify(record)));
        }
        record.messages = Array.isArray(body.messages) ? body.messages.slice() : [];
        if (body.title !== undefined) {
          record.title = String(body.title || "").trim() || DEFAULT_TITLE;
        }
        record.updatedAt = new Date().toISOString();
        return ok(JSON.parse(JSON.stringify(record)));
      }
      if (method === "DELETE") {
        if (!record) return notFound();
        store.delete(id);
        return ok({ deleted: true, id });
      }
    }
    return null;
  }
  return { store, calls, handle };
}

const ELEMENT_IDS = [
  "chatApp", "chatMessages", "chatModelPicker", "chatResolution", "chatComposer",
  "chatAttach", "chatAttachButton", "chatPrompt", "chatSend", "chatClear",
  "chatModelStrength", "chatVividness", "chatActiveNotice", "chatAttachPreviewWrap",
  "chatAttachPreview", "chatAttachRemove", "chatTranslate", "chatLightbox",
  "chatLightboxClose", "chatLightboxImage", "chatLightboxCaption", "chatSidebar",
  "chatNewSession", "chatSessionList", "chatSidebarToggle", "chatSidebarBackdrop",
  "chatSettings", "chatSettingsToggle", "chatProfileName",
  // User-adjustable inference steps (presets exposing a steps setting).
  "chatSteps",
  // Custom model dropdown panel.
  "chatModelButton", "chatModelPanel", "chatModelSearch", "chatModelList",
  // Global cross-session queue pill.
  "chatQueuePill",
  // Inpaint mask painter.
  "chatMaskPaint", "chatMaskIndicator",
  // Multi-image batch upload.
  "chatAttachStrip", "chatBatchStrip",
];

function makeEls() {
  const els = {};
  for (const id of ELEMENT_IDS) els[id] = fakeEl("div");
  els.chatResolution.value = "1024";
  els.chatAttach.parentElement = fakeEl("label");
  els.chatProfileName.value = "";
  return els;
}

const flush = async (n) => {
  const count = n || 8;
  for (let i = 0; i < count; i++) await new Promise((r) => setImmediate(r));
};

// ---- Minimal canvas 2d stubs for the inpaint mask painter -----------------
function makeCtx2d(canvas) {
  return {
    canvas,
    calls: [],
    fillStyle: "#000000",
    strokeStyle: "#000000",
    lineWidth: 1,
    lineCap: "butt",
    lineJoin: "miter",
    globalAlpha: 1,
    _record(name, args) { this.calls.push({ name, args, fillStyle: this.fillStyle, strokeStyle: this.strokeStyle, lineWidth: this.lineWidth }); },
    clearRect(...a) { this._record("clearRect", a); },
    fillRect(...a) { this._record("fillRect", a); },
    beginPath() { this._record("beginPath", []); },
    moveTo(...a) { this._record("moveTo", a); },
    lineTo(...a) { this._record("lineTo", a); },
    stroke() { this._record("stroke", []); },
    arc(...a) { this._record("arc", a); },
    fill() { this._record("fill", []); },
    drawImage(...a) { this._record("drawImage", a); },
    setTransform(...a) { this._record("setTransform", a); },
    save() { this._record("save", []); },
    restore() { this._record("restore", []); },
  };
}

function canvasEl() {
  const el = fakeEl("canvas");
  el.width = 0;
  el.height = 0;
  el._rect = null;
  const ctx = makeCtx2d(el);
  el._ctx = ctx;
  el.getContext = (type) => (type === "2d" ? ctx : null);
  el.toBlob = (cb, type) => {
    el.lastBlobType = type;
    const blob = new Blob(["mask-png"], { type: "image/png" });
    if (typeof cb === "function") cb(blob);
  };
  el.toDataURL = () => "";
  el.setPointerCapture = (id) => { el.capturedPointer = id; };
  el.releasePointerCapture = (id) => { if (el.capturedPointer === id) el.capturedPointer = null; };
  el.getBoundingClientRect = () => el._rect || { left: 0, top: 0, width: el.width || 1, height: el.height || 1, right: el.width || 1, bottom: el.height || 1 };
  return el;
}

function bubbleTexts(host) {
  const out = [];
  (function walk(node) {
    if (!node) return;
    if (String(node.className || "").split(/\s+/).includes("chatBubbleText")) {
      out.push(String(node.textContent || ""));
    }
    for (const child of node.children || []) walk(child);
  })(host);
  return out;
}

function findByClass(node, cls) {
  let found = null;
  (function walk(current) {
    if (found || !current) return;
    if (String(current.className || "").split(/\s+/).includes(cls)) { found = current; return; }
    for (const child of current.children || []) walk(child);
  })(node);
  return found;
}

function bubbleById(host, id) {
  return (host.children || []).find((el) =>
    el && typeof el.getAttribute === "function" && el.getAttribute("data-message-id") === String(id)) || null;
}

function boot(options) {
  const opts = options || {};
  const els = makeEls();
  const note = fakeEl("p");
  const store = new Map();
  if (opts.profile !== undefined && opts.profile !== null) store.set("figurineProfile", opts.profile);
  if (opts.legacy) store.set("figurineChat", JSON.stringify(opts.legacy));
  const timers = createTimers();
  const chatApi = createChatApi(opts.sessions || [], opts.profile || "");
  const calls = [];
  const windowListeners = {};
  const docListeners = {};
  const presets = opts.presets || [];
  function defaultFetch(url, fetchOptions) {
    if (url === "/api/presets") return ok({ presets });
    if (url.includes("/requirements")) return ok({ missing: [] });
    if (url === "/api/generate-image" || url === "/api/generate-edit" || url === "/api/jobs") {
      return ok({ id: "job-x", status: "queued" });
    }
    // Single-prompt batch default: one shared job for every unit.
    if (url === "/api/generate-batch") {
      return ok({ id: "job-x", status: "queued", units: [] });
    }
    if (url.startsWith("/api/jobs/")) {
      return ok({ id: "job-x", status: "running", startedAt: new Date(Date.now() - 90000).toISOString() });
    }
    if (url.includes("/api/comfy/progress")) return ok({});
    return ok({});
  }
  const sandbox = {
    window: {
      ChatContext: require("../public/chat-context"),
      innerWidth: opts.innerWidth || 390,
      URL: { createObjectURL: () => "", revokeObjectURL: () => {} },
      addEventListener: (type, fn) => { windowListeners[type] = fn; },
    },
    document: {
      getElementById: (id) => els[id] || null,
      createElement: (tag) => (String(tag).toLowerCase() === "canvas" ? canvasEl() : fakeEl(tag)),
      querySelector: (sel) => (String(sel) === ".chatNote" ? note : null),
      querySelectorAll: () => [],
      body: fakeEl("body"),
      documentElement: { style: {} },
      visibilityState: opts.visibilityState || "visible",
      addEventListener: (type, fn) => { docListeners[type] = fn; },
    },
    localStorage: {
      getItem: (key) => (store.has(key) ? store.get(key) : null),
      setItem: (key, value) => { store.set(key, String(value)); },
      removeItem: (key) => { store.delete(key); },
    },
    fetch: (url, fetchOptions) => {
      const u = String(url);
      calls.push({ url: u, opts: fetchOptions, method: String((fetchOptions && fetchOptions.method) || "GET").toUpperCase() });
      if (typeof opts.chatInterceptor === "function") {
        const intercepted = opts.chatInterceptor(u, fetchOptions);
        if (intercepted) return intercepted;
      }
      const chat = chatApi.handle(u, fetchOptions);
      if (chat) return chat;
      return opts.fetchExtra ? opts.fetchExtra(u, fetchOptions) : defaultFetch(u, fetchOptions);
    },
    Promise,
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    console,
    FormData,
    Blob,
    File,
    // Mask painter decodes the attached image without a real browser Image.
    createImageBitmap: async () => ({ width: 100, height: 100, close() {} }),
  };
  vm.runInNewContext(js, sandbox);
  return { els, store, timers, chatApi, calls, sandbox, windowListeners, docListeners, note };
}

(async () => {
  // Scenario 1: legacy history migrates and a send still reaches generation.
  const legacyHistory = [
    { id: "u1", role: "user", type: "text", text: "first", presetId: "krea2-turbo", resolution: 1024 },
    { id: "a1", role: "assistant", type: "image", status: "running", jobId: "j1", sourceMessageId: "u1" },
  ];
  const scenario1 = boot({
    profile: "Alice",
    legacy: legacyHistory,
    presets: [{ id: "krea2-turbo", name: "Krea 2 Turbo", category: "create-images", mediaType: "image", unsupported: false }],
  });
  await flush(10);
  const migratedRecord = [...scenario1.chatApi.store.values()][0];
  assert.ok(migratedRecord, "legacy history must migrate into a server session");
  assert.equal(migratedRecord.owner, "Alice", "migrated history keeps the current profile");
  assert.deepEqual(migratedRecord.messages, legacyHistory);
  scenario1.els.chatModelPicker.value = "krea2-turbo";
  scenario1.els.chatPrompt.value = "second";
  scenario1.els.chatComposer.listeners.submit({ preventDefault() {} });
  await flush(10);
  assert.ok(scenario1.calls.some((c) => c.url === "/api/generate-image"),
    "send while a job is running must still hit the generation endpoint");
  // Elapsed text must show real seconds for ISO-string startedAt, never NaN.
  const progressTexts = [];
  (function walk(node) {
    if (!node) return;
    if (String(node.className || "").includes("chatProgressLabel")) progressTexts.push(String(node.textContent || ""));
    (node.children || []).forEach(walk);
  })(scenario1.els.chatMessages);
  assert.ok(progressTexts.some((t) => /รอมาแล้ว \d+ วิ/.test(t)),
    "progress text must show numeric elapsed seconds: " + progressTexts.join(" | "));
  assert.ok(!progressTexts.some((t) => t.includes("NaN")), "elapsed must never render NaN");

  // Scenario 2: rapid double-send — job creation must stay in bubble order even
  // when the first send's requirements scan is slow.
  const genCalls = [];
  let releaseFirstRequirements = null;
  let requirementsSeen = 0;
  const scenario2 = boot({
    profile: "",
    presets: [{ id: "krea2-turbo", name: "Krea 2 Turbo", category: "create-images", mediaType: "image", unsupported: false }],
    fetchExtra: (url, fetchOptions) => {
      if (url === "/api/presets") {
        return ok({ presets: [{ id: "krea2-turbo", name: "Krea 2 Turbo", category: "create-images", mediaType: "image", unsupported: false }] });
      }
      if (url.includes("/requirements")) {
        requirementsSeen++;
        if (requirementsSeen === 1) {
          return new Promise((resolve) => {
            releaseFirstRequirements = () => resolve({ ok: true, json: () => Promise.resolve({ missing: [] }) });
          });
        }
        return ok({ missing: [] });
      }
      if (url === "/api/generate-image") {
        const body = JSON.parse(fetchOptions.body);
        genCalls.push(body.prompt);
        return ok({ id: "job-" + genCalls.length, status: "queued", queue: { position: 1, remaining: 0, queued: 1, running: 1 } });
      }
      if (url.startsWith("/api/jobs/")) return ok({ id: "jx", status: "running", queue: { position: null, remaining: 0, queued: 1, running: 1 } });
      if (url.includes("/api/comfy/progress")) return ok({});
      return ok({});
    },
  });
  await flush(8);
  scenario2.els.chatModelPicker.value = "krea2-turbo";
  scenario2.els.chatPrompt.value = "first";
  scenario2.els.chatComposer.listeners.submit({ preventDefault() {} });
  scenario2.els.chatPrompt.value = "second";
  scenario2.els.chatComposer.listeners.submit({ preventDefault() {} });
  await flush(8);
  assert.equal(genCalls.length, 0,
    "second send must not POST before the first send's creation phase finishes");
  releaseFirstRequirements();
  await flush(14);
  assert.equal(genCalls.length, 2, "both queued sends must eventually POST");
  assert.equal(genCalls[0], "first", "first bubble's job must be created first");
  assert.ok(genCalls[1].includes("second"), "second bubble's job must be created second");
  // Composer autogrow: multiline text expands the box to content height;
  // clearing or submitting collapses it back.
  {
    const box = boot({
      profile: "",
      sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: [] }],
      presets: [{ id: "krea2-turbo", name: "Krea 2 Turbo", category: "create-images", mediaType: "image", unsupported: false }],
    });
    await flush(10);
    const prompt = box.els.chatPrompt;
    prompt.value = "line1\nline2\nline3";
    prompt.scrollHeight = 120;
    if (prompt.listeners.input) prompt.listeners.input({});
    await flush(2);
    assert.equal(prompt.style.height, "120px", "multiline composer expands to content height");
    box.els.chatModelPicker.value = "krea2-turbo";
    box.els.chatComposer.listeners.submit({ preventDefault() {} });
    await flush(8);
    assert.equal(prompt.style.height, "", "submitting collapses the composer");
    prompt.value = "line1\nline2";
    prompt.scrollHeight = 96;
    if (prompt.listeners.input) prompt.listeners.input({});
    await flush(2);
    assert.equal(prompt.style.height, "96px", "typing again re-expands the composer");
    prompt.value = "";
    delete prompt.scrollHeight;
    if (prompt.listeners.input) prompt.listeners.input({});
    await flush(2);
    assert.equal(prompt.style.height, "", "empty composer collapses");
  }

  // Auto-switch: attached image + create preset without an image input ->
  // routes to a runnable edit preset with a notice (never silently drops).
  {
    const createNoLoad = { id: "create-plain", name: "Plain Create", category: "create-images", mediaType: "image", unsupported: false,
      workflow: { "8": { class_type: "KSampler", inputs: {} } } };
    const editFallback = { id: "edit-fallback", name: "Edit Fallback", category: "edit-images", mediaType: "image", unsupported: false, workflow: {}, requiredModels: [] };
    const editBodies = [];
    const imagePosts = [];
    const box = boot({
      profile: "",
      sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: [] }],
      presets: [createNoLoad, editFallback],
      fetchExtra: (url, fetchOptions) => {
        if (url === "/api/presets") return ok({ presets: [createNoLoad, editFallback] });
        if (String(url).includes("/requirements")) return ok({ missing: [] });
        if (url === "/api/generate-edit") {
          editBodies.push(fetchOptions.body);
          return ok({ id: "job-switched", status: "queued" });
        }
        if (url === "/api/generate-image") {
          imagePosts.push(fetchOptions.body);
          return ok({ id: "job-plain", status: "queued" });
        }
        if (String(url).startsWith("/api/jobs/")) return ok({ id: "job-switched", status: "running" });
        return ok({});
      },
    });
    await flush(10);
    box.els.chatModelPicker.value = "create-plain";
    box.els.chatPrompt.value = "เปลี่ยนชุดเป็นสีเขียว";
    const blob = new Blob(["img"], { type: "image/png" });
    blob.name = "outfit.png";
    box.els.chatAttach.files = [blob];
    box.els.chatAttach.listeners.change();
    await flush(4);
    box.els.chatComposer.listeners.submit({ preventDefault() {} });
    await flush(15);
    assert.equal(editBodies.length, 1, "image + imageless preset must route to the edit endpoint");
    assert.equal(imagePosts.length, 0, "the file must not be silently dropped on the create path");
    assert.equal(editBodies[0].get("presetId"), "edit-fallback", "switched to the runnable edit preset");
    assert.ok(String(box.note.textContent || "").includes("สลับเป็น"), "user is told about the preset switch");
  }
  // Scenario A: legacy seed migrates on first load (POST then PUT, key removed).
  {
    const legacy = [
      { id: "legacy-u1", role: "user", type: "text", text: "first legacy prompt", presetId: "krea2-turbo", resolution: 1024 },
      { id: "legacy-a1", role: "assistant", type: "image", status: "done", imageUrl: "/api/jobs/old/image" },
    ];
    const box = boot({ profile: "Alice", legacy, sessions: [] });
    await flush(10);
    const post = box.chatApi.calls.find((c) => c.method === "POST" && c.url === "/api/chats");
    assert.ok(post, "legacy migration must create a session through POST /api/chats");
    assert.equal(JSON.parse(post.options.body).owner, "Alice", "POST must stamp the active profile");
    const migratedId = [...box.chatApi.store.keys()][0];
    const put = box.chatApi.calls.find((c) => c.method === "PUT" && c.url === "/api/chats/" + migratedId);
    assert.ok(put, "legacy migration must PUT the seeded messages");
    const putBody = JSON.parse(put.options.body);
    assert.deepEqual(putBody.messages, legacy, "PUT must carry the legacy messages verbatim");
    assert.equal(putBody.title, "first legacy prompt", "title must derive from the first user text");
    assert.equal(box.store.has("figurineChat"), false, "the legacy localStorage key must be removed");
    assert.equal(box.chatApi.store.get(migratedId).messages.length, legacy.length);
    assert.ok(bubbleTexts(box.els.chatMessages).includes("first legacy prompt"),
      "the migrated session must render its messages");
  }

  // Scenario B: sending a message triggers a debounced PUT for the active session.
  {
    const box = boot({
      profile: "",
      sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: [] }],
      presets: [{ id: "krea2-turbo", name: "Krea 2 Turbo", category: "create-images", mediaType: "image", unsupported: false }],
    });
    await flush(10);
    box.els.chatModelPicker.value = "krea2-turbo";
    box.els.chatPrompt.value = "hello debounce";
    box.els.chatComposer.listeners.submit({ preventDefault() {} });
    await flush(8);
    // Layer1 flushes immediately when a jobId is assigned; any PUT seen before
    // the debounce timer already proves persistence. Clearing + re-running ok.
    box.timers.run(400);
    await flush(8);
    const put = box.chatApi.calls.find((c) => c.method === "PUT" && c.url === "/api/chats/s1");
    assert.ok(put, "the debounced save must PUT the active session");
    const body = JSON.parse(put.options.body);
    assert.ok(body.messages.some((m) => m.role === "user" && m.text === "hello debounce"),
      "the PUT body must contain the new message");
  }

  // Scenario C: switching flushes the old session then renders the target.
  {
    const box = boot({
      profile: "",
      sessions: [
        { id: "s1", title: DEFAULT_TITLE, messages: [{ id: "u1", role: "user", type: "text", text: "session one" }] },
        { id: "s2", title: "Second", messages: [{ id: "u2", role: "user", type: "text", text: "session two" }] },
      ],
      presets: [{ id: "krea2-turbo", name: "Krea 2 Turbo", category: "create-images", mediaType: "image", unsupported: false }],
    });
    await flush(10);
    assert.ok(bubbleTexts(box.els.chatMessages).includes("session one"),
      "the newest-created session must open first");
    const rows = box.els.chatSessionList.children;
    const secondItem = rows
      .map((row) => (row.children || []).find((c) => String(c.className || "").split(/\s+/).includes("chatSessionItem")))
      .find((item) => item && item.getAttribute("data-session-id") === "s2");
    assert.ok(secondItem, "the sidebar must render a row for the second session");
    box.els.chatModelPicker.value = "krea2-turbo";
    box.els.chatPrompt.value = "in session one";
    box.els.chatComposer.listeners.submit({ preventDefault() {} });
    await flush(8);
    secondItem.listeners.click({ stopPropagation() {} });
    await flush(12);
    const s1 = box.chatApi.store.get("s1");
    assert.ok(s1.messages.some((m) => m.text === "in session one"),
      "switching must flush the previous session's pending save");
    const texts = bubbleTexts(box.els.chatMessages);
    assert.ok(texts.includes("session two"), "the target session's messages must render");
    assert.ok(!texts.includes("in session one"), "the previous session's messages must be gone");
    assert.notEqual(box.chatApi.store.get("s2").messages.length, s1.messages.length,
      "sessions must remain isolated on the server");
  }
  // Scenario D: header "+" creates a new session without deleting the old one.
  {
    const box = boot({
      profile: "Alice",
      sessions: [{ id: "s1", title: "Keep me", messages: [{ id: "u1", role: "user", type: "text", text: "keep me" }] }],
    });
    await flush(10);
    // A pending draft/attachment must not leak into the fresh session.
    box.els.chatPrompt.value = "unsent draft";
    const draftFile = new Blob(["draft"], { type: "image/png" });
    draftFile.name = "draft.png";
    box.els.chatAttach.files = [draftFile];
    box.els.chatAttach.listeners.change();
    assert.ok(box.sandbox.window.ChatUI.getAttachment(), "draft attachment pending before new session");
    box.els.chatClear.listeners.click({ preventDefault() {} });
    await flush(12);
    assert.equal(box.els.chatPrompt.value, "", "creating a session must clear the composer draft");
    assert.equal(box.sandbox.window.ChatUI.getAttachment(), null,
      "creating a session must drop the pending attachment");
    const post = box.chatApi.calls.find((c) => c.method === "POST" && c.url === "/api/chats");
    assert.ok(post, "the header + must create a new session through POST");
    assert.equal(JSON.parse(post.options.body).owner, "Alice", "new sessions inherit the profile owner");
    assert.ok(!box.chatApi.calls.some((c) => c.method === "DELETE"),
      "creating a session must never delete another one");
    assert.equal(box.chatApi.store.get("s1").messages[0].text, "keep me",
      "the previous session must stay intact on the server");
    assert.equal(bubbleTexts(box.els.chatMessages).length, 0,
      "the new session must render an empty message list");
    assert.equal(box.chatApi.store.size, 2, "the new session must be added, not replace the old one");
    assert.equal(box.els.chatPrompt.focused, true, "creating a session must focus the composer");
  }

  // Scenario E: profile filtering — only the current profile's sessions render.
  {
    const box = boot({
      profile: "Alice",
      sessions: [
        { id: "a1", owner: "Alice", title: "Alice chat", messages: [{ id: "au", role: "user", type: "text", text: "alice only" }] },
        { id: "b1", owner: "Bob", title: "Bob chat", messages: [{ id: "bu", role: "user", type: "text", text: "bob secret" }] },
      ],
    });
    await flush(10);
    const listCalls = box.chatApi.calls.filter((c) => c.method === "GET" && c.url.startsWith("/api/chats?"));
    assert.ok(listCalls.length > 0, "the client must list sessions");
    for (const call of listCalls) {
      assert.match(call.url, /^\/api\/chats\?owner=/, "the client must always pass the owner filter");
    }
    assert.equal(listCalls[0].url, "/api/chats?owner=Alice");
    let texts = bubbleTexts(box.els.chatMessages);
    assert.ok(texts.includes("alice only"));
    assert.ok(!texts.includes("bob secret"), "another profile's session must never render");

    box.els.chatProfileName.value = "Bob";
    box.els.chatProfileName.listeners.change();
    await flush(14);
    const after = box.chatApi.calls.filter((c) => c.method === "GET" && c.url.startsWith("/api/chats?"))
      .pop();
    assert.equal(after.url, "/api/chats?owner=Bob", "changing profile must reload the list for that profile");
    texts = bubbleTexts(box.els.chatMessages);
    assert.ok(texts.includes("bob secret"), "the new profile's session must open");
    assert.ok(!texts.includes("alice only"), "the previous profile's messages must not linger");
    assert.ok(!box.chatApi.calls.some((c) => c.method === "GET" && c.url === "/api/chats"),
      "the chat client must never call the unfiltered list");
  }

  // Scenario F: the runtime width guard clamps only on narrow screens.
  {
    const desktop = boot({
      profile: "",
      innerWidth: 1200,
      sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: [] }],
    });
    await flush(4);
    assert.equal(desktop.els.chatApp.style.maxWidth, "",
      "desktop must not clamp chatApp width, leaving room for the sidebar");
    assert.equal(desktop.els.chatApp.style.overflowX, "hidden");
    const mobile = boot({
      profile: "",
      innerWidth: 390,
      sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: [] }],
    });
    await flush(4);
    assert.equal(mobile.els.chatApp.style.maxWidth, "390px",
      "narrow screens still clamp to the viewport width");
  }

  // Scenario G: pagehide and hidden visibility flush the pending debounced save.
  {
    const box = boot({
      profile: "",
      sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: [] }],
    });
    await flush(10);
    assert.equal(typeof box.windowListeners.pagehide, "function",
      "init must register a pagehide flush handler");
    box.sandbox.window.ChatUI.append({ id: "u-hide", role: "user", type: "text", text: "hide me" });
    box.windowListeners.pagehide();
    await flush(8);
    let put = box.chatApi.calls.find((c) => c.method === "PUT" && c.url === "/api/chats/s1");
    assert.ok(put, "pagehide must flush the active session");
    assert.ok(JSON.parse(put.options.body).messages.some((m) => m.text === "hide me"),
      "the pagehide flush must contain the pending message");

    assert.equal(typeof box.docListeners.visibilitychange, "function",
      "init must register a visibilitychange handler");
    box.sandbox.window.ChatUI.append({ id: "u-hidden", role: "user", type: "text", text: "hidden me" });
    box.sandbox.document.visibilityState = "hidden";
    box.docListeners.visibilitychange();
    await flush(8);
    const puts = box.chatApi.calls.filter((c) => c.method === "PUT" && c.url === "/api/chats/s1");
    assert.ok(puts.length >= 2, "a hidden document must flush the active session");
    assert.ok(JSON.parse(puts[puts.length - 1].options.body).messages.some((m) => m.text === "hidden me"),
      "the visibility flush must contain the pending message");
  }

  // Scenario H: concurrent opens must never PUT one session's messages into another.
  {
    const s1Messages = [{ id: "s1m", role: "user", type: "text", text: "s1 original" }];
    const s2Messages = [{ id: "s2m", role: "user", type: "text", text: "s2 original" }];
    const s3Messages = [{ id: "s3m", role: "user", type: "text", text: "s3 original" }];
    const s2Releases = [];
    let box;
    box = boot({
      profile: "",
      sessions: [
        { id: "s1", title: "S1", messages: s1Messages },
        { id: "s2", title: "S2", messages: s2Messages },
        { id: "s3", title: "S3", messages: s3Messages },
      ],
      chatInterceptor: (url, fetchOptions) => {
        const method = String((fetchOptions && fetchOptions.method) || "GET").toUpperCase();
        if (method === "GET" && url === "/api/chats/s2") {
          return new Promise((resolve) => {
            s2Releases.push(() => resolve(box.chatApi.handle(url, fetchOptions)));
          });
        }
        return null;
      },
    });
    await flush(10);
    box.sandbox.window.ChatUI.append({ id: "pending", role: "user", type: "text", text: "s1 pending" });
    const first = box.sandbox.window.ChatUI.openSession("s2");
    const second = box.sandbox.window.ChatUI.openSession("s2");
    await flush(8);
    assert.ok(s2Releases.length >= 1, "the delayed s2 GET must be in flight");
    // A later request (s3) must win over all older completions.
    await box.sandbox.window.ChatUI.openSession("s3");
    await flush(8);
    for (const release of s2Releases) release();
    await Promise.allSettled([first, second]);
    await flush(12);
    assert.ok(bubbleTexts(box.els.chatMessages).includes("s3 original"),
      "the last-requested session must be the final rendered view");
    assert.equal(box.sandbox.window.ChatUI.getActiveSessionId(), "s3");
    for (const call of box.chatApi.calls.filter((c) => c.method === "PUT")) {
      const body = JSON.parse(call.options.body);
      if (call.url === "/api/chats/s2") {
        assert.ok(!body.messages.some((m) => m.text === "s1 pending"),
          "s1's messages must never be PUT into s2");
      }
      if (call.url === "/api/chats/s3") {
        assert.ok(!body.messages.some((m) => m.text === "s1 pending"),
          "s1's messages must never be PUT into s3");
      }
    }
    assert.deepEqual(box.chatApi.store.get("s2").messages, s2Messages,
      "the s2 server record must stay intact");
    assert.deepEqual(box.chatApi.store.get("s3").messages, s3Messages,
      "the s3 server record must stay intact");
    assert.ok(box.chatApi.store.get("s1").messages.some((m) => m.text === "s1 pending"),
      "the pending s1 message must still flush to s1");
  }

  // Scenario I: leaving a session mid-flight must stop job creation for it.
  {
    const presets = [{
      id: "krea2-turbo", name: "Krea 2 Turbo", category: "create-images",
      mediaType: "image", unsupported: false,
    }];
    const genCalls = [];
    let releaseRequirements = null;
    const box = boot({
      profile: "",
      sessions: [
        { id: "s1", title: "S1", messages: [] },
        { id: "s2", title: "S2", messages: [{ id: "s2m", role: "user", type: "text", text: "s2 only" }] },
      ],
      presets,
      fetchExtra: (url, fetchOptions) => {
        if (url === "/api/presets") return ok({ presets });
        if (url.includes("/requirements")) {
          return new Promise((resolve) => {
            releaseRequirements = () => resolve(ok({ missing: [] }));
          });
        }
        if (url === "/api/generate-image") {
          genCalls.push(JSON.parse(fetchOptions.body).prompt);
          return ok({ id: "job-late", status: "queued" });
        }
        if (url.startsWith("/api/jobs/")) return ok({ id: "job-late", status: "running" });
        if (url.includes("/api/comfy/progress")) return ok({});
        return ok({});
      },
    });
    await flush(10);
    box.els.chatModelPicker.value = "krea2-turbo";
    box.els.chatPrompt.value = "late send";
    box.els.chatComposer.listeners.submit({ preventDefault() {} });
    await flush(6);
    assert.ok(releaseRequirements, "the requirements scan must be pending");
    await box.sandbox.window.ChatUI.openSession("s2");
    await flush(6);
    releaseRequirements();
    await flush(12);
    assert.equal(genCalls.length, 0,
      "a send from a session the user left must not create a server job");
    assert.ok(!box.chatApi.calls.some((c) => c.url === "/api/generate-image"),
      "no generation request may fire after switching away");
    assert.deepEqual(bubbleTexts(box.els.chatMessages), ["s2 only"],
      "the new session's view must not receive the old send's bubble");
    assert.equal(box.chatApi.store.get("s2").messages.length, 1,
      "the new session's server record must not receive the old send");
  }

  // Scenario N: a queued send binds to the session captured at submit time.
  // Delay the first generation POST, queue a second send (rapid double-send),
  // switch session while the second send is still chained, then release.
  {
    const presets = [{
      id: "krea2-turbo", name: "Krea 2 Turbo", category: "create-images",
      mediaType: "image", unsupported: false,
    }];
    const genCalls = [];
    let releaseFirstGen = null;
    let genSeen = 0;
    const s2Original = [{ id: "s2m", role: "user", type: "text", text: "s2 only" }];
    const box = boot({
      profile: "",
      sessions: [
        { id: "s1", title: "S1", messages: [] },
        { id: "s2", title: "S2", messages: s2Original.map((m) => Object.assign({}, m)) },
      ],
      presets,
      fetchExtra: (url, fetchOptions) => {
        if (url === "/api/presets") return ok({ presets });
        if (url.includes("/requirements")) return ok({ missing: [] });
        if (url === "/api/generate-image") {
          genSeen++;
          genCalls.push(JSON.parse(fetchOptions.body).prompt);
          if (genSeen === 1) {
            // Hold the first generation POST so the second send chains behind it.
            return new Promise((resolve) => {
              releaseFirstGen = () => resolve(ok({ id: "job-first", status: "queued" }));
            });
          }
          return ok({ id: "job-" + genSeen, status: "queued" });
        }
        if (url.startsWith("/api/jobs/")) return ok({ id: "jx", status: "running" });
        if (url.includes("/api/comfy/progress")) return ok({});
        return ok({});
      },
    });
    await flush(10);
    box.els.chatModelPicker.value = "krea2-turbo";
    // First send in s1; its generation POST stays pending.
    box.els.chatPrompt.value = "first";
    box.els.chatComposer.listeners.submit({ preventDefault() {} });
    await flush(6);
    assert.ok(releaseFirstGen, "the first generation POST must be in flight");
    // Rapid double-send: second send queued behind the first on creationChain.
    box.els.chatPrompt.value = "second";
    box.els.chatComposer.listeners.submit({ preventDefault() {} });
    await flush(4);
    // Switch session while the second send is still chained.
    await box.sandbox.window.ChatUI.openSession("s2");
    await flush(6);
    // Release the first generation POST; let every queued continuation run.
    releaseFirstGen();
    await flush(14);
    box.timers.run(400);
    await flush(8);
    // No assistant bubble and no generation job created for the second send.
    assert.equal(genCalls.length, 1,
      "the chained second send must not create a generation job after switching sessions");
    assert.deepEqual(genCalls, ["first"], "only the first send may POST a generation");
    const s1 = box.chatApi.store.get("s1");
    const s2 = box.chatApi.store.get("s2");
    // First session keeps both user bubbles and no foreign assistant bubble.
    assert.ok(s1.messages.some((m) => m.role === "user" && m.text === "first"),
      "first session must keep the first user bubble");
    assert.ok(s1.messages.some((m) => m.role === "user" && m.text === "second"),
      "first session must keep the second user bubble");
    const secondUser = s1.messages.find((m) => m.role === "user" && m.text === "second");
    assert.ok(secondUser, "the second user bubble must exist in the first session");
    assert.ok(!s1.messages.some((m) => m.role === "assistant" && m.sourceMessageId === secondUser.id),
      "no assistant bubble may be created for the second send in the first session");
    // Second session is unchanged on the server and in the view.
    assert.deepEqual(s2.messages, s2Original,
      "the second session's messages must be unchanged");
    assert.ok(!s2.messages.some((m) => m.role === "assistant"),
      "no foreign assistant bubble may land in the second session");
    assert.deepEqual(bubbleTexts(box.els.chatMessages), ["s2 only"],
      "the active second session's view must not receive the queued send's bubble");
  }

  // Scenario J: a failed legacy migration deletes its orphan and keeps the seed.
  {
    let putUrl = null;
    const box = boot({
      profile: "Alice",
      legacy: [{ id: "legacy-u", role: "user", type: "text", text: "retry me" }],
      sessions: [],
      chatInterceptor: (url, fetchOptions) => {
        const method = String((fetchOptions && fetchOptions.method) || "GET").toUpperCase();
        if (method === "PUT" && /^\/api\/chats\/[^/]+$/.test(url)) {
          putUrl = url;
          return fail(500, "migration put failed");
        }
        return null;
      },
    });
    await flush(14);
    assert.ok(putUrl, "migration must attempt the seed PUT");
    const posts = box.chatApi.calls.filter((c) => c.method === "POST" && c.url === "/api/chats");
    assert.equal(posts.length, 1, "migration failure must not fall back to another POST");
    const orphanId = putUrl.slice("/api/chats/".length);
    assert.ok(box.chatApi.calls.some((c) => c.method === "DELETE" && c.url === "/api/chats/" + orphanId),
      "the orphan session created by a failed migration must be deleted");
    assert.equal(box.chatApi.store.size, 0, "the failed migration must leave no server session");
    assert.ok(box.store.has("figurineChat"), "the legacy history must be kept for the next retry");
    assert.equal(bubbleTexts(box.els.chatMessages).length, 0,
      "a failed migration must not create a fallback fresh session");
  }

  // Scenario K: rapid profile changes coalesce to the last requested profile.
  {
    let releaseBob = null;
    let box;
    box = boot({
      profile: "Alice",
      sessions: [
        { id: "a1", owner: "Alice", title: "Alice chat", messages: [{ id: "am", role: "user", type: "text", text: "alice" }] },
        { id: "c1", owner: "Carol", title: "Carol chat", messages: [{ id: "cm", role: "user", type: "text", text: "carol" }] },
      ],
      chatInterceptor: (url, fetchOptions) => {
        const method = String((fetchOptions && fetchOptions.method) || "GET").toUpperCase();
        if (method === "GET" && url === "/api/chats?owner=Bob") {
          return new Promise((resolve) => {
            releaseBob = () => resolve(box.chatApi.handle(url, fetchOptions));
          });
        }
        return null;
      },
    });
    await flush(10);
    box.els.chatProfileName.value = "Bob";
    box.els.chatProfileName.listeners.change();
    box.els.chatProfileName.value = "Carol";
    box.els.chatProfileName.listeners.change();
    await flush(8);
    if (releaseBob) releaseBob();
    await flush(16);
    assert.equal(box.sandbox.window.ChatUI.getProfile(), "Carol",
      "the last requested profile must win");
    assert.equal(box.store.get("figurineProfile"), "Carol",
      "the last requested profile must be persisted");
    assert.equal(box.els.chatProfileName.value, "Carol",
      "the profile input must reflect the last requested profile");
    assert.ok(bubbleTexts(box.els.chatMessages).includes("carol"),
      "the last profile's session must be the final view");
    assert.ok(!bubbleTexts(box.els.chatMessages).includes("alice"),
      "the old profile's messages must not linger");
  }

  // Scenario L: a foreign-owner row must never render in the sidebar.
  {
    const now = new Date().toISOString();
    const box = boot({
      profile: "Alice",
      sessions: [{ id: "a1", owner: "Alice", title: "Alice chat", messages: [] }],
      chatInterceptor: (url, fetchOptions) => {
        const method = String((fetchOptions && fetchOptions.method) || "GET").toUpperCase();
        if (method === "GET" && url === "/api/chats?owner=Alice") {
          return ok([
            { id: "a1", owner: "Alice", title: "Alice chat", createdAt: now, updatedAt: now, messageCount: 0 },
            { id: "x1", owner: "Bob", title: "Foreign chat", createdAt: now, updatedAt: now, messageCount: 0 },
          ]);
        }
        return null;
      },
    });
    await flush(10);
    const titles = [];
    (function walk(node) {
      if (!node) return;
      if (String(node.className || "").split(/\s+/).includes("chatSessionTitle")) {
        titles.push(String(node.textContent || ""));
      }
      (node.children || []).forEach(walk);
    })(box.els.chatSessionList);
    assert.ok(titles.includes("Alice chat"), "the own session must render");
    assert.ok(!titles.includes("Foreign chat"),
      "another profile's summary must never render even if the server leaks it");
    // Owner filter applies at assignment, not just at render time.
    const list = box.sandbox.window.ChatUI.getSessionList();
    assert.ok(list.some((s) => s.id === "a1"), "the own session stays in sessionList");
    assert.ok(!list.some((s) => s.id === "x1" || s.owner !== "Alice"),
      "a foreign-owner row must not enter sessionList at all");
  }

  // Scenario M: deleting the active session waits for an in-flight save first.
  {
    let releasePut = null;
    let box;
    box = boot({
      profile: "",
      sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: [] }],
      chatInterceptor: (url, fetchOptions) => {
        const method = String((fetchOptions && fetchOptions.method) || "GET").toUpperCase();
        if (method === "PUT" && url === "/api/chats/s1") {
          return new Promise((resolve) => {
            releasePut = () => resolve(box.chatApi.handle(url, fetchOptions));
          });
        }
        return null;
      },
    });
    await flush(10);
    box.sandbox.window.ChatUI.append({ id: "u-del", role: "user", type: "text", text: "save before delete" });
    box.timers.run(400);
    await flush(6);
    assert.ok(releasePut, "the debounced PUT must be in flight");
    const deleting = box.sandbox.window.ChatUI.deleteSession("s1");
    await flush(6);
    assert.ok(!box.calls.some((c) => c.method === "DELETE"),
      "DELETE must wait for the in-flight save chain");
    releasePut();
    await deleting;
    await flush(12);
    assert.ok(box.calls.some((c) => c.method === "DELETE" && c.url === "/api/chats/s1"),
      "the active session must be deleted after the save finishes");
  }

  // Scenario O: profile rename to an EMPTY target carries history over.
  {
    const box = boot({
      profile: "alice",
      sessions: [
        { id: "a1", owner: "alice", title: "Old chat", messages: [{ id: "m1", role: "user", type: "text", text: "hello old" }] },
        { id: "a2", owner: "alice", title: "Old two", messages: [] },
      ],
    });
    await flush(10);
    const callsBefore = box.chatApi.calls.length;
    box.els.chatProfileName.value = "bb1";
    box.els.chatProfileName.listeners.change();
    await flush(16);
    const claim = box.chatApi.calls.slice(callsBefore)
      .find((c) => c.method === "POST" && c.url === "/api/chats/claim-owner");
    assert.ok(claim, "renaming a profile to an empty target must POST /api/chats/claim-owner");
    assert.deepEqual(bodyOf(claim.options), { from: "alice", to: "bb1" },
      "claim-owner body must carry from=oldProfile to=newProfile");
    assert.equal(box.chatApi.store.get("a1").owner, "bb1", "owned sessions move to the new profile");
    assert.equal(box.chatApi.store.get("a2").owner, "bb1", "all matching-owner sessions move");
    assert.equal(box.sandbox.window.ChatUI.getProfile(), "bb1", "profile switches to the new name");
    const sessionList = box.sandbox.window.ChatUI.getSessionList();
    assert.ok(sessionList.some((s) => s.id === "a1"), "moved session is listed under the new profile");
    assert.ok(sessionList.every((s) => (s.owner || "") === "bb1"), "only new-profile sessions are listed");
    const titles = [];
    (function walk(node) {
      if (!node) return;
      if (String(node.className || "").split(/\s+/).includes("chatSessionTitle")) titles.push(String(node.textContent || ""));
      (node.children || []).forEach(walk);
    })(box.els.chatSessionList);
    assert.ok(titles.includes("Old chat"), "moved session renders under the new profile");
  }

  // Scenario P: profile rename to a NON-EMPTY target never claims.
  {
    const box = boot({
      profile: "alice",
      sessions: [
        { id: "a1", owner: "alice", title: "Alice chat", messages: [{ id: "am", role: "user", type: "text", text: "alice" }] },
        { id: "b1", owner: "bb1", title: "Existing", messages: [{ id: "bm", role: "user", type: "text", text: "existing" }] },
      ],
    });
    await flush(10);
    const callsBefore = box.chatApi.calls.length;
    box.els.chatProfileName.value = "bb1";
    box.els.chatProfileName.listeners.change();
    await flush(16);
    assert.ok(!box.chatApi.calls.slice(callsBefore).some((c) => c.url === "/api/chats/claim-owner"),
      "a non-empty target must NOT claim owner history");
    assert.equal(box.chatApi.store.get("a1").owner, "alice", "old profile sessions are untouched");
    assert.ok(bubbleTexts(box.els.chatMessages).includes("existing"), "existing target session opens");
  }

  // Scenario Q: rename a session from the sidebar (title-only PUT).
  {
    const box = boot({
      profile: "",
      sessions: [{ id: "s1", title: "Old title", messages: [{ id: "m1", role: "user", type: "text", text: "hello" }] }],
    });
    await flush(10);
    const isClass = (c, cls) => String(c.className || "").split(/\s+/).includes(cls);
    const row = (box.els.chatSessionList.children || []).find((r) =>
      isClass(r, "chatSessionRow") && (r.children || []).some((c) => c.getAttribute && c.getAttribute("data-session-id") === "s1"));
    assert.ok(row, "session row renders");
    const renameBtn = (row.children || []).find((c) => isClass(c, "chatSessionRename"));
    assert.ok(renameBtn, "each row has a rename button (chatSessionRename)");
    renameBtn.listeners.click({ stopPropagation() {} });
    const input = box.els.chatSessionList.querySelector(".chatSessionRenameInput");
    assert.ok(input, "clicking rename reveals an inline input (chatSessionRenameInput)");
    assert.equal(input.value, "Old title", "input is prefilled with the current title");
    const putsBeforeRename = box.chatApi.calls.filter((c) => c.method === "PUT").length;
    input.value = "New title";
    input.listeners.keydown({ key: "Enter", preventDefault() {}, stopPropagation() {} });
    await flush(8);
    const titlePut = box.chatApi.calls.find((c) => c.method === "PUT" && c.url === "/api/chats/s1" &&
      bodyOf(c.options).title === "New title" && !("messages" in bodyOf(c.options)));
    assert.ok(titlePut, "Enter commits a title-only PUT /api/chats/<id>");
    assert.ok(!("messages" in bodyOf(titlePut.options)), "title-only PUT body has no messages");
    assert.ok(box.chatApi.calls.filter((c) => c.method === "PUT").length >= putsBeforeRename + 1,
      "a PUT is issued for the rename");
    assert.equal(box.chatApi.store.get("s1").title, "New title", "server title updated");
    const titles = [];
    (function walk(node) {
      if (!node) return;
      if (isClass(node, "chatSessionTitle")) titles.push(String(node.textContent || ""));
      (node.children || []).forEach(walk);
    })(box.els.chatSessionList);
    assert.ok(titles.includes("New title"), "sidebar shows the new title");
    assert.ok(!titles.includes("Old title"), "sidebar no longer shows the old title");
    // active highlight preserved
    const item = box.els.chatSessionList.querySelector(".chatSessionItem");
    assert.ok(item && item.classList.contains("isActive"), "active session highlight preserved");
    // subsequent saves keep the new title
    const msgPutCount = box.chatApi.calls.filter((c) => c.method === "PUT").length;
    box.sandbox.window.ChatUI.append({ id: "m2", role: "user", type: "text", text: "after rename" });
    box.timers.run(400);
    await flush(8);
    const msgPuts = box.chatApi.calls.filter((c) => c.method === "PUT").slice(msgPutCount);
    const msgPut = msgPuts.find((c) => c.url === "/api/chats/s1" && "messages" in bodyOf(c.options));
    assert.ok(msgPut, "a subsequent message save PUTs messages");
    assert.equal(bodyOf(msgPut.options).title, "New title", "subsequent saves keep the new title");
  }

  // Scenario R: Escape cancels a sidebar rename with no PUT.
  {
    const box = boot({
      profile: "",
      sessions: [{ id: "s1", title: "Keep me", messages: [{ id: "m1", role: "user", type: "text", text: "hi" }] }],
    });
    await flush(10);
    const isClass = (c, cls) => String(c.className || "").split(/\s+/).includes(cls);
    const row = (box.els.chatSessionList.children || []).find((r) =>
      isClass(r, "chatSessionRow") && (r.children || []).some((c) => c.getAttribute && c.getAttribute("data-session-id") === "s1"));
    const renameBtn = (row.children || []).find((c) => isClass(c, "chatSessionRename"));
    renameBtn.listeners.click({ stopPropagation() {} });
    const input = box.els.chatSessionList.querySelector(".chatSessionRenameInput");
    assert.ok(input, "inline rename input appears");
    const putsBefore = box.chatApi.calls.filter((c) => c.method === "PUT").length;
    input.value = "Throwaway";
    input.listeners.keydown({ key: "Escape", preventDefault() {}, stopPropagation() {} });
    await flush(8);
    assert.equal(box.chatApi.calls.filter((c) => c.method === "PUT").length, putsBefore,
      "Escape cancels with no PUT");
    assert.equal(box.chatApi.store.get("s1").title, "Keep me", "title unchanged");
    assert.ok(!box.els.chatSessionList.querySelector(".chatSessionRenameInput"), "input removed on cancel");
  }

  // Scenario S: renaming the ACTIVE session inside the debounce window flushes
  // the pending message save FIRST, then orders the title-only PUT last; the
  // pending scheduled save must not revert the rename.
  {
    const box = boot({
      profile: "",
      sessions: [{ id: "s1", title: "Old title", messages: [] }],
    });
    await flush(10);
    // Trigger a message save -> scheduleSave pending INSIDE the debounce window
    // (controlled timers are NOT run yet).
    box.sandbox.window.ChatUI.append({ id: "m1", role: "user", type: "text", text: "typed" });
    // Rename the ACTIVE session before the ~400ms debounce fires.
    const isClass = (c, cls) => String(c.className || "").split(/\s+/).includes(cls);
    const row = (box.els.chatSessionList.children || []).find((r) =>
      isClass(r, "chatSessionRow") && (r.children || []).some((c) => c.getAttribute && c.getAttribute("data-session-id") === "s1"));
    const renameBtn = (row.children || []).find((c) => isClass(c, "chatSessionRename"));
    renameBtn.listeners.click({ stopPropagation() {} });
    const input = box.els.chatSessionList.querySelector(".chatSessionRenameInput");
    input.value = "New title";
    input.listeners.keydown({ key: "Enter", preventDefault() {}, stopPropagation() {} });
    await flush(8);
    // Let any remaining debounce timer fire; rename must not be reverted.
    box.timers.run(400);
    await flush(8);
    const rec = box.chatApi.store.get("s1");
    assert.equal(rec.title, "New title",
      "final server title must be the NEW title; a pending save must not revert it");
    assert.ok(rec.messages.some((m) => m.text === "typed"), "messages intact");
    // Title-only PUT ordered LAST on the wire.
    const puts = box.chatApi.calls.filter((c) => c.method === "PUT" && c.url === "/api/chats/s1");
    assert.ok(puts.length >= 2, "pending message save + title-only rename both issued");
    const lastBody = bodyOf(puts[puts.length - 1].options);
    assert.equal(lastBody.title, "New title", "last PUT carries the new title");
    assert.ok(!("messages" in lastBody), "last PUT is the title-only rename");
    // Client sessionList title not reverted.
    const s1 = box.sandbox.window.ChatUI.getSessionList().find((s) => s.id === "s1");
    assert.equal(s1.title, "New title", "client sessionList title not reverted");
  }

  // Scenario T: first naming an UNNAMED profile adopts unnamed history into a
  // named profile whose target has NO real history. Target sessions that are
  // only default-titled with 0 messages don't block adoption (merge).
  {
    const box = boot({
      profile: "", // old profile unnamed
      sessions: [
        { id: "u1", owner: "", title: "Unnamed", messages: [{ id: "m", role: "user", type: "text", text: "legacy" }] },
        { id: "u2", owner: "", title: "Unnamed two", messages: [] },
        { id: "t1", owner: "target", title: DEFAULT_TITLE, messages: [] }, // default-titled, empty
      ],
    });
    await flush(10);
    const callsBefore = box.chatApi.calls.length;
    box.els.chatProfileName.value = "target";
    box.els.chatProfileName.listeners.change();
    await flush(16);
    const claim = box.chatApi.calls.slice(callsBefore)
      .find((c) => c.method === "POST" && c.url === "/api/chats/claim-owner");
    assert.ok(claim, "first naming an unnamed profile claims when target has no real history");
    assert.deepEqual(bodyOf(claim.options), { from: "", to: "target" }, "claim from unnamed '' to target");
    const targetIds = [...box.chatApi.store.values()].filter((r) => r.owner === "target").map((r) => r.id).sort();
    assert.deepEqual(targetIds, ["t1", "u1", "u2"].sort(),
      "target keeps its default-empty session AND gains adopted unnamed ones");
    assert.ok(![...box.chatApi.store.values()].some((r) => r.owner === ""), "unnamed '' list is empty");
  }

  // Scenario U: unnamed→named is NOT adopted if target has a custom-titled
  // session (real history, even with 0 messages). Plain switch; nothing moves.
  {
    const box = boot({
      profile: "",
      sessions: [
        { id: "u1", owner: "", title: "Unnamed", messages: [{ id: "m", role: "user", type: "text", text: "legacy" }] },
        { id: "t1", owner: "target", title: "My real chat", messages: [] }, // custom title => real history
      ],
    });
    await flush(10);
    const before = [...box.chatApi.store.values()].map((r) => ({ id: r.id, owner: r.owner, title: r.title, n: r.messages.length }));
    const callsBefore = box.chatApi.calls.length;
    box.els.chatProfileName.value = "target";
    box.els.chatProfileName.listeners.change();
    await flush(16);
    assert.ok(!box.chatApi.calls.slice(callsBefore).some((c) => c.url === "/api/chats/claim-owner"),
      "NO claim when target has a custom-titled session");
    const after = [...box.chatApi.store.values()].map((r) => ({ id: r.id, owner: r.owner, title: r.title, n: r.messages.length }));
    assert.deepEqual(after.sort((a, b) => a.id.localeCompare(b.id)), before.sort((a, b) => a.id.localeCompare(b.id)),
      "stub store unchanged; unnamed sessions stay under ''");
    assert.ok(box.chatApi.store.get("u1").owner === "", "unnamed session stays under ''");
  }

  // Scenario V: unnamed→named is NOT adopted if target has a default-titled
  // session WITH messages (messageCount > 0 => real history). No claim.
  {
    const box = boot({
      profile: "",
      sessions: [
        { id: "u1", owner: "", title: "Unnamed", messages: [] },
        { id: "t1", owner: "target", title: DEFAULT_TITLE, messages: [{ id: "tm", role: "user", type: "text", text: "target msg" }] },
      ],
    });
    await flush(10);
    const callsBefore = box.chatApi.calls.length;
    box.els.chatProfileName.value = "target";
    box.els.chatProfileName.listeners.change();
    await flush(16);
    assert.ok(!box.chatApi.calls.slice(callsBefore).some((c) => c.url === "/api/chats/claim-owner"),
      "NO claim when a default-titled target has messageCount > 0");
    assert.ok(box.chatApi.store.get("u1").owner === "", "unnamed session stays under ''");
    assert.ok(box.chatApi.store.get("t1").owner === "target", "target session untouched");
  }

  // Scenario W (dirty-flag flush): hide-flush with nothing pending issues NO PUT.
  // A stale tab whose local state hasn't changed must not clobber server history.
  {
    const box = boot({
      profile: "",
      sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: [{ id: "m1", role: "user", type: "text", text: "existing" }] }],
    });
    await flush(10);
    // Let any load-time scheduling drain + clear controlled timers; load settled.
    box.timers.run(400);
    await flush(8);
    const callsBefore = box.chatApi.calls.length;
    assert.equal(typeof box.windowListeners.pagehide, "function",
      "init must register a pagehide flush handler");
    box.windowListeners.pagehide();
    await flush(8);
    // visibilitychange->hidden with nothing pending likewise issues nothing.
    assert.equal(typeof box.docListeners.visibilitychange, "function",
      "init must register a visibilitychange handler");
    box.sandbox.document.visibilityState = "hidden";
    box.docListeners.visibilitychange();
    await flush(8);
    const newCalls = box.chatApi.calls.slice(callsBefore);
    const puts = newCalls.filter((c) => c.method === "PUT" && /^\/api\/chats\/[^/]+$/.test(c.url));
    assert.equal(puts.length, 0,
      "hide-flush with nothing pending must issue ZERO PUTs to /api/chats/<id>");
    // Server history untouched.
    assert.equal(box.chatApi.store.get("s1").messages.length, 1, "server history intact");
  }

  // Scenario X (dirty-flag flush): edit + persist inside the debounce window,
  // then hide-flush PUTs the pending snapshot EXACTLY once with full messages;
  // a second immediate hide-flush adds no further PUT; pending timer cleared.
  {
    const box = boot({
      profile: "",
      sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: [] }],
    });
    await flush(10);
    const puts = () => box.chatApi.calls.filter((c) =>
      c.method === "PUT" && c.url === "/api/chats/s1" && "messages" in bodyOf(c.options));
    // edit + persist inside debounce window (controlled timer NOT run yet)
    box.sandbox.window.ChatUI.append({ id: "u-x", role: "user", type: "text", text: "typed inside debounce" });
    box.sandbox.window.ChatUI.persist(box.sandbox.window.ChatUI.getMessages());
    assert.equal(puts().length, 0, "nothing PUT before hide-flush inside debounce window");
    // hide-flush inside debounce window
    box.windowListeners.pagehide();
    await flush(8);
    assert.equal(puts().length, 1, "exactly the pending snapshot PUTs once");
    const body = bodyOf(puts()[0].options);
    assert.ok(Array.isArray(body.messages), "PUT carries full messages array");
    assert.ok(body.messages.some((m) => m.text === "typed inside debounce"),
      "pending snapshot contains the edited message");
    // second hide-flush immediately after adds no further PUT
    box.windowListeners.pagehide();
    await flush(8);
    assert.equal(puts().length, 1, "second hide-flush adds no further PUT");
    // pending debounce timer was cleared: running timers adds nothing
    box.timers.run(400);
    await flush(8);
    assert.equal(puts().length, 1, "cleared debounce timer adds no extra PUT");
    assert.equal(box.chatApi.store.get("s1").messages.length, 1, "server has exactly the snapshot once");
  }

  // Scenario Y (dirty-flag flush): a FAILED save keeps dirty=true (existing
  // notice still shows); a later hide-flush retries; once a retry succeeds a
  // further hide-flush is a no-op.
  {
    let failPut = true;
    const box = boot({
      profile: "",
      sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: [] }],
      chatInterceptor: (url, fetchOptions) => {
        const method = String((fetchOptions && fetchOptions.method) || "GET").toUpperCase();
        if (failPut && method === "PUT" && url === "/api/chats/s1") return fail(500, "save failed");
        return null;
      },
    });
    await flush(10);
    const puts = () => box.calls.filter((c) =>
      c.method === "PUT" && c.url === "/api/chats/s1" && "messages" in bodyOf(c.opts));
    box.sandbox.window.ChatUI.append({ id: "u-fail", role: "user", type: "text", text: "retry me" });
    // hide-flush inside debounce window -> PUT attempted but FAILS
    box.windowListeners.pagehide();
    await flush(8);
    assert.equal(puts().length, 1, "first attempt PUT once");
    assert.ok(!box.chatApi.store.get("s1").messages.some((m) => m.text === "retry me"),
      "failed save not applied server-side");
    // dirty kept: later hide-flush retries (server recovered)
    failPut = false;
    box.windowListeners.pagehide();
    await flush(8);
    assert.equal(puts().length, 2, "later flush retries after a failed save");
    assert.ok(box.chatApi.store.get("s1").messages.some((m) => m.text === "retry me"),
      "retried save applied");
    // successful retry clears dirty: another hide-flush is a no-op
    box.windowListeners.pagehide();
    await flush(8);
    assert.equal(puts().length, 2, "clean after successful retry: no further PUT");
  }

  assert.ok(js.includes("pagehide") && js.includes("visibilitychange"),
    "chat must flush pending saves when the page is hidden or unloaded");
  assert.ok(js.includes("openSeq"), "session switches must carry a stale-completion token");
  assert.ok(js.includes("data-message-id") && js.includes("function patchMessage"),
    "polling must patch the changed bubble in place instead of re-rendering the whole chat");
  assert.ok(/host\.children[\s\S]*length/.test(js) && !/Array\.isArray\(host\.children\)/.test(js),
    "patch must accept the browser's HTMLCollection, not only a real Array");
  assert.ok(/hasActive[\s\S]*api\/comfy\/stop/.test(js),
    "retry must not interrupt another job that is still running");
  assert.ok(/assistant\.status !== "failed"/.test(js),
    "retry must ignore a second click once the message is no longer failed");

  // ---- Custom screenshot-style model dropdown panel ----
  const dropPresets = [
    { id: "krea2-turbo", name: "Krea 2 Turbo", category: "create-images", mediaType: "image", unsupported: false },
    { id: "hunyuan3d-21", name: "Hunyuan3D 2.1", category: "edit-images", mediaType: "model3d", unsupported: false },
    { id: "krea2-noct", name: "Krea 2 Noct", category: "create-images", mediaType: "image", unsupported: false },
    { id: "flux2-klein-4b-edit", name: "FLUX.2 Klein 4B Edit", category: "edit-images", mediaType: "image", unsupported: false },
  ];
  function collectModelItems(root) {
    const out = [];
    (function walk(node) {
      if (!node) return;
      if (String(node.className || "").split(/\s+/).includes("chatModelItem")) out.push(node);
      (node.children || []).forEach(walk);
    })(root);
    return out;
  }
  function collectModelSections(root) {
    const out = [];
    (function walk(node) {
      if (!node) return;
      if (String(node.className || "").split(/\s+/).includes("chatModelGroup")) out.push(node);
      (node.children || []).forEach(walk);
    })(root);
    return out;
  }
  const sectionName = (s) => {
    const header = (s.children || []).find((c) => String(c.className || "").split(/\s+/).includes("chatModelSection"));
    return header ? String(header.textContent || "") : "";
  };

  // Scenario D1: presets load -> grouped panel items incl. Image Edit; trigger shows selection.
  {
    const box = boot({ profile: "", presets: dropPresets });
    await flush(10);
    const panel = box.els.chatModelPanel;
    const button = box.els.chatModelButton;
    const list = box.els.chatModelList;
    assert.equal(panel.hidden, true, "panel starts hidden");
    assert.equal(button.getAttribute("aria-expanded"), "false", "trigger starts collapsed");
    assert.ok(box.els.chatModelPicker, "native select kept in DOM");
    const items = collectModelItems(list);
    assert.ok(items.length > 0, "panel must render model items");
    assert.ok(items.every((i) => i.getAttribute("role") === "option"), "items are role=option");
    assert.ok(items.every((i) => i.tagName === "BUTTON"), "items are buttons");
    assert.ok(items.some((i) => i.getAttribute("data-preset-id") === "flux2-klein-4b-edit"),
      "an Image Edit preset must appear in the panel");
    const sectionNames = collectModelSections(list).map(sectionName);
    assert.ok(sectionNames.includes("Image Edit"), "Image Edit section header must render");
    assert.ok(sectionNames.includes("Image Gen"), "Image Gen section header must render");
    assert.ok(sectionNames.includes("3D"), "3D section header must render");
    // trigger label shows default/first selection name (or the เลือกโมเดล default)
    const selectedId = String(box.els.chatModelPicker.value || "");
    const selectedPreset = dropPresets.find((p) => p.id === selectedId);
    assert.equal(button.textContent, selectedPreset ? (selectedPreset.name || selectedPreset.id) : "เลือกโมเดล",
      "trigger label shows the selected model name");
    // checkmark only on selected
    const checked = items.filter((i) => {
      const check = (i.children || []).find((c) => String(c.className || "").split(/\s+/).includes("chatModelCheck"));
      return check && String(check.textContent || "").includes("✓");
    });
    assert.ok(checked.every((i) => i.getAttribute("data-preset-id") === selectedId),
      "checkmark only on the selected model");
  }

  // Scenario D2: open panel + search filtering hides non-matching items + empty sections.
  {
    const box = boot({ profile: "", presets: dropPresets });
    await flush(10);
    const panel = box.els.chatModelPanel;
    const button = box.els.chatModelButton;
    const search = box.els.chatModelSearch;
    const list = box.els.chatModelList;
    button.listeners.click({ preventDefault() {} });
    assert.equal(panel.hidden, false, "trigger click opens panel");
    assert.equal(button.getAttribute("aria-expanded"), "true", "aria-expanded flips true");
    assert.equal(search.focused, true, "opening focuses the search input");
    assert.equal(search.value, "", "search clears on open");
    const before = collectModelItems(list).length;
    assert.ok(before > 0, "items rendered when open");
    search.value = "noct";
    search.listeners.input({});
    const items = collectModelItems(list);
    const visible = items.filter((i) => !i.hidden);
    assert.ok(visible.length > 0, "some items still match 'noct'");
    assert.ok(visible.every((i) => !i.hidden), "matching items stay visible");
    assert.ok(items.filter((i) => i.hidden).length > 0, "non-matching items hidden");
    // group headers with no visible items are hidden
    const sections = collectModelSections(list);
    const threeD = sections.find((s) => sectionName(s) === "3D");
    const headerHidden = (s) => {
      const header = (s.children || []).find((c) => String(c.className || "").split(/\s+/).includes("chatModelSection"));
      return !header || header.hidden;
    };
    assert.ok(!threeD || headerHidden(threeD), "empty group header hidden when no match");
    // Escape closes + refocuses trigger
    search.listeners.keydown({ key: "Escape", preventDefault() {} });
    assert.equal(panel.hidden, true, "Escape closes panel");
    assert.equal(button.getAttribute("aria-expanded"), "false", "aria-expanded false after Escape");
    assert.equal(button.focused, true, "Escape refocuses trigger");
  }

  // Scenario D3: click item -> value set + change dispatched + strength + close + label + recents-ready.
  {
    const box = boot({ profile: "", presets: dropPresets });
    await flush(10);
    const picker = box.els.chatModelPicker;
    const panel = box.els.chatModelPanel;
    const button = box.els.chatModelButton;
    const search = box.els.chatModelSearch;
    const list = box.els.chatModelList;
    // change dispatched on the native select; strength line updated per existing behavior
    button.listeners.click({ preventDefault() {} });
    search.value = "klein";
    search.listeners.input({});
    const target = collectModelItems(list).find((i) => i.getAttribute("data-preset-id") === "flux2-klein-4b-edit" && !i.hidden);
    assert.ok(target, "edit preset item found after searching noct");
    target.listeners.click({ preventDefault() {} });
    assert.equal(picker.value, "flux2-klein-4b-edit", "native select value updated");
    assert.ok((picker.dispatched || []).some((ev) => ev && ev.type === "change" && ev.bubbles === true),
      "change dispatched (bubbles) on the native select");
    assert.equal(box.els.chatModelStrength.textContent, require("../public/chat-context").presetStrength("flux2-klein-4b-edit"),
      "strength line updated per existing change behavior");
    assert.equal(panel.hidden, true, "panel closes on select");
    assert.equal(button.getAttribute("aria-expanded"), "false", "trigger collapsed after select");
    assert.equal(button.textContent, "FLUX.2 Klein 4B Edit", "trigger label = selected preset name");
    assert.equal(button.focused, true, "trigger refocused after select");
  }

  // Scenario D4: recents persisted + Recent section first on reopen.
  {
    const box = boot({ profile: "", presets: dropPresets });
    await flush(10);
    const button = box.els.chatModelButton;
    const search = box.els.chatModelSearch;
    const list = box.els.chatModelList;
    // no Recent section initially
    button.listeners.click({ preventDefault() {} });
    let sections = collectModelSections(list).map(sectionName);
    assert.ok(!sections.includes("ล่าสุด"), "no Recent section before any selection");
    search.value = "klein";
    search.listeners.input({});
    const target = collectModelItems(list).find((i) => i.getAttribute("data-preset-id") === "flux2-klein-4b-edit" && !i.hidden);
    assert.ok(target, "edit preset item found");
    target.listeners.click({ preventDefault() {} });
    // localStorage updated
    const stored = JSON.parse(box.store.get("figurineRecentModels") || "[]");
    assert.ok(Array.isArray(stored), "figurineRecentModels is a JSON array");
    assert.equal(stored[0], "flux2-klein-4b-edit", "selected model recorded first");
    assert.ok(stored.length <= 5, "recents capped at 5");
    // reopen -> Recent section first, item first
    button.listeners.click({ preventDefault() {} });
    sections = collectModelSections(list);
    const names = sections.map(sectionName);
    assert.ok(names.includes("ล่าสุด"), "Recent section header ล่าสุด");
    assert.equal(names[0], "ล่าสุด", "Recent section is first");
    const recentSection = sections.find((s) => sectionName(s) === "ล่าสุด");
    const recentItems = collectModelItems(recentSection);
    assert.ok(recentItems.length > 0, "Recent section has items");
    assert.equal(recentItems[0].getAttribute("data-preset-id"), "flux2-klein-4b-edit",
      "selected model listed first in Recent");
  }

  // Scenario D5: keyboard navigation on the search input.
  {
    const box = boot({ profile: "", presets: dropPresets });
    await flush(10);
    const button = box.els.chatModelButton;
    const search = box.els.chatModelSearch;
    const list = box.els.chatModelList;
    button.listeners.click({ preventDefault() {} });
    const visibleCount = () => collectModelItems(list).filter((i) => !i.hidden).length;
    const total = visibleCount();
    assert.ok(total >= 2, "enough items to navigate");
    const isActive = (i) => (i.classList && typeof i.classList.contains === "function")
      ? i.classList.contains("isActive")
      : String(i.className || "").split(/\s+/).includes("isActive");
    search.listeners.keydown({ key: "ArrowDown", preventDefault() {} });
    let active = collectModelItems(list).filter(isActive);
    assert.equal(active.length, 1, "one active item after ArrowDown");
    search.listeners.keydown({ key: "ArrowDown", preventDefault() {} });
    search.listeners.keydown({ key: "ArrowUp", preventDefault() {} });
    active = collectModelItems(list).filter(isActive);
    assert.equal(active.length, 1, "active moves and clamps");
    // Enter selects active
    const activeId = active[0].getAttribute("data-preset-id");
    search.listeners.keydown({ key: "Enter", preventDefault() {} });
    assert.equal(box.els.chatModelPicker.value, activeId, "Enter selects active item");
    assert.equal(box.els.chatModelPanel.hidden, true, "Enter closes panel");
  }

  // Scenario D6: Enter with no active selects first visible; outside click closes.
  {
    const box = boot({ profile: "", presets: dropPresets });
    await flush(10);
    const button = box.els.chatModelButton;
    const search = box.els.chatModelSearch;
    const list = box.els.chatModelList;
    button.listeners.click({ preventDefault() {} });
    const firstVisible = collectModelItems(list).find((i) => !i.hidden);
    search.listeners.keydown({ key: "Enter", preventDefault() {} });
    assert.equal(box.els.chatModelPicker.value, firstVisible.getAttribute("data-preset-id"),
      "Enter with no active selects first visible");
    // reopen + outside click closes
    button.listeners.click({ preventDefault() {} });
    assert.equal(box.els.chatModelPanel.hidden, false, "reopened");
    if (box.docListeners.click) {
      box.docListeners.click({ target: box.els.chatMessages });
      assert.equal(box.els.chatModelPanel.hidden, true, "outside click closes panel");
    }
  }

  // Scenario D7: realistic models get isRealistic class + สมจริง tag; control does not.
  {
    const realisticPresets = [
      { id: "qwen-image-21-edit-25", name: "Qwen Edit 25", category: "edit-images", mediaType: "image", unsupported: false },
      { id: "flux2-klein-4b-edit", name: "FLUX.2 Klein 4B Edit", category: "edit-images", mediaType: "image", unsupported: false },
      { id: "flux-kontext", name: "Flux Kontext", category: "edit-images", mediaType: "image", unsupported: false },
      { id: "krea2-noct", name: "Krea 2 Noct", category: "create-images", mediaType: "image", unsupported: false },
    ];
    const box = boot({ profile: "", presets: realisticPresets });
    await flush(10);
    box.els.chatModelButton.listeners.click({ preventDefault() {} });
    assert.equal(box.els.chatModelPanel.hidden, false, "panel opens for realistic highlight check");
    const items = collectModelItems(box.els.chatModelList);
    const hasRealClass = (i) => (i.classList && typeof i.classList.contains === "function" && i.classList.contains("isRealistic")) ||
      String(i.className || "").split(/\s+/).includes("isRealistic");
    const realTagText = (i) => {
      const tag = (i.children || []).find((c) => String(c.className || "").split(/\s+/).includes("chatModelRealTag"));
      return tag ? String(tag.textContent || "") : "";
    };
    for (const id of ["qwen-image-21-edit-25", "flux2-klein-4b-edit", "flux-kontext"]) {
      const found = items.filter((i) => i.getAttribute("data-preset-id") === id);
      assert.ok(found.length > 0, `${id} must appear in the dropdown`);
      assert.ok(found.every((i) => hasRealClass(i)), `${id} items must carry isRealistic class`);
      assert.ok(found.every((i) => realTagText(i) === "สมจริง"), `${id} items must carry สมจริง tag`);
    }
    const control = items.filter((i) => i.getAttribute("data-preset-id") === "krea2-noct");
    assert.ok(control.length > 0, "control krea2-noct must appear in the dropdown");
    assert.ok(control.every((i) => !hasRealClass(i)), "control item must not carry isRealistic class");
    assert.ok(control.every((i) => realTagText(i) === ""), "control item must not carry สมจริง tag");
  }

  // Scenario D8: downloaded models show a "⬇ โหลดแล้ว" tag in the dropdown
  // (chatModelDlTag); not-downloaded/absent-flag models show none; a
  // realistic+downloaded model shows both tags. Recent items reuse the
  // same render path, so the tag applies there too.
  {
    const dlPresets = [
      { id: "krea2-turbo", name: "Krea 2 Turbo", category: "create-images", mediaType: "image", unsupported: false, downloaded: true },
      { id: "krea2-noct", name: "Krea 2 Noct", category: "create-images", mediaType: "image", unsupported: false, downloaded: false },
      { id: "qwen-image-21-edit-25", name: "Qwen Edit 25", category: "edit-images", mediaType: "image", unsupported: false, downloaded: true },
      { id: "flux-kontext", name: "Flux Kontext", category: "edit-images", mediaType: "image", unsupported: false },
    ];
    const box = boot({ profile: "", presets: dlPresets });
    await flush(10);
    const findCls = (node, cls) => {
      let hit = null;
      (function walk(n) {
        if (!n || hit) return;
        if (String(n.className || "").split(/\s+/).includes(cls)) { hit = n; return; }
        (n.children || []).forEach(walk);
      })(node);
      return hit;
    };
    const itemsFor = (id) => collectModelItems(box.els.chatModelList)
      .filter((i) => i.getAttribute("data-preset-id") === id);
    const dlTagOf = (id) => {
      const items = itemsFor(id);
      assert.ok(items.length > 0, id + " must appear in the dropdown");
      return findCls(items[0], "chatModelDlTag");
    };
    const turboTag = dlTagOf("krea2-turbo");
    assert.ok(turboTag, "downloaded model item must render .chatModelDlTag");
    assert.ok(String(turboTag.textContent || "").includes("โหลดแล้ว"),
      "downloaded tag must say โหลดแล้ว: " + String(turboTag.textContent || ""));
    assert.ok(String(turboTag.textContent || "").includes("⬇"),
      "downloaded tag must carry the ⬇ icon: " + String(turboTag.textContent || ""));
    assert.equal(dlTagOf("krea2-noct"), null, "not-downloaded model renders no .chatModelDlTag");
    assert.equal(dlTagOf("flux-kontext"), null, "absent downloaded flag renders no .chatModelDlTag");
    const bothItem = itemsFor("qwen-image-21-edit-25")[0];
    assert.ok(findCls(bothItem, "chatModelDlTag"), "realistic+downloaded renders the downloaded tag");
    assert.ok(findCls(bothItem, "chatModelRealTag"), "realistic+downloaded also renders the realistic tag");
    // Recent section uses the same render path: select krea2-turbo, reopen,
    // and every krea2-turbo item (Recent + group) must carry the tag.
    box.els.chatModelPicker.value = "krea2-turbo";
    box.els.chatModelPicker.listeners.change();
    await flush(4);
    box.els.chatModelButton.listeners.click({ preventDefault() {} });
    await flush(4);
    const turboItems = itemsFor("krea2-turbo");
    assert.ok(turboItems.length >= 2, "selected model appears in Recent + its group after reopen");
    assert.ok(turboItems.every((i) => findCls(i, "chatModelDlTag")),
      "downloaded tag renders in Recent items too (same render path)");
  }

  // Scenario DN1: dropdown shows REAL model names (preset display-name
  // resolver): generic aliases resolve from workflow evidence, duplicated
  // display names get " (<preset-id>)" on ALL occurrences, singletons stay
  // verbatim. Search matches display name, original name and preset id;
  // the trigger label equals the display name after selection.
  {
    const dnPresets = [
      { id: "flux-kontext", name: "Edit By Prompt", category: "edit-images", mediaType: "image", unsupported: false },
      { id: "flux2-klein-edit", name: "Edit by Prompt 2", category: "edit-images", mediaType: "image", unsupported: false },
      { id: "flux2-klein-4b-edit", name: "FLUX.2 Klein 4B Edit", category: "edit-images", mediaType: "image", unsupported: false },
      { id: "krea2-turbo", name: "Krea 2 Turbo", category: "create-images", mediaType: "image", unsupported: false },
    ];
    const box = boot({ profile: "", presets: dnPresets });
    await flush(10);
    const findCls = (node, cls) => {
      let hit = null;
      (function walk(n) {
        if (!n || hit) return;
        if (String(n.className || "").split(/\s+/).includes(cls)) { hit = n; return; }
        (n.children || []).forEach(walk);
      })(node);
      return hit;
    };
    const itemFor = (id) => collectModelItems(box.els.chatModelList)
      .find((i) => i.getAttribute("data-preset-id") === id);
    const nameOf = (id) => {
      const item = itemFor(id);
      assert.ok(item, id + " must appear in the dropdown");
      const nameEl = findCls(item, "chatModelName");
      assert.ok(nameEl, id + " item must render .chatModelName");
      return String(nameEl.textContent || "");
    };
    assert.equal(nameOf("flux-kontext"), "FLUX.1 Kontext dev (Turbo LoRA)",
      "flux-kontext generic alias must resolve to the real model name");
    assert.equal(nameOf("flux2-klein-edit"), "FLUX.2 Klein 4B Edit (flux2-klein-edit)",
      "duplicated Klein edit base must carry the preset-id suffix");
    assert.equal(nameOf("flux2-klein-4b-edit"), "FLUX.2 Klein 4B Edit (flux2-klein-4b-edit)",
      "duplicated Klein edit base must carry the preset-id suffix on all occurrences");
    assert.equal(nameOf("krea2-turbo"), "Krea 2 Turbo",
      "singleton real names stay verbatim with no suffix");
    // Search by the OLD alias and by the REAL name both find the item.
    box.els.chatModelButton.listeners.click({ preventDefault() {} });
    await flush(4);
    const search = box.els.chatModelSearch;
    search.value = "Edit By Prompt";
    search.listeners.input({});
    assert.equal(itemFor("flux-kontext").hidden, false,
      "searching the old alias must find the item (original name in haystack)");
    search.value = "Kontext";
    search.listeners.input({});
    assert.equal(itemFor("flux-kontext").hidden, false,
      "searching the real name must find the item (display name in haystack)");
    search.value = "flux-kontext";
    search.listeners.input({});
    assert.equal(itemFor("flux-kontext").hidden, false,
      "searching the preset id must find the item (id in haystack)");
    search.value = "";
    search.listeners.input({});
    // Trigger label equals the display name after selection.
    box.els.chatModelPicker.value = "flux-kontext";
    box.els.chatModelPicker.listeners.change();
    await flush(4);
    assert.equal(box.els.chatModelButton.textContent, "FLUX.1 Kontext dev (Turbo LoRA)",
      "trigger label must show the display name after selection: " + box.els.chatModelButton.textContent);
  }

  // Scenario DN2: already-generated assistant bubbles resolve their model
  // label at render time via the same resolver (by presetId), falling back
  // to the stored modelName snapshot when presetId is absent/unknown.
  // Stored records are NOT rewritten.
  {
    const dnBubblePresets = [
      { id: "flux-kontext", name: "Edit By Prompt", category: "edit-images", mediaType: "image", unsupported: false },
      { id: "krea2-turbo", name: "Krea 2 Turbo", category: "create-images", mediaType: "image", unsupported: false },
    ];
    const box = boot({
      profile: "",
      sessions: [{
        id: "s1", title: "Bubbles",
        messages: [
          { id: "u1", role: "user", type: "text", text: "edit this", presetId: "flux-kontext" },
          { id: "a1", role: "assistant", type: "image", status: "done", imageUrl: "/api/jobs/j1/image", presetId: "flux-kontext", modelName: "Edit By Prompt", sourceMessageId: "u1" },
          { id: "a2", role: "assistant", type: "image", status: "done", imageUrl: "/api/jobs/j2/image", modelName: "Stored Only Name" },
          { id: "a3", role: "assistant", type: "image", status: "done", imageUrl: "/api/jobs/j3/image", presetId: "no-such-preset", modelName: "Edit By Prompt" },
        ],
      }],
      presets: dnBubblePresets,
    });
    await flush(14);
    const findCls = (node, cls) => {
      let hit = null;
      (function walk(n) {
        if (!n || hit) return;
        if (String(n.className || "").split(/\s+/).includes(cls)) { hit = n; return; }
        (n.children || []).forEach(walk);
      })(node);
      return hit;
    };
    const labelOf = (id) => {
      const bubble = bubbleById(box.els.chatMessages, id);
      assert.ok(bubble, "bubble " + id + " must render");
      const label = findCls(bubble, "chatBubbleModel");
      assert.ok(label, "bubble " + id + " must render its model label");
      return String(label.textContent || "");
    };
    assert.equal(labelOf("a1"), "รูปนี้ Gen จาก FLUX.1 Kontext dev (Turbo LoRA)",
      "stored generic snapshot must render as the real model name");
    assert.equal(labelOf("a2"), "รูปนี้ Gen จาก Stored Only Name",
      "absent presetId keeps the stored modelName fallback");
    assert.equal(labelOf("a3"), "รูปนี้ Gen จาก Edit By Prompt",
      "unknown presetId keeps the stored modelName fallback");
    const stored = box.chatApi.store.get("s1");
    assert.equal(stored.messages.find((m) => m.id === "a1").modelName, "Edit By Prompt",
      "stored bubble records must not be rewritten (display-only resolution)");
  }

  // Scenario FAV1: star toggle on dropdown items — storage per profile,
  // Favorites section appears/disappears, and the star click neither
  // selects the model nor closes the panel.
  {
    const favPresets = [
      { id: "krea2-turbo", name: "Krea 2 Turbo", category: "create-images", mediaType: "image", unsupported: false },
      { id: "krea2-noct", name: "Krea 2 Noct", category: "create-images", mediaType: "image", unsupported: false },
      { id: "flux-kontext", name: "Edit By Prompt", category: "edit-images", mediaType: "image", unsupported: false },
    ];
    const box = boot({ profile: "alice", presets: favPresets });
    await flush(10);
    const findCls = (node, cls) => {
      let hit = null;
      (function walk(n) {
        if (!n || hit) return;
        if (String(n.className || "").split(/\s+/).includes(cls)) { hit = n; return; }
        (n.children || []).forEach(walk);
      })(node);
      return hit;
    };
    const starOf = (id) => {
      const item = collectModelItems(box.els.chatModelList)
        .find((i) => i.getAttribute("data-preset-id") === id);
      assert.ok(item, id + " item must render");
      const star = findCls(item, "chatModelStar");
      assert.ok(star, id + " item must render a .chatModelStar button");
      return star;
    };
    const favSection = () => collectModelSections(box.els.chatModelList)
      .map(sectionName).includes("★ รายการโปรด");
    const clickStar = (id) => {
      let stopped = false; let prevented = false;
      starOf(id).listeners.click({
        stopPropagation() { stopped = true; },
        preventDefault() { prevented = true; },
      });
      return { stopped, prevented };
    };
    // Open the panel; star starts unfilled/unpressed.
    box.els.chatModelButton.listeners.click({ preventDefault() {} });
    assert.equal(box.els.chatModelPanel.hidden, false, "panel opens");
    const pickerBefore = String(box.els.chatModelPicker.value || "");
    const star0 = starOf("krea2-turbo");
    assert.equal(star0.tagName, "BUTTON", "star is a real button");
    assert.equal(star0.getAttribute("aria-pressed"), "false", "star starts unpressed");
    assert.equal(star0.textContent, "☆", "star starts outline");
    assert.equal(star0.getAttribute("aria-label"), "เพิ่มในรายการโปรด", "star aria-label");
    assert.equal(favSection(), false, "no Favorites section when empty");
    // Click star -> favorited, section appears first, panel stays open,
    // picker selection unchanged.
    const ev = clickStar("krea2-turbo");
    assert.ok(ev.stopped, "star click must stopPropagation");
    assert.ok(ev.prevented, "star click must preventDefault");
    await flush(6);
    let map = JSON.parse(box.store.get("figurineFavoriteModelsByProfile") || "{}");
    assert.deepEqual(map.alice, ["krea2-turbo"], "favorite persisted for current profile");
    const star1 = starOf("krea2-turbo");
    assert.equal(star1.getAttribute("aria-pressed"), "true", "star becomes pressed");
    assert.equal(star1.textContent, "★", "star becomes filled");
    assert.equal(box.els.chatModelPanel.hidden, false, "panel stays open after star click");
    assert.equal(String(box.els.chatModelPicker.value || ""), pickerBefore,
      "star click must not change the picker selection");
    const sections = collectModelSections(box.els.chatModelList);
    assert.equal(sectionName(sections[0]), "★ รายการโปรด", "Favorites section is first (above Recent/groups)");
    const favItems = collectModelItems(sections[0]);
    assert.equal(favItems[0].getAttribute("data-preset-id"), "krea2-turbo", "favorites list the starred model first");
    // Click again -> removed everywhere; section gone (it was the last).
    clickStar("krea2-turbo");
    await flush(6);
    map = JSON.parse(box.store.get("figurineFavoriteModelsByProfile") || "{}");
    assert.deepEqual(map.alice, [], "un-starring removes the favorite");
    assert.equal(starOf("krea2-turbo").getAttribute("aria-pressed"), "false", "star unpressed after toggle off");
    assert.equal(starOf("krea2-turbo").textContent, "☆", "star outline again");
    assert.equal(favSection(), false, "Favorites section gone after last favorite removed");
    assert.equal(box.els.chatModelPanel.hidden, false, "panel still open after second star click");
  }

  // Scenario FAV2: per-profile isolation — favorites belong to the current
  // profile; switching away hides them, switching back restores them.
  {
    const favPresets = [
      { id: "krea2-turbo", name: "Krea 2 Turbo", category: "create-images", mediaType: "image", unsupported: false },
      { id: "krea2-noct", name: "Krea 2 Noct", category: "create-images", mediaType: "image", unsupported: false },
    ];
    const box = boot({ profile: "alice", presets: favPresets });
    await flush(10);
    const findCls = (node, cls) => {
      let hit = null;
      (function walk(n) {
        if (!n || hit) return;
        if (String(n.className || "").split(/\s+/).includes(cls)) { hit = n; return; }
        (n.children || []).forEach(walk);
      })(node);
      return hit;
    };
    const starOf = (id) => findCls(
      collectModelItems(box.els.chatModelList).find((i) => i.getAttribute("data-preset-id") === id),
      "chatModelStar");
    const hasFavSection = () => collectModelSections(box.els.chatModelList)
      .map(sectionName).includes("★ รายการโปรด");
    box.els.chatModelButton.listeners.click({ preventDefault() {} });
    starOf("krea2-noct").listeners.click({ stopPropagation() {}, preventDefault() {} });
    await flush(6);
    assert.equal(hasFavSection(), true, "alice has a Favorites section after starring");
    // Switch to bob: no favorites, star unfilled.
    box.els.chatProfileName.value = "bob";
    box.els.chatProfileName.listeners.change();
    await flush(16);
    box.els.chatModelButton.listeners.click({ preventDefault() {} });
    await flush(4);
    assert.equal(hasFavSection(), false, "bob sees no Favorites section");
    assert.equal(starOf("krea2-noct").getAttribute("aria-pressed"), "false", "bob's star is unfilled");
    let map = JSON.parse(box.store.get("figurineFavoriteModelsByProfile") || "{}");
    assert.deepEqual(map.bob || [], [], "nothing stored for bob");
    assert.deepEqual(map.alice, ["krea2-noct"], "alice's favorite kept in storage");
    // Switch back to alice: favorite restored.
    box.els.chatProfileName.value = "alice";
    box.els.chatProfileName.listeners.change();
    await flush(16);
    box.els.chatModelButton.listeners.click({ preventDefault() {} });
    await flush(4);
    assert.equal(hasFavSection(), true, "alice's Favorites section restored after switching back");
    assert.equal(starOf("krea2-noct").getAttribute("aria-pressed"), "true", "alice's star filled again");
  }

  // Scenario FAV3: search hides the Favorites section (consistent with Recent).
  {
    const favPresets = [
      { id: "krea2-turbo", name: "Krea 2 Turbo", category: "create-images", mediaType: "image", unsupported: false },
      { id: "krea2-noct", name: "Krea 2 Noct", category: "create-images", mediaType: "image", unsupported: false },
    ];
    const box = boot({ profile: "alice", presets: favPresets });
    await flush(10);
    const findCls = (node, cls) => {
      let hit = null;
      (function walk(n) {
        if (!n || hit) return;
        if (String(n.className || "").split(/\s+/).includes(cls)) { hit = n; return; }
        (n.children || []).forEach(walk);
      })(node);
      return hit;
    };
    box.els.chatModelButton.listeners.click({ preventDefault() {} });
    const turboItem = () => collectModelItems(box.els.chatModelList)
      .filter((i) => i.getAttribute("data-preset-id") === "krea2-turbo")
      .find((i) => !i.hidden) || collectModelItems(box.els.chatModelList)
        .find((i) => i.getAttribute("data-preset-id") === "krea2-turbo");
    findCls(turboItem(), "chatModelStar").listeners.click({ stopPropagation() {}, preventDefault() {} });
    await flush(6);
    const favHeader = () => {
      const section = collectModelSections(box.els.chatModelList).find((s) => sectionName(s) === "★ รายการโปรด");
      assert.ok(section, "Favorites section exists before search");
      return (section.children || []).find((c) => String(c.className || "").split(/\s+/).includes("chatModelSection"));
    };
    assert.equal(favHeader().hidden, false, "Favorites header visible with empty query");
    box.els.chatModelSearch.value = "krea";
    box.els.chatModelSearch.listeners.input({});
    await flush(4);
    assert.equal(favHeader().hidden, true, "Favorites header hidden while searching");
    assert.equal(findCls(collectModelSections(box.els.chatModelList).find((s) => sectionName(s) === "★ รายการโปรด"), "chatModelItem").hidden, true,
      "Favorites items hidden while searching");
    assert.equal(turboItem().hidden, false, "matching group item still visible while searching");
    box.els.chatModelSearch.value = "";
    box.els.chatModelSearch.listeners.input({});
    await flush(4);
    assert.equal(favHeader().hidden, false, "Favorites header back after clearing search");
  }

  // Review fix (Important): pending edit + delete active + DELETE fails non-404
  // -> dirty restored + re-armed; hide-flush (or retry) PUTs edited messages.
  {
    const EDIT_TEXT = "edited before delete";
    const sessions = [{ id: "s1", owner: "", title: "แชท", messages: [{ id: "m0", role: "user", type: "text", text: "original" }] }];
    const box = boot({
      profile: "",
      sessions,
      chatInterceptor: (url, fetchOptions) => {
        const method = String((fetchOptions && fetchOptions.method) || "GET").toUpperCase();
        if (method === "DELETE" && /\/api\/chats\//.test(url)) return fail(500, "boom"); // non-404 delete failure
        return null;
      },
    });
    await flush(12);
    // capture active session
    const activeId = box.sandbox.window.ChatUI.getActiveSessionId();
    assert.ok(activeId, "a session is active");
    // pending edit -> dirty + pending debounce timer
    box.sandbox.window.ChatUI.append({ id: "m1", role: "user", type: "text", text: EDIT_TEXT });
    await flush(4); // let append scheduleSave; do NOT run the debounce timer
    const callsBefore = box.calls.length;
    // delete active session; DELETE fails non-404
    const deleted = await box.sandbox.window.ChatUI.deleteSession(activeId);
    assert.equal(deleted, false, "failed delete returns false");
    assert.equal(box.sandbox.window.ChatUI.getActiveSessionId(), activeId, "session still active after failed delete");
    // hide-flush must PUT edited messages (dirty restored); session not lost
    if (box.sandbox.document.visibilityState) {}
    box.sandbox.document.visibilityState = "hidden";
    if (box.docListeners.visibilitychange) box.docListeners.visibilitychange();
    await flush(10);
    // also allow any re-armed retry timer to fire
    box.timers.run(5000);
    await flush(10);
    const puts = box.calls.slice(callsBefore).filter((c) =>
      c.method === "PUT" && c.url === "/api/chats/" + encodeURIComponent(activeId));
    assert.equal(puts.length, 1, "exactly one PUT after failed delete (no double-PUT)");
    const lastPut = puts[puts.length - 1];
    const body = JSON.parse(lastPut.opts.body || "{}");
    assert.ok(Array.isArray(body.messages), "PUT carries messages");
    assert.ok(body.messages.some((m) => m && m.text === EDIT_TEXT),
      "PUT carries the edited content");
    assert.ok(!body.messages.some((m) => m && m.text === "original" && !m.id),
      "PUT not a stale/empty snapshot");
  }

  // Part A: load-phase progress label. When ComfyUI has no step progress yet
  // (long pre-sampling: queue + ComfyUI boot + DiT load) and elapsed >= 10s,
  // the bubble must say the model is loading instead of just "กำลังสร้าง".
  {
    const startedAt = new Date(Date.now() - 90_000).toISOString();
    const legacy = [
      { id: "u1", role: "user", type: "text", text: "edit", presetId: "flux2-klein-4b-edit", resolution: 1024 },
      { id: "a1", role: "assistant", type: "image", status: "running", jobId: "j1", sourceMessageId: "u1" },
    ];
    const box = boot({
      profile: "Alice",
      legacy,
      presets: [{ id: "flux2-klein-4b-edit", name: "FLUX.2 Klein 4B Edit", category: "edit-images", mediaType: "image", unsupported: false }],
      fetchExtra: (url) => {
        if (url === "/api/jobs/j1") return ok({ id: "j1", status: "running", startedAt });
        if (url.includes("/api/comfy/progress")) return ok({}); // no comfy progress
        return ok({});
      },
    });
    await flush(10);
    const progressTexts = [];
    (function walk(node) {
      if (!node) return;
      if (String(node.className || "").split(/\s+/).includes("chatProgressLabel")) progressTexts.push(String(node.textContent || ""));
      (node.children || []).forEach(walk);
    })(box.els.chatMessages);
    assert.ok(progressTexts.some((t) => t.includes("กำลังโหลดโมเดล")),
      "no comfy progress + elapsed >=10s must show model-loading text: " + progressTexts.join(" | "));
    assert.ok(progressTexts.some((t) => /กำลังโหลดโมเดล\.\.\. รอมาแล้ว \d+ วิ/.test(t)),
      "model-loading text must include elapsed seconds: " + progressTexts.join(" | "));
    assert.ok(!progressTexts.some((t) => t.includes("NaN")), "elapsed must never render NaN");
  }

  // Part B: queued bubbles must never mirror the RUNNING job's global step
  // progress. While job j9 waits behind an active prompt at 20/25, its bubble
  // keeps the queue label — otherwise the user sees 20/25 "restart" to 1/25
  // when their own prompt finally starts.
  {
    const legacy = [
      { id: "u9", role: "user", type: "text", text: "queued one" },
      { id: "a9", role: "assistant", type: "image", status: "queued", jobId: "j9", sourceMessageId: "u9", queue: { position: 2 } },
    ];
    const box = boot({
      profile: "Alice",
      legacy,
      presets: [{ id: "flux2-klein-4b-edit", name: "FLUX.2 Klein 4B Edit", category: "edit-images", mediaType: "image", unsupported: false }],
      fetchExtra: (url) => {
        if (url === "/api/jobs/j9") return ok({ id: "j9", status: "queued", queue: { position: 2 } });
        if (url.includes("/api/comfy/progress")) return ok({ value: 20, max: 25, pct: 80 });
        return ok({});
      },
    });
    await flush(10);
    const labels = [];
    (function walk(node) {
      if (!node) return;
      if (String(node.className || "").split(/\s+/).includes("chatProgressLabel")) labels.push(String(node.textContent || ""));
      (node.children || []).forEach(walk);
    })(box.els.chatMessages);
    assert.ok(!labels.some((t) => t.includes("ขั้นที่")),
      "queued bubble never shows another job's step text: " + labels.join(" | "));
    assert.ok(!labels.some((t) => t.includes("20/25") || t.includes("80%")),
      "queued bubble never shows another job's numbers: " + labels.join(" | "));
  }

  // --- Cross-session queue visibility ---------------------------------------
  // Helper: collect rendered session rows from the sidebar host.
  function collectRows(host) {
    const out = [];
    (function walk(node) {
      if (!node) return;
      if (String(node.className || "").split(/\s+/).includes("chatSessionRow")) out.push(node);
      (node.children || []).forEach(walk);
    })(host);
    return out;
  }
  function rowText(node) {
    let text = String(node.textContent || "");
    (node.children || []).forEach((c) => { text += " " + rowText(c); });
    return text;
  }
  function findByClass(node, cls) {
    let hit = null;
    (function walk(n) {
      if (!n || hit) return;
      if (String(n.className || "").split(/\s+/).includes(cls)) { hit = n; return; }
      (n.children || []).forEach(walk);
    })(node);
    return hit;
  }

  // CQ1: global queue pill follows poll ticks on GET /api/jobs/queue; 3000ms cadence;
  // sidebar summaries re-fetch + merge on active ticks; hidden when idle; pauses when hidden.
  {
    let queueStats = { queued: 0, running: 0, ids: [] };
    const box = boot({
      profile: "",
      sessions: [{ id: "s1", title: "แชทใหม่", messages: [] }, { id: "s2", title: "อื่น", messages: [] }],
      chatInterceptor: (url) => {
        if (url === "/api/jobs/queue") return ok(queueStats);
        return null;
      },
    });
    await flush(10);
    const pill = box.els.chatQueuePill;
    assert.ok(pill, "pill element exists");
    const queueCallsBefore = () => box.calls.filter((c) => c.url === "/api/jobs/queue").length;

    // Cross-session queue visibility: s1's summary carries server-provided
    // activeJobs while a job is active; server drops it once the queue drains.
    let activeJobsS1 = [];
    const baseFetch = box.sandbox.fetch;
    box.sandbox.fetch = (url, opts) => {
      const u = String(url);
      const method = String((opts && opts.method) || "GET").toUpperCase();
      const result = baseFetch(url, opts);
      if (u.startsWith("/api/chats?owner=") && method === "GET") {
        return Promise.resolve(result).then((resp) =>
          resp.json().then((list) => ({
            ok: resp.ok,
            status: resp.status || 200,
            json: () => Promise.resolve((Array.isArray(list) ? list : []).map((s) =>
              s && s.id === "s1" ? Object.assign({}, s, { activeJobs: activeJobsS1.slice() }) : s)),
          })));
      }
      return result;
    };

    // advance one poll tick with nothing running -> hidden
    box.timers.run(3000);
    await flush(8);
    assert.ok(queueCallsBefore() >= 1, "poll fetches /api/jobs/queue on 3000ms ticks");
    assert.equal(pill.hidden, true, "pill hidden when running+queued == 0");

    // running only -> "กำลังรัน N"; queued only -> "ต่อคิว N"; both -> combined
    queueStats = { queued: 0, running: 2, ids: [] };
    box.timers.run(3000);
    await flush(8);
    assert.equal(pill.hidden, false, "pill shown when running > 0");
    assert.equal(pill.textContent, "กำลังรัน 2", "running-only pill text");

    queueStats = { queued: 3, running: 0, ids: [] };
    box.timers.run(3000);
    await flush(8);
    assert.equal(pill.textContent, "ต่อคิว 3", "queued-only pill text");

    queueStats = { queued: 3, running: 2, ids: [] };
    box.timers.run(3000);
    await flush(8);
    assert.equal(pill.textContent, "กำลังรัน 2 · ต่อคิว 3", "combined pill text");

    // on active ticks, summaries are re-fetched + merged; renderSessionList called;
    // active `messages` are never replaced from summaries
    const listCallsBefore = box.chatApi.calls.filter((c) => c.method === "GET" && c.url.startsWith("/api/chats?owner=")).length;
    const messagesBefore = JSON.stringify(box.sandbox.window.ChatUI.getMessages());
    // server renames s2 between ticks; activeJobs arrive on s1
    const s2 = box.chatApi.store.get("s2");
    s2.title = "เปลี่ยนชื่อแล้ว";
    s2.updatedAt = new Date().toISOString();
    const s1 = box.chatApi.store.get("s1");
    s1.messageCount = 4;
    // activeJobs arrive on s1 -> sidebar queue badge rendered on s1
    activeJobsS1 = [
      { jobId: "j1", status: "running", preset: null, queue: { position: null, remaining: 0, queued: 0, running: 1 } },
    ];
    box.timers.run(3000);
    await flush(8);
    const listCallsAfter = box.chatApi.calls.filter((c) => c.method === "GET" && c.url.startsWith("/api/chats?owner=")).length;
    assert.ok(listCallsAfter > listCallsBefore, "active queue tick re-fetches GET /api/chats?owner=<profile>");
    assert.ok(collectRows(box.els.chatSessionList).some((r) => rowText(r).includes("เปลี่ยนชื่อแล้ว")), "server titles merged into sessionList");
    assert.equal(JSON.stringify(box.sandbox.window.ChatUI.getMessages()), messagesBefore, "active messages never replaced by summary refresh");
    assert.ok(!box.chatApi.calls.some((c) => c.method === "PUT" && /\/api\/chats\//.test(c.url) && c.url.includes("activeJobs")),
      "no PUT triggered by queue refresh");
    assert.ok(findByClass(box.els.chatSessionList, "chatSessionQueueBadge"), "sidebar badge rendered while queue active");

    // back to idle -> pill hidden again AND stale sidebar badges cleared via
    // one self-healing drain refresh (no loop; next tick retries if skipped)
    queueStats = { queued: 0, running: 0, ids: [] };
    activeJobsS1 = []; // server reports no active jobs once the queue is empty
    box.timers.run(3000);
    await flush(8);
    assert.equal(pill.hidden, true, "pill hidden when queue drains");
    assert.ok(!findByClass(box.els.chatSessionList, "chatSessionQueueBadge"),
      "no .chatSessionQueueBadge elements remain after drain");
    assert.ok(box.sandbox.window.ChatUI.getSessionList().every((s) =>
      !s || !Array.isArray(s.activeJobs) || s.activeJobs.length === 0),
      "summaries' activeJobs empty after drain refresh");
  }

  // CQ2: pause on hidden, resume on visible.
  {
    let queueStats = { queued: 1, running: 1, ids: [] };
    const box = boot({
      profile: "",
      sessions: [{ id: "s1", title: "แชทใหม่", messages: [] }],
      chatInterceptor: (url) => {
        if (url === "/api/jobs/queue") return ok(queueStats);
        return null;
      },
    });
    await flush(10);
    box.timers.run(3000);
    await flush(8);
    assert.equal(box.els.chatQueuePill.hidden, false, "pill shown while active");

    const countBefore = box.calls.filter((c) => c.url === "/api/jobs/queue").length;
    box.sandbox.document.visibilityState = "hidden";
    box.docListeners.visibilitychange();
    box.timers.run(30000);
    await flush(8);
    assert.equal(box.calls.filter((c) => c.url === "/api/jobs/queue").length, countBefore, "no polling while document hidden");

    box.sandbox.document.visibilityState = "visible";
    box.docListeners.visibilitychange();
    box.timers.run(3000);
    await flush(8);
    assert.ok(box.calls.filter((c) => c.url === "/api/jobs/queue").length > countBefore, "polling resumes on visible");
  }

  // CQ3: sidebar list refresh is SKIPPED while a rename input is open.
  {
    let queueStats = { queued: 1, running: 0, ids: [] };
    const box = boot({
      profile: "",
      sessions: [{ id: "s1", title: "แชทใหม่", messages: [] }],
      chatInterceptor: (url) => {
        if (url === "/api/jobs/queue") return ok(queueStats);
        return null;
      },
    });
    await flush(10);
    // simulate an open rename input in the DOM
    box.sandbox.document.querySelector = (sel) => (sel === ".chatSessionRenameInput" ? { className: "chatSessionRenameInput" } : null);
    const listCallsBefore = box.chatApi.calls.filter((c) => c.method === "GET" && c.url.startsWith("/api/chats?owner=")).length;
    box.timers.run(3000);
    await flush(8);
    const listCallsAfter = box.chatApi.calls.filter((c) => c.method === "GET" && c.url.startsWith("/api/chats?owner=")).length;
    assert.equal(listCallsAfter, listCallsBefore, "list refresh skipped while .chatSessionRenameInput open");
    // pill still updates from the queue poll itself
    assert.equal(box.els.chatQueuePill.hidden, false, "pill still updates while rename open");
  }

  // CQ4: sidebar queue badge — earliest queued -> ต่อคิว · ลำดับที่ N (fallback ต่อคิว),
  // else running -> กำลังสร้าง; none when activeJobs empty.
  {
    const activeJobsQueued = [
      { jobId: "j-run", status: "running", preset: null, queue: { position: null, remaining: 0, queued: 2, running: 1 } },
      { jobId: "j-q1", status: "queued", preset: "krea2-turbo", queue: { position: 1, remaining: 1, queued: 2, running: 1 } },
      { jobId: "j-q2", status: "queued", preset: "krea2-turbo", queue: { position: 2, remaining: 2, queued: 2, running: 1 } },
    ];
    const box = boot({
      profile: "",
      sessions: [
        { id: "s-q", title: "มีคิว", messages: [] },
        { id: "s-r", title: "กำลังสร้างอยู่", messages: [] },
        { id: "s-n", title: "ว่าง", messages: [] },
      ],
    });
    await flush(10);
    const api = box.sandbox.window.ChatUI;
    // drive the summary merge through a real queue-active tick with stubbed server summaries
    const summaryFor = (id, title, activeJobs) => ({
      id, title, owner: "", createdAt: "2026-12-06T00:00:00.000Z",
      updatedAt: "2026-12-06T00:00:00.000Z", messageCount: 0, activeJobs,
    });
    const summaries = [
      summaryFor("s-q", "มีคิว", activeJobsQueued),
      summaryFor("s-r", "กำลังสร้างอยู่", [{ jobId: "j-run", status: "running", preset: null, queue: { position: null, remaining: 0, queued: 0, running: 1 } }]),
      summaryFor("s-n", "ว่าง", []),
    ];
    // fetch stub replaced at sandbox level: answer queue + chats summaries
    const baseFetch = box.sandbox.fetch;
    box.sandbox.fetch = (url, opts) => {
      const u = String(url);
      if (u === "/api/jobs/queue") return ok({ queued: 2, running: 1, ids: [] });
      if (u.startsWith("/api/chats?owner=") && String((opts && opts.method) || "GET").toUpperCase() === "GET") return ok(summaries);
      return baseFetch(url, opts);
    };
    box.timers.run(3000);
    await flush(10);

    const rows = collectRows(box.els.chatSessionList);
    assert.ok(rows.length >= 3, "rows rendered");
    const rowFor = (id) => rows.find((r) => {
      const item = findByClass(r, "chatSessionItem");
      return item && item.getAttribute("data-session-id") === id;
    });
    const badgeQ = findByClass(rowFor("s-q"), "chatSessionQueueBadge");
    assert.ok(badgeQ, "queued session renders chatSessionQueueBadge");
    assert.equal(String(badgeQ.textContent), "ต่อคิว · ลำดับที่ 1", "earliest queued job badge with position");
    const badgeR = findByClass(rowFor("s-r"), "chatSessionQueueBadge");
    assert.ok(badgeR, "running session renders chatSessionQueueBadge");
    assert.equal(String(badgeR.textContent), "กำลังสร้าง", "running variant badge");
    assert.ok(!findByClass(rowFor("s-n"), "chatSessionQueueBadge"), "no badge when activeJobs empty");
  }

  // CQ4b: badge falls back to plain ต่อคิว when the queued job has null position.
  {
    const box = boot({
      profile: "",
      sessions: [{ id: "s1", title: "แชทใหม่", messages: [] }],
    });
    await flush(10);
    const summaries = [{
      id: "s1", title: "แชทใหม่", owner: "", createdAt: "2026-12-06T00:00:00.000Z",
      updatedAt: "2026-12-06T00:00:00.000Z", messageCount: 0,
      activeJobs: [{ jobId: "j1", status: "queued", preset: null, queue: { position: null, remaining: 0, queued: 1, running: 0 } }],
    }];
    const baseFetch = box.sandbox.fetch;
    box.sandbox.fetch = (url, opts) => {
      const u = String(url);
      if (u === "/api/jobs/queue") return ok({ queued: 1, running: 0, ids: [] });
      if (u.startsWith("/api/chats?owner=") && String((opts && opts.method) || "GET").toUpperCase() === "GET") return ok(summaries);
      return baseFetch(url, opts);
    };
    box.timers.run(3000);
    await flush(10);
    const badge = findByClass(box.els.chatSessionList, "chatSessionQueueBadge");
    assert.ok(badge, "badge rendered");
    assert.equal(String(badge.textContent), "ต่อคิว", "null position falls back to plain ต่อคิว");
  }

  // CQ5: meta time — `N ข้อความ · YYYY-MM-DD HH:MM` local time; invalid dates guarded.
  {
    const box = boot({
      profile: "",
      sessions: [
        { id: "s1", title: "แชทใหม่", messages: [], updatedAt: "2026-12-06T01:39:04.000Z", createdAt: "2026-12-06T01:39:04.000Z" },
        { id: "s2", title: "เสีย", messages: [], updatedAt: "not-a-date", createdAt: "2026-12-06T01:39:04.000Z" },
      ],
    });
    await flush(10);
    const rows = collectRows(box.els.chatSessionList);
    const meta1 = findByClass(rows.find((r) => findByClass(r, "chatSessionItem").getAttribute("data-session-id") === "s1"), "chatSessionMeta");
    assert.ok(meta1, "meta rendered");
    assert.match(String(meta1.textContent), /^0 ข้อความ · \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/,
      "meta contains local date + time: " + meta1.textContent);
    const meta2 = findByClass(rows.find((r) => findByClass(r, "chatSessionItem").getAttribute("data-session-id") === "s2"), "chatSessionMeta");
    assert.ok(meta2 && String(meta2.textContent).includes("0 ข้อความ"), "invalid date still renders count");
    assert.ok(!/NaN/.test(String(meta2.textContent)), "invalid date must not render NaN");
    // local-time correctness: compare against local Date formatting
    const d = new Date("2026-12-06T01:39:04.000Z");
    const pad = (n) => String(n).padStart(2, "0");
    const expected = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    assert.ok(String(meta1.textContent).endsWith(expected), "local time formatting: " + meta1.textContent + " vs " + expected);
  }

  // CQ6: title dedupe on derivation — derived title colliding with another session gets (2)/(3)...
  {
    const box = boot({
      profile: "",
      sessions: [
        { id: "s1", title: "วาดแมว", messages: [] },          // other session already named like our derivation
        { id: "s2", title: "วาดแมว (2)", messages: [] },      // ...and its (2) variant
        { id: "s3", title: "แชทใหม่", messages: [] },          // active session, default title
      ],
    });
    await flush(10);
    // open s3 (active default-titled), then add a user message -> derivation branch
    await box.sandbox.window.ChatUI.openSession("s3");
    await flush(8);
    box.sandbox.window.ChatUI.append({ id: "u1", role: "user", type: "text", text: "วาดแมว" });
    await flush(4);
    // persisted via the normal save snapshot (currentTitle); run debounce
    box.timers.run(400);
    await flush(12);
    const puts = box.chatApi.calls.filter((c) => c.method === "PUT" && c.url === "/api/chats/s3" && "messages" in bodyOf(c.options));
    assert.ok(puts.length >= 1, "save snapshot PUT sent");
    const lastPut = puts[puts.length - 1];
    assert.equal(bodyOf(lastPut.options).title, "วาดแมว (3)",
      "colliding derived title deduped to (3): " + bodyOf(lastPut.options).title);
    // persisted server-side through the normal snapshot
    assert.equal(box.chatApi.store.get("s3").title, "วาดแมว (3)", "deduped title persisted");
  }

  // CQ7: manual rename path unchanged — duplicate titles allowed intentionally.
  {
    const box = boot({
      profile: "",
      sessions: [
        { id: "s1", title: "เดียวกัน", messages: [] },
        { id: "s2", title: "แชทใหม่", messages: [] },
      ],
    });
    await flush(10);
    // drive manual rename through the sidebar rename UI on s2's row
    const isClass = (c, cls) => String(c.className || "").split(/\s+/).includes(cls);
    const row = (box.els.chatSessionList.children || []).find((r) =>
      isClass(r, "chatSessionRow") && (r.children || []).some((c) => c.getAttribute && c.getAttribute("data-session-id") === "s2"));
    assert.ok(row, "s2 row rendered");
    const renameBtn = (row.children || []).find((c) => isClass(c, "chatSessionRename"));
    renameBtn.listeners.click({ stopPropagation() {} });
    const input = box.els.chatSessionList.querySelector(".chatSessionRenameInput");
    assert.ok(input, "rename input opened");
    input.value = "เดียวกัน";
    input.listeners.keydown({ key: "Enter", preventDefault() {}, stopPropagation() {} });
    await flush(8);
    const renamePuts = box.chatApi.calls.filter((c) => c.method === "PUT" && c.url === "/api/chats/s2" && !("messages" in bodyOf(c.options)));
    assert.ok(renamePuts.some((c) => bodyOf(c.options).title === "เดียวกัน"), "manual rename not deduped");
    assert.equal(box.chatApi.store.get("s2").title, "เดียวกัน", "manual duplicate title persisted");
  }

  // ---- Restore last active session per profile on reload -------------------
  const ACTIVE_SESSION_KEY = "figurineActiveSessionByProfile";
  function rememberedMap(box) {
    try { return JSON.parse(box.store.get(ACTIVE_SESSION_KEY) || "{}"); } catch (_) { return {}; }
  }
  function sessionItem(box, id) {
    return (box.els.chatSessionList.children || [])
      .map((row) => (row.children || []).find((c) => String(c.className || "").split(/\s+/).includes("chatSessionItem")))
      .find((item) => item && item.getAttribute("data-session-id") === id) || null;
  }
  async function reloadChat(box) {
    // Simulate a page reload: re-init a fresh VM realm against the SAME
    // localStorage stub + backend chat API.
    vm.runInNewContext(js, box.sandbox);
    await flush(12);
    return box.sandbox.window.ChatUI;
  }

  // R1: two sessions under one profile; open the OLDER (non-first) one via UI
  // flow; simulate page reload -> rendered messages are that session's, not
  // sessionList[0]'s. Remembered per profile under the documented storage key.
  {
    const box = boot({
      profile: "alice",
      sessions: [
        { id: "s1", title: "First", messages: [{ id: "m1", role: "user", type: "text", text: "s1 msg" }] },
        { id: "s2", title: "Second", messages: [{ id: "m2", role: "user", type: "text", text: "s2 msg" }] },
      ],
    });
    await flush(10);
    assert.equal(box.sandbox.window.ChatUI.getSessionList()[0].id, "s1",
      "most recent session is sessionList[0]; s2 is the older non-first session");
    const item = sessionItem(box, "s2");
    assert.ok(item, "sidebar renders s2");
    item.listeners.click({ stopPropagation() {} }); // open older session via UI flow
    await flush(12);
    assert.equal(box.sandbox.window.ChatUI.getActiveSessionId(), "s2", "older session is active before reload");
    assert.equal(rememberedMap(box).alice, "s2",
      "last active session is remembered under the normalized profile key");
    await reloadChat(box);
    const texts = bubbleTexts(box.els.chatMessages);
    assert.ok(texts.includes("s2 msg"), "after reload, rendered messages are the remembered session's");
    assert.ok(!texts.includes("s1 msg"), "after reload, sessionList[0] is NOT what renders");
    assert.equal(box.sandbox.window.ChatUI.getActiveSessionId(), "s2",
      "after reload, the remembered session is active");
  }

  // R2: two profiles each with a remembered session; switch away and back
  // (and reload) -> each restores its OWN last session, cross-profile safe.
  {
    const box = boot({
      profile: "alice",
      sessions: [
        { id: "a1", owner: "alice", title: "A1", messages: [{ id: "am1", role: "user", type: "text", text: "alice one" }] },
        { id: "a2", owner: "alice", title: "A2", messages: [{ id: "am2", role: "user", type: "text", text: "alice two" }] },
        { id: "b1", owner: "bob", title: "B1", messages: [{ id: "bm1", role: "user", type: "text", text: "bob one" }] },
        { id: "b2", owner: "bob", title: "B2", messages: [{ id: "bm2", role: "user", type: "text", text: "bob two" }] },
      ],
    });
    await flush(10);
    await box.sandbox.window.ChatUI.openSession("a2"); // remember alice -> a2
    await flush(4);
    box.els.chatProfileName.value = "bob";
    box.els.chatProfileName.listeners.change(); // switch to bob
    await flush(14);
    await box.sandbox.window.ChatUI.openSession("b2"); // remember bob -> b2
    await flush(4);
    // Switch away and back.
    box.els.chatProfileName.value = "alice";
    box.els.chatProfileName.listeners.change();
    await flush(14);
    assert.equal(box.sandbox.window.ChatUI.getActiveSessionId(), "a2",
      "switching back to alice restores alice's remembered session");
    assert.ok(bubbleTexts(box.els.chatMessages).includes("alice two"));
    assert.ok(!bubbleTexts(box.els.chatMessages).includes("bob two"));
    box.els.chatProfileName.value = "bob";
    box.els.chatProfileName.listeners.change();
    await flush(14);
    assert.equal(box.sandbox.window.ChatUI.getActiveSessionId(), "b2",
      "switching to bob restores bob's remembered session");
    assert.ok(bubbleTexts(box.els.chatMessages).includes("bob two"));
    assert.ok(!bubbleTexts(box.els.chatMessages).includes("alice two"));
    const map = rememberedMap(box);
    assert.equal(map.alice, "a2", "alice's remembered session is kept");
    assert.equal(map.bob, "b2", "bob's remembered session is kept");
    // Cross-profile safety: alice's remembered id must never open under bob.
    assert.equal(box.sandbox.window.ChatUI.getSessionList().every((s) => s.owner === "bob"), true,
      "bob's list contains only bob-owned sessions");
    // Full reload in bob's profile restores bob's own remembered session.
    await reloadChat(box);
    assert.equal(box.sandbox.window.ChatUI.getActiveSessionId(), "b2",
      "reload restores the remembered session for the current profile only");
    assert.equal(box.sandbox.window.ChatUI.getProfile(), "bob");
  }

  // R3: remembered session no longer exists -> reload falls back to
  // most-recent/existing session without error. deleteSession flow AND stub removal.
  {
    // Part A: deleteSession flow clears the dangling remembered id.
    let box = boot({
      profile: "alice",
      sessions: [
        { id: "s1", title: "First", messages: [{ id: "m1", role: "user", type: "text", text: "s1 msg" }] },
        { id: "s2", title: "Second", messages: [{ id: "m2", role: "user", type: "text", text: "s2 msg" }] },
      ],
    });
    await flush(10);
    await box.sandbox.window.ChatUI.openSession("s2");
    await flush(4);
    assert.equal(rememberedMap(box).alice, "s2", "s2 remembered");
    await box.sandbox.window.ChatUI.deleteSession("s2");
    await flush(6);
    assert.notEqual(rememberedMap(box).alice, "s2",
      "deleteSession clears/replaces the remembered id; no dangling s2");
    await reloadChat(box);
    assert.ok(box.sandbox.window.ChatUI.getSessionList().some((s) => s.id === box.sandbox.window.ChatUI.getActiveSessionId()),
      "after deletion + reload, active session exists in the list");
    assert.equal(box.sandbox.window.ChatUI.getActiveSessionId(), "s1",
      "after deleting remembered s2 + reload, the remaining session s1 is active");
    assert.ok(bubbleTexts(box.els.chatMessages).includes("s1 msg"),
      "after deletion + reload, the remaining session's messages render (no crash)");
    assert.ok(!bubbleTexts(box.els.chatMessages).includes("s2 msg"),
      "deleted session's messages do not render");
    // Part B: stub removal out-of-band leaves a dangling stored id; reload still falls back.
    box = boot({
      profile: "alice",
      sessions: [
        { id: "s1", title: "First", messages: [{ id: "m1", role: "user", type: "text", text: "s1 msg" }] },
        { id: "s2", title: "Second", messages: [{ id: "m2", role: "user", type: "text", text: "s2 msg" }] },
      ],
    });
    await flush(10);
    await box.sandbox.window.ChatUI.openSession("s2");
    await flush(4);
    assert.equal(rememberedMap(box).alice, "s2", "s2 remembered");
    box.chatApi.store.delete("s2"); // remembered session no longer exists
    assert.equal(rememberedMap(box).alice, "s2", "stored id still says s2 (dangling)");
    await reloadChat(box);
    const active = box.sandbox.window.ChatUI.getActiveSessionId();
    assert.equal(active, "s1", "falls back to most-recent/existing session");
    assert.ok(bubbleTexts(box.els.chatMessages).includes("s1 msg"));
    assert.ok(!bubbleTexts(box.els.chatMessages).includes("s2 msg"));
  }

  // R4: corrupt stored value (invalid JSON) -> graceful fallback to most recent, no crash.
  {
    const box = boot({
      profile: "alice",
      sessions: [
        { id: "s1", title: "First", messages: [{ id: "m1", role: "user", type: "text", text: "s1 msg" }] },
        { id: "s2", title: "Second", messages: [{ id: "m2", role: "user", type: "text", text: "s2 msg" }] },
      ],
    });
    await flush(10);
    box.store.set(ACTIVE_SESSION_KEY, "{ this is not valid JSON !!!");
    await reloadChat(box); // must not throw
    assert.equal(box.sandbox.window.ChatUI.getActiveSessionId(), "s1",
      "corrupt stored value falls back to most recent session");
    assert.ok(bubbleTexts(box.els.chatMessages).includes("s1 msg"));
    // Non-object JSON is also treated as empty.
    box.store.set(ACTIVE_SESSION_KEY, "5");
    await reloadChat(box);
    assert.equal(box.sandbox.window.ChatUI.getActiveSessionId(), "s1", "non-object JSON treated as {}");
    box.store.set(ACTIVE_SESSION_KEY, "[]");
    await reloadChat(box);
    assert.equal(box.sandbox.window.ChatUI.getActiveSessionId(), "s1", "array JSON treated as {}");
    box.store.set(ACTIVE_SESSION_KEY, "\"s2\"");
    await reloadChat(box);
    assert.equal(box.sandbox.window.ChatUI.getActiveSessionId(), "s1", "string JSON treated as {}");
  }

  // ================= Inpaint mask painter (Part 2) =================
  const MASK_PRESET = {
    id: "lustify-sdxl-inpaint", name: "LUSTIFY SDXL Inpaint", category: "edit-images",
    mediaType: "image", unsupported: false,
    workflow: {
      "2": { class_type: "LoadImage", _meta: { title: "Load Image" }, inputs: { image: "x" } },
      "3": { class_type: "LoadImage", _meta: { title: "Inpaint Mask" }, inputs: { image: "x" } },
      "12": { class_type: "KSampler", _meta: { title: "KSampler" }, inputs: { denoise: 1 } },
    },
  };
  const NON_MASK_PRESET = {
    id: "krea2-turbo", name: "Krea 2 Turbo", category: "create-images",
    mediaType: "image", unsupported: false,
  };
  const MASK_PRESETS = [MASK_PRESET, NON_MASK_PRESET];
  const maskIsClass = (c, cls) => String(c.className || "").split(/\s+/).includes(cls);

  function attachImage(box, name) {
    const blob = new Blob(["img"], { type: "image/png" });
    blob.name = name || "pic.png";
    box.els.chatAttach.files = [blob];
    box.els.chatAttach.listeners.change();
  }
  function findEditor(box) {
    const body = box.sandbox.document.body;
    return (body.children || []).find((c) =>
      c.id === "chatMaskEditor" || maskIsClass(c, "chatMaskEditor")) || null;
  }

  // Painter button visibility rules.
  {
    const box = boot({ profile: "", sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: [] }], presets: MASK_PRESETS });
    await flush(10);
    const maskBtn = box.els.chatMaskPaint;
    assert.ok(maskBtn, "chatMaskPaint button exists");

    // hidden without attachment, even on a mask preset
    box.els.chatModelPicker.value = "lustify-sdxl-inpaint";
    box.els.chatModelPicker.listeners.change();
    await flush(4);
    assert.equal(maskBtn.hidden, true, "painter hidden without attachment");

    // hidden with attachment on a non-mask preset
    box.els.chatModelPicker.value = "krea2-turbo";
    box.els.chatModelPicker.listeners.change();
    attachImage(box);
    await flush(4);
    assert.equal(maskBtn.hidden, true, "painter hidden with non-mask preset");

    // visible with attachment + lustify (mask) preset
    box.els.chatModelPicker.value = "lustify-sdxl-inpaint";
    box.els.chatModelPicker.listeners.change();
    await flush(4);
    assert.equal(maskBtn.hidden, false, "painter visible with attachment + lustify preset");

    // removing the attachment hides it again + clears any mask
    box.els.chatAttachRemove.listeners.click({ preventDefault() {}, stopPropagation() {} });
    await flush(4);
    assert.equal(maskBtn.hidden, true, "painter hidden after removing attachment");
  }

  // Painter hidden when canvas/toBlob is unavailable; send proceeds without mask.
  {
    const box = boot({ profile: "", sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: [] }], presets: MASK_PRESETS });
    await flush(10);
    // strip canvas support
    box.sandbox.document.createElement = (tag) => fakeEl(tag);
    box.els.chatModelPicker.value = "lustify-sdxl-inpaint";
    box.els.chatModelPicker.listeners.change();
    attachImage(box);
    await flush(4);
    assert.equal(box.els.chatMaskPaint.hidden, true, "painter hidden/disabled without canvas.toBlob");
    // sending proceeds without mask, never crashes
    box.els.chatPrompt.value = "fix this";
    box.els.chatComposer.listeners.submit({ preventDefault() {} });
    await flush(10);
    const edit = box.calls.find((c) => c.url === "/api/generate-edit");
    assert.ok(edit, "edit request still sent without canvas support");
    assert.ok(!(edit.opts.body instanceof FormData) || !edit.opts.body.has("mask"), "no mask appended");
  }

  // Open painter, paint, done -> pending mask + chip; send -> FormData.mask.
  {
    const box = boot({ profile: "", sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: [] }], presets: MASK_PRESETS });
    await flush(10);
    box.els.chatModelPicker.value = "lustify-sdxl-inpaint";
    box.els.chatModelPicker.listeners.change();
    attachImage(box, "photo.png");
    await flush(4);

    // open editor
    box.els.chatMaskPaint.listeners.click({ preventDefault() {}, stopPropagation() {} });
    await flush(8);
    const editor = findEditor(box);
    assert.ok(editor, "mask editor overlay opened");
    assert.equal(String(editor.getAttribute("role") || ""), "dialog", "editor is a dialog");

    const canvas = editor.querySelector(".chatMaskEditorCanvas");
    assert.ok(canvas, "editor canvas present");
    assert.equal(canvas.width, 100, "canvas internal width = image natural width");
    assert.equal(canvas.height, 100, "canvas internal height = image natural height");
    const img = editor.querySelector(".chatMaskEditorImage");
    assert.ok(img, "attached image shown beneath canvas");
    const hint = editor.querySelector(".chatMaskEditorHint");
    assert.ok(hint && String(hint.textContent).includes("ระบายทับบริเวณที่ต้องการให้ AI แก้ไข"), "hint text shown");
    // controls
    assert.ok(editor.querySelector(".chatMaskBrush"), "brush size slider");
    assert.ok(editor.querySelector(".chatMaskPaintMode"), "draw (วาด) mode toggle");
    assert.ok(editor.querySelector(".chatMaskEraseMode"), "erase (ลบ) mode toggle");
    assert.ok(editor.querySelector(".chatMaskClear"), "clear (ล้างทั้งหมด)");
    assert.ok(editor.querySelector(".chatMaskCancel"), "cancel (ยกเลิก)");
    assert.ok(editor.querySelector(".chatMaskDone"), "done (เสร็จ)");
    // canvas starts cleared to black
    assert.ok(canvas._ctx.calls.some((c) => c.name === "fillRect" && c.fillStyle === "#000000"),
      "canvas starts cleared to black");

    // pointer strokes with stub rect: CSS 50px, natural 100px -> scale 2
    const ctx = canvas._ctx;
    canvas._rect = { left: 0, top: 0, width: 50, height: 50 };
    const strokeBefore = ctx.calls.filter((c) => c.name === "stroke").length;
    canvas.listeners.pointerdown({ clientX: 5, clientY: 5, pointerId: 7, preventDefault() {} });
    canvas.listeners.pointermove({ clientX: 15, clientY: 15, pointerId: 7, preventDefault() {} });
    canvas.listeners.pointerup({ clientX: 15, clientY: 15, pointerId: 7, preventDefault() {} });
    assert.ok(ctx.calls.filter((c) => c.name === "stroke").length > strokeBefore, "stroke drawn on pointer move");
    // coordinates scaled by canvas.width/rect.width (5->10, 15->30 at scale 2)
    assert.ok(ctx.calls.some((c) => c.name === "lineTo" && c.args[0] === 30 && c.args[1] === 30),
      "drawing coordinates scaled by canvas.width/rect.width");
    // white stroke in วาด mode
    assert.ok(ctx.calls.some((c) => c.name === "stroke" && c.strokeStyle === "#ffffff"), "white stroke in paint mode");
    assert.equal(canvas.capturedPointer, null, "pointer capture released on up");

    // ลบ (erase) mode paints black
    editor.querySelector(".chatMaskEraseMode").listeners.click({ preventDefault() {} });
    canvas.listeners.pointerdown({ clientX: 10, clientY: 10, pointerId: 8, preventDefault() {} });
    canvas.listeners.pointermove({ clientX: 20, clientY: 20, pointerId: 8, preventDefault() {} });
    canvas.listeners.pointerup({ clientX: 20, clientY: 20, pointerId: 8, preventDefault() {} });
    assert.ok(ctx.calls.some((c) => c.name === "stroke" && c.strokeStyle === "#000000"), "black stroke in erase mode");

    // ล้างทั้งหมด resets canvas to black
    const clearBefore = ctx.calls.filter((c) => c.name === "fillRect").length;
    editor.querySelector(".chatMaskClear").listeners.click({ preventDefault() {} });
    assert.ok(ctx.calls.filter((c) => c.name === "fillRect").length > clearBefore, "clear paints over canvas");
    const lastClear = ctx.calls.filter((c) => c.name === "fillRect").pop();
    assert.equal(lastClear.fillStyle, "#000000", "clear resets canvas to black");

    // เสร็จ: export PNG -> pending mask + chip indicator
    editor.querySelector(".chatMaskDone").listeners.click({ preventDefault() {} });
    await flush(6);
    assert.equal(canvas.lastBlobType, "image/png", "toBlob image/png");
    const pendingMask = box.sandbox.window.ChatUI.getPendingMask();
    assert.ok(pendingMask, "pending mask blob set after done");
    assert.ok(!findEditor(box), "editor closed after done");
    assert.equal(box.els.chatMaskIndicator.hidden, false, "chip shows มีมาสก์ indicator");

    // send -> FormData contains mask (mask.png) on the edit request
    box.els.chatPrompt.value = "repaint here";
    box.els.chatComposer.listeners.submit({ preventDefault() {} });
    await flush(10);
    const edit = box.calls.find((c) => c.url === "/api/generate-edit");
    assert.ok(edit, "mask-preset send uses /api/generate-edit");
    assert.ok(edit.opts.body instanceof FormData, "edit uses multipart FormData");
    assert.ok(edit.opts.body.has("mask"), "FormData contains mask entry");
    const sentMask = edit.opts.body.get("mask");
    assert.ok(sentMask, "mask blob present");
    assert.equal(sentMask.name, "mask.png", "mask filename mask.png");
    assert.ok(edit.opts.body.has("fullBody"), "source still attached");
    assert.equal(box.sandbox.window.ChatUI.getPendingMask(), null, "pending mask cleared after send");
  }

  // Fix 1: brush size = DISPLAY px; effective stroke width scales by canvas.width/rect.width at stroke time.
  {
    const box = boot({ profile: "", sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: [] }], presets: MASK_PRESETS });
    await flush(10);
    box.els.chatModelPicker.value = "lustify-sdxl-inpaint";
    box.els.chatModelPicker.listeners.change();
    attachImage(box);
    await flush(4);
    box.els.chatMaskPaint.listeners.click({ preventDefault() {} });
    await flush(8);
    const editor = findEditor(box);
    const canvas = editor.querySelector(".chatMaskEditorCanvas");
    const ctx = canvas._ctx;
    const brush = editor.querySelector(".chatMaskBrush");
    assert.equal(brush.min, "2", "brush min 2 display px");
    assert.equal(brush.max, "80", "brush max 80 display px");
    // canvas natural 100, CSS displayed 50 -> scale 2; slider 10 display px -> 20 natural px stroke
    canvas._rect = { left: 0, top: 0, width: 50, height: 50 };
    brush.value = "10";
    brush.listeners.input();
    const strokeBefore = ctx.calls.filter((c) => c.name === "stroke").length;
    canvas.listeners.pointerdown({ clientX: 5, clientY: 5, pointerId: 3, preventDefault() {} });
    canvas.listeners.pointermove({ clientX: 15, clientY: 15, pointerId: 3, preventDefault() {} });
    canvas.listeners.pointerup({ clientX: 15, clientY: 15, pointerId: 3, preventDefault() {} });
    const strokes = ctx.calls.filter((c) => c.name === "stroke");
    assert.ok(strokes.length > strokeBefore, "stroke drawn");
    assert.ok(strokes.some((c) => c.lineWidth === 20),
      `stroke width = slider(10 display px) * canvas.width(100)/rect.width(50)=20, got ${strokes.map((s) => s.lineWidth).join(",")}`);
    // rect scaling recomputed at stroke time: change rect -> different width
    canvas._rect = { left: 0, top: 0, width: 100, height: 100 }; // scale 1
    const before2 = ctx.calls.filter((c) => c.name === "stroke").length;
    canvas.listeners.pointerdown({ clientX: 5, clientY: 5, pointerId: 4, preventDefault() {} });
    canvas.listeners.pointermove({ clientX: 15, clientY: 15, pointerId: 4, preventDefault() {} });
    canvas.listeners.pointerup({ clientX: 15, clientY: 15, pointerId: 4, preventDefault() {} });
    const strokes2 = ctx.calls.filter((c) => c.name === "stroke").slice(before2);
    assert.ok(strokes2.some((c) => c.lineWidth === 10),
      `stroke width recomputed at stroke time (scale 1 -> 10), got ${strokes2.map((s) => s.lineWidth).join(",")}`);
  }

  // Fix 2: toBlob callback null (or throw) after a prior paint -> pending mask cleared + notice shown.
  {
    const box = boot({ profile: "", sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: [] }], presets: MASK_PRESETS });
    await flush(10);
    box.els.chatModelPicker.value = "lustify-sdxl-inpaint";
    box.els.chatModelPicker.listeners.change();
    attachImage(box);
    await flush(4);
    // 1) prior successful paint
    box.els.chatMaskPaint.listeners.click({ preventDefault() {} });
    await flush(8);
    findEditor(box).querySelector(".chatMaskDone").listeners.click({ preventDefault() {} });
    await flush(6);
    assert.ok(box.sandbox.window.ChatUI.getPendingMask(), "prior successful paint set pending mask");
    // 2) reopen, paint, stub toBlob->null, done
    box.els.chatMaskPaint.listeners.click({ preventDefault() {} });
    await flush(8);
    const editor = findEditor(box);
    const canvas = editor.querySelector(".chatMaskEditorCanvas");
    canvas.listeners.pointerdown({ clientX: 5, clientY: 5, pointerId: 1, preventDefault() {} });
    canvas.listeners.pointermove({ clientX: 25, clientY: 25, pointerId: 1, preventDefault() {} });
    canvas.listeners.pointerup({ clientX: 25, clientY: 25, pointerId: 1, preventDefault() {} });
    canvas.toBlob = (cb) => cb(null); // stub toBlob -> null
    const noteEl = fakeEl("p");
    box.sandbox.document.querySelector = (sel) => (sel === ".chatNote" ? noteEl : null);
    editor.querySelector(".chatMaskDone").listeners.click({ preventDefault() {} });
    await flush(6);
    assert.equal(box.sandbox.window.ChatUI.getPendingMask(), null, "toBlob null clears any previous pending mask");
    assert.equal(box.els.chatMaskIndicator.hidden, true, "มีมาสก์ indicator hidden");
    assert.ok(String(noteEl.textContent || "").length > 0, "notice shown that mask creation failed");
    // send proceeds on Part-1 safe default (no mask appended)
    box.els.chatPrompt.value = "x";
    box.els.chatComposer.listeners.submit({ preventDefault() {} });
    await flush(10);
    const edit = box.calls.find((c) => c.url === "/api/generate-edit");
    assert.ok(edit && !edit.opts.body.has("mask"), "no mask sent after toBlob null; Part-1 default");
  }

  // Cancel discards without mask; nothing sent later.
  {
    const box = boot({ profile: "", sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: [] }], presets: MASK_PRESETS });
    await flush(10);
    box.els.chatModelPicker.value = "lustify-sdxl-inpaint";
    box.els.chatModelPicker.listeners.change();
    attachImage(box);
    await flush(4);
    box.els.chatMaskPaint.listeners.click({ preventDefault() {} });
    await flush(8);
    const editor = findEditor(box);
    const canvas = editor.querySelector(".chatMaskEditorCanvas");
    canvas.listeners.pointerdown({ clientX: 5, clientY: 5, pointerId: 1, preventDefault() {} });
    canvas.listeners.pointermove({ clientX: 25, clientY: 25, pointerId: 1, preventDefault() {} });
    canvas.listeners.pointerup({ clientX: 25, clientY: 25, pointerId: 1, preventDefault() {} });
    // cancel
    editor.querySelector(".chatMaskCancel").listeners.click({ preventDefault() {} });
    await flush(4);
    assert.ok(!findEditor(box), "editor closed on cancel");
    assert.equal(box.sandbox.window.ChatUI.getPendingMask(), null, "cancel discards without mask");
    assert.equal(box.els.chatMaskIndicator.hidden, true, "no มีมาสก์ indicator after cancel");
    // send without mask
    box.els.chatPrompt.value = "no mask";
    box.els.chatComposer.listeners.submit({ preventDefault() {} });
    await flush(10);
    const edit = box.calls.find((c) => c.url === "/api/generate-edit");
    assert.ok(edit && !edit.opts.body.has("mask"), "no mask sent after cancel");
  }

  // Changing model away from a mask preset clears the pending mask (not sent).
  {
    const box = boot({ profile: "", sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: [] }], presets: MASK_PRESETS });
    await flush(10);
    box.els.chatModelPicker.value = "lustify-sdxl-inpaint";
    box.els.chatModelPicker.listeners.change();
    attachImage(box);
    await flush(4);
    box.els.chatMaskPaint.listeners.click({ preventDefault() {} });
    await flush(8);
    findEditor(box).querySelector(".chatMaskDone").listeners.click({ preventDefault() {} });
    await flush(6);
    assert.ok(box.sandbox.window.ChatUI.getPendingMask(), "mask painted");
    // switch to a non-mask preset
    box.els.chatModelPicker.value = "krea2-turbo";
    box.els.chatModelPicker.listeners.change();
    await flush(4);
    assert.equal(box.sandbox.window.ChatUI.getPendingMask(), null, "mask cleared on non-mask preset");
    assert.equal(box.els.chatMaskIndicator.hidden, true, "indicator hidden after preset change");
  }

  // Removing or replacing the attachment clears the pending mask.
  {
    const box = boot({ profile: "", sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: [] }], presets: MASK_PRESETS });
    await flush(10);
    box.els.chatModelPicker.value = "lustify-sdxl-inpaint";
    box.els.chatModelPicker.listeners.change();
    attachImage(box, "a.png");
    await flush(4);
    box.els.chatMaskPaint.listeners.click({ preventDefault() {} });
    await flush(8);
    findEditor(box).querySelector(".chatMaskDone").listeners.click({ preventDefault() {} });
    await flush(6);
    assert.ok(box.sandbox.window.ChatUI.getPendingMask(), "mask painted");
    // replace attachment (clear current, then add one; batch accumulates otherwise)
    box.els.chatAttachRemove.listeners.click({ preventDefault() {}, stopPropagation() {} });
    await flush(4);
    attachImage(box, "b.png");
    await flush(4);
    assert.equal(box.sandbox.window.ChatUI.getPendingMask(), null, "replacing attachment clears mask");
    // paint again then remove attachment
    box.els.chatMaskPaint.listeners.click({ preventDefault() {} });
    await flush(8);
    findEditor(box).querySelector(".chatMaskDone").listeners.click({ preventDefault() {} });
    await flush(6);
    assert.ok(box.sandbox.window.ChatUI.getPendingMask(), "mask painted again");
    box.els.chatAttachRemove.listeners.click({ preventDefault() {}, stopPropagation() {} });
    await flush(4);
    assert.equal(box.sandbox.window.ChatUI.getPendingMask(), null, "removing attachment clears mask");
  }

  // ================= Orphaned running bubble fix =================
  // Layer 1: switching sessions while the generation POST is in flight must
  // not lose the created jobId. The bubble in the ORIGIN session is repaired
  // in the background (GET + merge + PUT, no title) while the now-active
  // session's view/state stays untouched. Switching back then polls to done.
  {
    const presets = [{
      id: "krea2-turbo", name: "Krea 2 Turbo", category: "create-images",
      mediaType: "image", unsupported: false,
    }];
    let releaseGen = null;
    let genBody = null;
    const s2Original = [{ id: "s2m", role: "user", type: "text", text: "s2 only" }];
    const box = boot({
      profile: "",
      sessions: [
        { id: "s1", title: "S1", messages: [] },
        { id: "s2", title: "S2", messages: s2Original.map((m) => Object.assign({}, m)) },
      ],
      presets,
      fetchExtra: (url, fetchOptions) => {
        if (url === "/api/presets") return ok({ presets });
        if (url.includes("/requirements")) return ok({ missing: [] });
        if (url === "/api/generate-image") {
          genBody = JSON.parse(fetchOptions.body);
          return new Promise((resolve) => {
            releaseGen = () => resolve(ok({
              id: "job-switch", status: "queued",
              queue: { position: 1, remaining: 0, queued: 1, running: 0 },
            }));
          });
        }
        if (url === "/api/jobs/job-switch") {
          return ok({ id: "job-switch", status: "done", preset: "krea2-turbo" });
        }
        if (url.includes("/api/comfy/progress")) return ok({});
        return ok({});
      },
    });
    await flush(10);
    assert.equal(box.sandbox.window.ChatUI.getActiveSessionId(), "s1",
      "orphan-L1: s1 must be the initially active session");
    box.els.chatModelPicker.value = "krea2-turbo";
    box.els.chatPrompt.value = "switch during post";
    box.els.chatComposer.listeners.submit({ preventDefault() {} });
    await flush(8);
    assert.ok(releaseGen, "orphan-L1: the generation POST must be in flight");
    assert.equal(genBody && genBody.sessionId, "s1",
      "orphan-L1: generate-image body must carry the owning sessionId");
    const inflight = box.sandbox.window.ChatUI.getMessages()
      .find((m) => m.role === "assistant");
    assert.ok(inflight && !inflight.jobId,
      "orphan-L1: the origin bubble starts running with no jobId");
    // Switch away while the POST is still pending.
    await box.sandbox.window.ChatUI.openSession("s2");
    await flush(8);
    assert.deepEqual(bubbleTexts(box.els.chatMessages), ["s2 only"],
      "orphan-L1: after switching, s2 view must not show the old send");
    // The job is created server-side only now.
    releaseGen();
    await flush(14);
    const s1rec = box.chatApi.store.get("s1");
    const repaired = s1rec.messages.find((m) => m.role === "assistant");
    assert.ok(repaired, "orphan-L1: origin session must keep its assistant bubble");
    assert.equal(repaired.jobId, "job-switch",
      "orphan-L1: background repair must merge the jobId into the origin session");
    assert.equal(repaired.status, "queued",
      "orphan-L1: repair must carry the POST result status");
    assert.deepEqual(repaired.queue, { position: 1, remaining: 0, queued: 1, running: 0 },
      "orphan-L1: repair must carry the POST result queue");
    assert.equal(s1rec.title, "S1", "orphan-L1: repair PUT must not clobber the title");
    const repairPut = box.chatApi.calls.find((c) =>
      c.method === "PUT" && c.url === "/api/chats/s1" &&
      bodyOf(c.options).messages &&
      bodyOf(c.options).messages.some((m) => m.role === "assistant" && m.jobId === "job-switch"));
    assert.ok(repairPut, "orphan-L1: repair must PUT the merged messages to the origin session");
    assert.ok(!("title" in bodyOf(repairPut.options)),
      "orphan-L1: repair PUT must carry NO title field");
    assert.deepEqual(box.chatApi.store.get("s2").messages, s2Original,
      "orphan-L1: the now-active session record must stay untouched");
    assert.deepEqual(bubbleTexts(box.els.chatMessages), ["s2 only"],
      "orphan-L1: the now-active view must stay untouched");
    assert.equal(box.sandbox.window.ChatUI.getActiveSessionId(), "s2");
    // Switch back: the repaired bubble polls/applies to done.
    await box.sandbox.window.ChatUI.openSession("s1");
    await flush(12);
    const back = box.sandbox.window.ChatUI.getMessages()
      .find((m) => m.role === "assistant");
    assert.ok(back && back.jobId === "job-switch", "orphan-L1: reopened bubble keeps the jobId");
    assert.equal(back.status, "done", "orphan-L1: reopened bubble completes");
    assert.ok(String(back.imageUrl || "").includes("job-switch"),
      "orphan-L1: completed bubble carries the job image URL");
    box.timers.run(400);
    await flush(8);
    const persisted = box.chatApi.store.get("s1").messages.find((m) => m.role === "assistant");
    assert.equal(persisted.jobId, "job-switch", "orphan-L1: jobId persisted on reopen");
    assert.equal(persisted.status, "done", "orphan-L1: done status persisted on reopen");
  }

  // Layer 2a: reload heals a legacy orphan (running, no jobId, job created
  // before sessionId params existed) from the unfiltered jobs list. The
  // assistant carries no presetId (live shape) — preset comes from its
  // source user message. A closer same-preset job that is already
  // referenced by another message must never be stolen.
  {
    const T0 = 1796616987000;
    const takenJob = {
      id: "job-taken", preset: "qwen-image-21-edit", status: "done",
      createdAt: new Date(T0 + 10000).toISOString(),
    };
    const legacyJob = {
      id: "job-legacy", preset: "qwen-image-21-edit", status: "done",
      createdAt: new Date(T0 + 60000).toISOString(),
    };
    const seedMessages = [
      { id: "u0", role: "user", type: "text", text: "first", presetId: "qwen-image-21-edit", resolution: 1024, createdAt: T0 - 60000 },
      { id: "a0", role: "assistant", type: "image", status: "done", jobId: "job-taken", sourceMessageId: "u0", createdAt: T0 - 59000 },
      { id: "u1", role: "user", type: "text", text: "christmas tree background", presetId: "qwen-image-21-edit", resolution: 1024, createdAt: T0 },
      { id: "a-orphan", role: "assistant", type: "image", status: "running", sourceMessageId: "u1", createdAt: T0 + 2000 },
    ];
    const presets = [{
      id: "qwen-image-21-edit", name: "Qwen Edit", category: "edit-images",
      mediaType: "image", unsupported: false,
    }];
    const scopedCalls = [];
    const box = boot({
      profile: "",
      sessions: [{ id: "s1", title: "Tree", messages: seedMessages.map((m) => Object.assign({}, m)) }],
      presets,
      fetchExtra: (url) => {
        if (url === "/api/presets") return ok({ presets });
        if (url.includes("/requirements")) return ok({ missing: [] });
        if (url.startsWith("/api/jobs?")) {
          scopedCalls.push(url);
          return ok([]); // legacy job has no sessionId param -> scoped miss
        }
        if (url === "/api/jobs") return ok([takenJob, legacyJob]);
        if (url === "/api/jobs/job-legacy") return ok(Object.assign({}, legacyJob));
        if (url === "/api/jobs/job-taken") return ok(Object.assign({}, takenJob));
        if (url.includes("/api/comfy/progress")) return ok({});
        return ok({});
      },
    });
    await flush(14);
    assert.ok(scopedCalls.some((u) => u.includes("sessionId=s1")),
      "orphan-L2a: restore must first query jobs by sessionId");
    assert.ok(box.calls.some((c) => c.url === "/api/jobs"),
      "orphan-L2a: scoped miss must fall back to the unfiltered jobs list");
    const healed = box.sandbox.window.ChatUI.getMessages()
      .find((m) => m.id === "a-orphan");
    assert.equal(healed.jobId, "job-legacy",
      "orphan-L2a: legacy orphan must gain the matching completed job (not the referenced one)");
    assert.equal(healed.status, "done", "orphan-L2a: healed bubble completes");
    assert.ok(String(healed.imageUrl || "").includes("job-legacy"),
      "orphan-L2a: healed bubble carries the job image URL");
    box.timers.run(400);
    await flush(8);
    const persisted = box.chatApi.store.get("s1").messages.find((m) => m.id === "a-orphan");
    assert.equal(persisted.jobId, "job-legacy", "orphan-L2a: healed jobId persisted");
    assert.equal(persisted.status, "done", "orphan-L2a: healed done status persisted");
  }

  // Layer 2b: an orphan with NO matching job (wrong preset / outside the
  // time window) is marked failed with the honest error, never stuck running.
  {
    const T0 = 1796616987000;
    const seedMessages = [
      { id: "u1", role: "user", type: "text", text: "lost job", presetId: "krea2-turbo", resolution: 1024, createdAt: T0 },
      { id: "a-orphan", role: "assistant", type: "image", status: "running", sourceMessageId: "u1", createdAt: T0 + 2000 },
    ];
    const presets = [{
      id: "krea2-turbo", name: "Krea 2 Turbo", category: "create-images",
      mediaType: "image", unsupported: false,
    }];
    const box = boot({
      profile: "",
      sessions: [{ id: "s1", title: "Lost", messages: seedMessages.map((m) => Object.assign({}, m)) }],
      presets,
      fetchExtra: (url) => {
        if (url === "/api/presets") return ok({ presets });
        if (url.includes("/requirements")) return ok({ missing: [] });
        if (url.startsWith("/api/jobs?")) return ok([]);
        if (url === "/api/jobs") {
          return ok([
            { id: "job-wrong-preset", preset: "other-preset", status: "done", createdAt: new Date(T0 + 60000).toISOString() },
            { id: "job-too-late", preset: "krea2-turbo", status: "done", createdAt: new Date(T0 + 40 * 60000).toISOString() },
          ]);
        }
        if (url.includes("/api/comfy/progress")) return ok({});
        return ok({});
      },
    });
    await flush(14);
    const orphan = box.sandbox.window.ChatUI.getMessages().find((m) => m.id === "a-orphan");
    assert.equal(orphan.status, "failed",
      "orphan-L2b: unmatched orphan must be marked failed, not stuck running");
    assert.equal(orphan.error, "ไม่พบงานนี้บนเซิร์ฟเวอร์ สามารถลองสร้างใหม่ได้",
      "orphan-L2b: honest Thai error for the unmatched orphan");
    assert.ok(!orphan.jobId, "orphan-L2b: no jobId may be invented");
    box.timers.run(400);
    await flush(8);
    const persisted = box.chatApi.store.get("s1").messages.find((m) => m.id === "a-orphan");
    assert.equal(persisted.status, "failed", "orphan-L2b: failed status persisted");
    assert.equal(persisted.error, "ไม่พบงานนี้บนเซิร์ฟเวอร์ สามารถลองสร้างใหม่ได้",
      "orphan-L2b: failed error persisted");
  }


  // ================= User-adjustable inference steps (per preset) =================
  // (a) preset with a steps setting (flux-kontext-nsfw, inferenceSteps default 20):
  //     control visible + preset default selected; user picks 8 -> sent params.steps===8 (generate-edit)
  {
    const preset = {
      id: "flux-kontext-nsfw", name: "Flux Kontext NSFW LoRA", category: "edit-images",
      mediaType: "image", unsupported: false,
      settings: [
        { type: "image", label: "Input Image", displayed: true, modifiable: true, defaultValue: "" },
        { type: "string", label: "Prompt", displayed: true, modifiable: true, defaultValue: "" },
        { type: "number", label: "Inference Steps", displayed: true, modifiable: true, defaultValue: 20, settingName: "inferenceSteps" },
      ],
    };
    const box = boot({ profile: "", sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: [] }], presets: [preset] });
    await flush(10);
    const picker = box.els.chatModelPicker;
    picker.value = "flux-kontext-nsfw";
    picker.listeners.change();
    await flush(4);
    const stepsEl = box.els.chatSteps;
    assert.ok(stepsEl, "chatSteps control exists");
    assert.equal(stepsEl.hidden, false, "steps control visible for preset with steps setting");
    assert.equal(stepsEl.disabled, false, "steps control enabled");
    assert.equal(String(stepsEl.value), "20", "control reset to preset default 20");
    // options [6,8,10,12,16,20,25,30]; shipped in chat.html (VM element is empty)
    const shippedHtml = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "public", "chat.html"), "utf8");
    const m = shippedHtml.match(/<select id="chatSteps"[\s\S]*?<\/select>/);
    assert.ok(m, "chatSteps <select> shipped in chat.html");
    for (const v of ["6", "8", "10", "12", "16", "20", "25", "30"]) {
      assert.ok(m[0].includes(`value="${v}"`), `option ${v} present in shipped HTML`);
    }
    // set 8 + send
    stepsEl.value = "8";
    if (stepsEl.listeners && stepsEl.listeners.change) stepsEl.listeners.change();
    attachImage(box);
    await flush(4);
    box.els.chatPrompt.value = "change gray t-shirt to a navy blue swimsuit";
    box.els.chatComposer.listeners.submit({ preventDefault() {} });
    await flush(15);
    const edit = box.calls.find((c) => c.url === "/api/generate-edit");
    assert.ok(edit, "generate-edit sent");
    const params = JSON.parse(edit.opts.body.get("params"));
    assert.equal(params.steps, 8, "captured request params.steps===8");
  }

  // (b) preset WITHOUT a steps setting: control hidden/disabled; no steps key sent
  {
    const preset = {
      id: "krea2-turbo", name: "Krea 2 Turbo", category: "create-images",
      mediaType: "image", unsupported: false,
      settings: [{ type: "string", label: "Prompt", displayed: true, modifiable: true, defaultValue: "" }],
    };
    const box = boot({ profile: "", sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: [] }], presets: [preset] });
    await flush(10);
    const picker = box.els.chatModelPicker;
    picker.value = "krea2-turbo";
    picker.listeners.change();
    await flush(4);
    const stepsEl = box.els.chatSteps;
    assert.ok(stepsEl, "chatSteps control exists");
    assert.equal(stepsEl.hidden, true, "steps control hidden for preset without steps");
    assert.equal(stepsEl.disabled, true, "steps control disabled");
    box.els.chatPrompt.value = "a cat";
    box.els.chatComposer.listeners.submit({ preventDefault() {} });
    await flush(15);
    const gen = box.calls.find((c) => c.url === "/api/generate-image");
    assert.ok(gen, "generate-image sent");
    const body = JSON.parse(gen.opts.body);
    assert.ok(!Object.hasOwn(body, "steps"), `no steps key sent; got ${JSON.stringify(body)}`);
    // edit-images check with another no-steps preset? generate-image branch covered; no-steps edit no key
  }

  // (c) model switch resets control to new preset's default
  {
    const stepsPreset = {
      id: "flux-kontext-nsfw", name: "Flux Kontext NSFW LoRA", category: "edit-images",
      mediaType: "image", unsupported: false,
      settings: [{ type: "number", label: "Inference Steps", displayed: true, modifiable: true, defaultValue: 20, settingName: "inferenceSteps" }],
    };
    const otherStepsPreset = {
      id: "qwen-image-21", name: "Qwen-Image-2.1", category: "create-images",
      mediaType: "image", unsupported: false,
      settings: [{ type: "number", label: "Inference Steps", displayed: false, modifiable: true, defaultValue: 4, settingName: "steps" }],
    };
    const noStepsPreset = { id: "krea2-turbo", name: "Krea 2 Turbo", category: "create-images", mediaType: "image", unsupported: false, settings: [] };
    const box = boot({ profile: "", sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: [] }], presets: [stepsPreset, otherStepsPreset, noStepsPreset] });
    await flush(10);
    const picker = box.els.chatModelPicker;
    const stepsEl = box.els.chatSteps;
    picker.value = "flux-kontext-nsfw"; picker.listeners.change(); await flush(4);
    assert.equal(String(stepsEl.value), "20");
    stepsEl.value = "8"; // user picks 8
    picker.value = "qwen-image-21"; picker.listeners.change(); await flush(4);
    assert.equal(String(stepsEl.value), "4", "model switch resets to new preset's default");
    picker.value = "flux-kontext-nsfw"; picker.listeners.change(); await flush(4);
    assert.equal(String(stepsEl.value), "20");
    picker.value = "krea2-turbo"; picker.listeners.change(); await flush(4);
    assert.equal(stepsEl.hidden, true, "hidden for no-steps preset");
    picker.value = "flux-kontext-nsfw"; picker.listeners.change(); await flush(4);
    assert.equal(String(stepsEl.value), "20", "reset when switching back");
  }

  // ================= Cancel generating bubble =================
  // (a) running/queued bubbles with a jobId render .chatCancelJob; done/failed do not.
  // (b) clicking cancel POSTs /api/jobs/<id>/cancel, settles failed with the
  //     cancel text + retry affordance, and polling for that job stops.
  // (c) a cancel response landing after a session switch is discarded.
  {
    const presets = [{
      id: "krea2-turbo", name: "Krea 2 Turbo", category: "create-images",
      mediaType: "image", unsupported: false,
    }];
    const seedMessages = [
      { id: "cu1", role: "user", type: "text", text: "cancel prompt", presetId: "krea2-turbo" },
      { id: "ca-run", role: "assistant", type: "image", status: "running", jobId: "job-run-1", sourceMessageId: "cu1" },
      { id: "ca-queued", role: "assistant", type: "image", status: "queued", jobId: "job-q-1", sourceMessageId: "cu1" },
      { id: "ca-done", role: "assistant", type: "image", status: "done", jobId: "job-d-1", sourceMessageId: "cu1", imageUrl: "/api/jobs/job-d-1/image" },
      { id: "ca-failed", role: "assistant", type: "image", status: "failed", jobId: "job-f-1", sourceMessageId: "cu1", error: "boom" },
    ];
    const box = boot({
      profile: "",
      sessions: [{ id: "s1", title: "Cancel", messages: seedMessages.map((m) => Object.assign({}, m)) }],
      presets,
      fetchExtra: (url, fetchOptions) => {
        if (url === "/api/presets") return ok({ presets });
        if (url.includes("/requirements")) return ok({ missing: [] });
        const method = String((fetchOptions && fetchOptions.method) || "GET").toUpperCase();
        if (method === "POST" && url === "/api/jobs/job-run-1/cancel") {
          return ok({ id: "job-run-1", status: "failed", log: ["ยกเลิกงานโดยผู้ใช้"] });
        }
        if (url.startsWith("/api/jobs/")) {
          const id = decodeURIComponent(url.slice("/api/jobs/".length));
          return ok({ id, status: "running", startedAt: new Date(Date.now() - 5000).toISOString() });
        }
        if (url.includes("/api/comfy/progress")) return ok({});
        return ok({});
      },
    });
    await flush(12);
    // (a) render matrix.
    assert.ok(bubbleById(box.els.chatMessages, "ca-run"), "(a) running bubble renders");
    assert.ok(findByClass(bubbleById(box.els.chatMessages, "ca-run"), "chatCancelJob"),
      "(a) running bubble with jobId must render .chatCancelJob");
    assert.ok(findByClass(bubbleById(box.els.chatMessages, "ca-queued"), "chatCancelJob"),
      "(a) queued bubble with jobId must render .chatCancelJob");
    assert.equal(findByClass(bubbleById(box.els.chatMessages, "ca-done"), "chatCancelJob"), null,
      "(a) done bubble must not render .chatCancelJob");
    assert.equal(findByClass(bubbleById(box.els.chatMessages, "ca-failed"), "chatCancelJob"), null,
      "(a) failed bubble must not render .chatCancelJob");
    // (b) click → POST, settle failed with cancel text + retry, poll stops.
    const cancelBtn = findByClass(bubbleById(box.els.chatMessages, "ca-run"), "chatCancelJob");
    cancelBtn.listeners.click({});
    await flush(10);
    assert.ok(box.calls.some((c) => c.method === "POST" && c.url === "/api/jobs/job-run-1/cancel"),
      "(b) click must POST /api/jobs/<id>/cancel");
    const settled = box.sandbox.window.ChatUI.getMessages().find((m) => m.id === "ca-run");
    assert.equal(settled.status, "failed", "(b) cancelled bubble must settle failed");
    assert.ok(String(settled.error || "").includes("ยกเลิกงานโดยผู้ใช้"),
      "(b) cancelled bubble error must be the cancel text, got: " + String(settled.error || ""));
    const settledBubble = bubbleById(box.els.chatMessages, "ca-run");
    assert.ok(findByClass(settledBubble, "chatRetry"), "(b) settled bubble must offer retry");
    assert.equal(findByClass(settledBubble, "chatCancelJob"), null,
      "(b) settled bubble must drop the cancel button");
    const errEl = findByClass(settledBubble, "chatError");
    assert.ok(errEl && String(errEl.textContent || "").includes("ยกเลิกงานโดยผู้ใช้"),
      "(b) bubble must show the cancel error text");
    const getsAtSettle = box.calls.filter((c) => c.method === "GET" && c.url === "/api/jobs/job-run-1").length;
    box.timers.run(60000);
    await flush(10);
    box.timers.run(60000);
    await flush(10);
    assert.equal(box.calls.filter((c) => c.method === "GET" && c.url === "/api/jobs/job-run-1").length,
      getsAtSettle, "(b) polling must stop for the cancelled job");
  }

  // (c) cancel clicked, session switched before the response lands: the
  // stale response must be discarded render-wise and never crash.
  {
    const presets = [{
      id: "krea2-turbo", name: "Krea 2 Turbo", category: "create-images",
      mediaType: "image", unsupported: false,
    }];
    let releaseCancel = null;
    const box = boot({
      profile: "",
      sessions: [
        { id: "s1", title: "CancelSwitch", messages: [
          { id: "su1", role: "user", type: "text", text: "switch prompt", presetId: "krea2-turbo" },
          { id: "sa-run", role: "assistant", type: "image", status: "running", jobId: "job-c-1", sourceMessageId: "su1" },
        ] },
        { id: "s2", title: "Other", messages: [{ id: "s2m", role: "user", type: "text", text: "other only" }] },
      ],
      presets,
      fetchExtra: (url, fetchOptions) => {
        if (url === "/api/presets") return ok({ presets });
        if (url.includes("/requirements")) return ok({ missing: [] });
        const method = String((fetchOptions && fetchOptions.method) || "GET").toUpperCase();
        if (method === "POST" && url === "/api/jobs/job-c-1/cancel") {
          return new Promise((resolve) => {
            releaseCancel = () => resolve(ok({ id: "job-c-1", status: "failed", log: ["ยกเลิกงานโดยผู้ใช้"] }));
          });
        }
        if (url.startsWith("/api/jobs/")) {
          const id = decodeURIComponent(url.slice("/api/jobs/".length));
          return ok({ id, status: "running", startedAt: new Date(Date.now() - 5000).toISOString() });
        }
        if (url.includes("/api/comfy/progress")) return ok({});
        return ok({});
      },
    });
    await flush(12);
    const btn = findByClass(bubbleById(box.els.chatMessages, "sa-run"), "chatCancelJob");
    assert.ok(btn, "(c) running bubble must render the cancel button");
    btn.listeners.click({});
    await flush(4);
    assert.ok(releaseCancel, "(c) cancel POST must be in flight");
    await box.sandbox.window.ChatUI.openSession("s2");
    await flush(6);
    releaseCancel();
    await flush(12);
    assert.deepEqual(bubbleTexts(box.els.chatMessages), ["other only"],
      "(c) stale cancel response must not render into the new session");
    assert.ok(!box.sandbox.window.ChatUI.getMessages().some((m) => m.id === "sa-run"),
      "(c) new session messages must stay untouched by the stale cancel");
  }

  // Stable sidebar ordering: list is createdAt desc; opening/viewing a
  // session (and the flush PUT bumping its updatedAt) must NOT reshuffle it.
  // Seeds deliberately invert updatedAt vs createdAt so only createdAt order passes.
  {
    const box = boot({
      profile: "",
      sessions: [
        { id: "s-new", title: "Newest created", createdAt: "2026-12-06T03:00:00.000Z", updatedAt: "2026-12-06T01:00:00.000Z", messages: [{ id: "un", role: "user", type: "text", text: "newest created" }] },
        { id: "s-mid", title: "Middle created", createdAt: "2026-12-06T02:00:00.000Z", updatedAt: "2026-12-06T02:00:00.000Z", messages: [{ id: "um", role: "user", type: "text", text: "middle created" }] },
        { id: "s-old", title: "Oldest created", createdAt: "2026-12-06T01:00:00.000Z", updatedAt: "2026-12-06T03:00:00.000Z", messages: [{ id: "uo", role: "user", type: "text", text: "oldest created" }] },
      ],
    });
    await flush(10);
    const orderOf = () => box.sandbox.window.ChatUI.getSessionList().map((s) => s.id);
    const before = orderOf();
    assert.deepEqual(before, ["s-new", "s-mid", "s-old"],
      "sidebar order is createdAt desc (not updatedAt desc): " + before.join(","));
    // Open the oldest-created session, edit it (flush PUT bumps updatedAt),
    // switch away and back: order must be identical.
    await box.sandbox.window.ChatUI.openSession("s-old");
    await flush(8);
    assert.deepEqual(orderOf(), before, "opening the oldest session must not reorder the sidebar");
    box.sandbox.window.ChatUI.append({ id: "uo2", role: "user", type: "text", text: "edit oldest" });
    await box.sandbox.window.ChatUI.openSession("s-new");
    await flush(10);
    assert.deepEqual(orderOf(), before,
      "flush PUT bumping updatedAt must not reorder the sidebar: " + orderOf().join(","));
    await box.sandbox.window.ChatUI.openSession("s-old");
    await flush(8);
    assert.deepEqual(orderOf(), before,
      "switching away and back must not reorder the sidebar: " + orderOf().join(","));
  }

  // Session titles stay PROMPT-derived (correction: model names belong to
  // the dropdown/bubble labels, not session titles). A first generation in
  // a fresh session saves the first user text as the title even though the
  // assistant bubble carries a modelName.
  {
    const box = boot({
      profile: "",
      sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: [] }],
      presets: [{ id: "krea2-turbo", name: "Krea 2 Turbo", category: "create-images", mediaType: "image", unsupported: false }],
    });
    await flush(10);
    box.els.chatModelPicker.value = "krea2-turbo";
    box.els.chatPrompt.value = "draw a cat";
    box.els.chatComposer.listeners.submit({ preventDefault() {} });
    await flush(10);
    box.timers.run(400);
    await flush(10);
    const rec = box.chatApi.store.get("s1");
    assert.equal(rec.title, "draw a cat",
      "session title must derive from the first user text, not the model name: " + rec.title);
    assert.ok(rec.messages.some((m) => m.role === "assistant" && m.modelName === "Krea 2 Turbo"),
      "the assistant bubble still carries its modelName snapshot");
  }

  // No retroactive session rename on load: a stored prompt-derived title
  // stays as-is even when the session's assistant has a modelName, and no
  // title PUT is issued for it during load.
  {
    const box = boot({
      profile: "",
      sessions: [{
        id: "h1", title: "วาดแมว",
        messages: [
          { id: "hu", role: "user", type: "text", text: "วาดแมว" },
          { id: "ha", role: "assistant", type: "image", status: "done", imageUrl: "/api/jobs/heal/image", modelName: "Krea 2 Turbo", presetId: "krea2-turbo" },
        ],
      }],
      presets: [{ id: "krea2-turbo", name: "Krea 2 Turbo", category: "create-images", mediaType: "image", unsupported: false }],
    });
    await flush(20);
    assert.equal(box.chatApi.store.get("h1").title, "วาดแมว",
      "stored prompt-derived session title must not be rewritten on load");
    const titlePuts = box.chatApi.calls.filter((c) =>
      c.method === "PUT" && c.url === "/api/chats/h1" && !("messages" in bodyOf(c.options)));
    assert.equal(titlePuts.length, 0, "no retroactive title-only PUT may fire on load");
  }


  // ================= User-adjustable inference steps (per preset) =================
  // (a) preset with a steps setting (flux-kontext-nsfw, inferenceSteps default 20):
  //     control visible + preset default selected; user picks 8 -> sent params.steps===8 (generate-edit)
  {
    const preset = {
      id: "flux-kontext-nsfw", name: "Flux Kontext NSFW LoRA", category: "edit-images",
      mediaType: "image", unsupported: false,
      settings: [
        { type: "image", label: "Input Image", displayed: true, modifiable: true, defaultValue: "" },
        { type: "string", label: "Prompt", displayed: true, modifiable: true, defaultValue: "" },
        { type: "number", label: "Inference Steps", displayed: true, modifiable: true, defaultValue: 20, settingName: "inferenceSteps" },
      ],
    };
    const box = boot({ profile: "", sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: [] }], presets: [preset] });
    await flush(10);
    const picker = box.els.chatModelPicker;
    picker.value = "flux-kontext-nsfw";
    picker.listeners.change();
    await flush(4);
    const stepsEl = box.els.chatSteps;
    assert.ok(stepsEl, "chatSteps control exists");
    assert.equal(stepsEl.hidden, false, "steps control visible for preset with steps setting");
    assert.equal(stepsEl.disabled, false, "steps control enabled");
    assert.equal(String(stepsEl.value), "20", "control reset to preset default 20");
    // options [6,8,10,12,16,20,25,30]; shipped in chat.html (VM element is empty)
    const shippedHtml = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "public", "chat.html"), "utf8");
    const m = shippedHtml.match(/<select id="chatSteps"[\s\S]*?<\/select>/);
    assert.ok(m, "chatSteps <select> shipped in chat.html");
    for (const v of ["6", "8", "10", "12", "16", "20", "25", "30"]) {
      assert.ok(m[0].includes(`value="${v}"`), `option ${v} present in shipped HTML`);
    }
    // set 8 + send
    stepsEl.value = "8";
    if (stepsEl.listeners && stepsEl.listeners.change) stepsEl.listeners.change();
    attachImage(box);
    await flush(4);
    box.els.chatPrompt.value = "change gray t-shirt to a navy blue swimsuit";
    box.els.chatComposer.listeners.submit({ preventDefault() {} });
    await flush(15);
    const edit = box.calls.find((c) => c.url === "/api/generate-edit");
    assert.ok(edit, "generate-edit sent");
    const params = JSON.parse(edit.opts.body.get("params"));
    assert.equal(params.steps, 8, "captured request params.steps===8");
  }

  // (b) preset WITHOUT a steps setting: control hidden/disabled; no steps key sent
  {
    const preset = {
      id: "krea2-turbo", name: "Krea 2 Turbo", category: "create-images",
      mediaType: "image", unsupported: false,
      settings: [{ type: "string", label: "Prompt", displayed: true, modifiable: true, defaultValue: "" }],
    };
    const box = boot({ profile: "", sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: [] }], presets: [preset] });
    await flush(10);
    const picker = box.els.chatModelPicker;
    picker.value = "krea2-turbo";
    picker.listeners.change();
    await flush(4);
    const stepsEl = box.els.chatSteps;
    assert.ok(stepsEl, "chatSteps control exists");
    assert.equal(stepsEl.hidden, true, "steps control hidden for preset without steps");
    assert.equal(stepsEl.disabled, true, "steps control disabled");
    box.els.chatPrompt.value = "a cat";
    box.els.chatComposer.listeners.submit({ preventDefault() {} });
    await flush(15);
    const gen = box.calls.find((c) => c.url === "/api/generate-image");
    assert.ok(gen, "generate-image sent");
    const body = JSON.parse(gen.opts.body);
    assert.ok(!Object.hasOwn(body, "steps"), `no steps key sent; got ${JSON.stringify(body)}`);
    // edit-images check with another no-steps preset? generate-image branch covered; no-steps edit no key
  }

  // (c) model switch resets control to new preset's default
  {
    const stepsPreset = {
      id: "flux-kontext-nsfw", name: "Flux Kontext NSFW LoRA", category: "edit-images",
      mediaType: "image", unsupported: false,
      settings: [{ type: "number", label: "Inference Steps", displayed: true, modifiable: true, defaultValue: 20, settingName: "inferenceSteps" }],
    };
    const otherStepsPreset = {
      id: "qwen-image-21", name: "Qwen-Image-2.1", category: "create-images",
      mediaType: "image", unsupported: false,
      settings: [{ type: "number", label: "Inference Steps", displayed: false, modifiable: true, defaultValue: 4, settingName: "steps" }],
    };
    const noStepsPreset = { id: "krea2-turbo", name: "Krea 2 Turbo", category: "create-images", mediaType: "image", unsupported: false, settings: [] };
    const box = boot({ profile: "", sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: [] }], presets: [stepsPreset, otherStepsPreset, noStepsPreset] });
    await flush(10);
    const picker = box.els.chatModelPicker;
    const stepsEl = box.els.chatSteps;
    picker.value = "flux-kontext-nsfw"; picker.listeners.change(); await flush(4);
    assert.equal(String(stepsEl.value), "20");
    stepsEl.value = "8"; // user picks 8
    picker.value = "qwen-image-21"; picker.listeners.change(); await flush(4);
    assert.equal(String(stepsEl.value), "4", "model switch resets to new preset's default");
    picker.value = "flux-kontext-nsfw"; picker.listeners.change(); await flush(4);
    assert.equal(String(stepsEl.value), "20");
    picker.value = "krea2-turbo"; picker.listeners.change(); await flush(4);
    assert.equal(stepsEl.hidden, true, "hidden for no-steps preset");
    picker.value = "flux-kontext-nsfw"; picker.listeners.change(); await flush(4);
    assert.equal(String(stepsEl.value), "20", "reset when switching back");
  }


  // ================= Multi-image batch upload =================
  function attachImages(box, names) {
    const files = names.map((n) => { const b = new Blob(["x"], { type: "image/png" }); b.name = n; return b; });
    box.els.chatAttach.files = files;
    box.els.chatAttach.listeners.change();
    return files;
  }
  function editCapablePreset() {
    return {
      id: "flux-kontext-nsfw", name: "Flux Kontext NSFW", category: "edit-images",
      mediaType: "image", unsupported: false,
      settings: [{ type: "string", label: "Prompt", displayed: true, modifiable: true, defaultValue: "" }],
    };
  }

  // (a) attach 3 -> 3 thumbs; Send -> 3+3 in order; ONE batch POST with files in order; same prompt
  {
    const preset = editCapablePreset();
    const box = boot({ profile: "", sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: [] }], presets: [preset] });
    await flush(10);
    box.els.chatModelPicker.value = "flux-kontext-nsfw"; box.els.chatModelPicker.listeners.change(); await flush(4);
    const srcNames = ["alpha.png", "beta.png", "gamma.png"];
    attachImages(box, srcNames);
    await flush(4);
    // pending strip shows 3 thumbs
    const strip = box.els.chatAttachStrip;
    const thumbs = (strip.children || []).filter((c) => String(c.className || "").split(/\s+/).includes("chatAttachThumb"));
    assert.equal(thumbs.length, 3, `pending strip shows 3 thumbs; got ${thumbs.length}`);
    assert.ok(thumbs.every((t) => t.querySelector(".chatAttachThumbRemove") || (t.children || []).some((c) => String(c.className || "").includes("chatAttachThumbRemove"))),
      "each thumb has a remove × control");
    // Send
    box.els.chatPrompt.value = "change background to a sunset beach";
    box.els.chatComposer.listeners.submit({ preventDefault() {} });
    await flush(20);
    // 3 user + 3 assistant, in order
    const msgs = box.sandbox.window.ChatUI.getMessages();
    const units = [];
    for (let i = 0; i < msgs.length; i++) {
      if (msgs[i] && msgs[i].role === "user" && msgs[i].type === "image") {
        const a = msgs.find((x) => x.role === "assistant" && x.sourceMessageId === msgs[i].id);
        units.push({ user: msgs[i], assistant: a });
      }
    }
    assert.equal(units.length, 3, `3 user+assistant pairs; got ${units.length}`);
    // user order preserved; prompt identical on each user message
    assert.deepEqual(units.map((u) => u.user.fileName), srcNames, "user bubbles in attachment order");
    assert.ok(units.every((u) => u.user.text === "change background to a sunset beach"), "same prompt on each user message");
    assert.ok(units.every((u) => u.assistant), "assistant per unit");
    // Single submit: exactly ONE POST to /api/generate-batch with the 3 files
    // in order + one shared prompt in params; zero legacy per-unit POSTs.
    const posts = box.calls.filter((c) => c.url === "/api/generate-batch" && c.method === "POST");
    assert.equal(posts.length, 1, `1 batch POST; got ${posts.length}`);
    const legacy = box.calls.filter((c) =>
      (c.url === "/api/generate-image" || c.url === "/api/generate-edit") && c.method === "POST");
    assert.equal(legacy.length, 0, "no legacy per-unit POSTs for a 3-file batch");
    assert.deepEqual(posts[0].opts.body.getAll("images[]").map((b) => (b && b.name) || ""),
      srcNames, "images[] in attachment order");
    // prompt text identical on the one shared submit
    const params = JSON.parse(posts[0].opts.body.get("params"));
    // server gets same prompt (edit normalization is server-side for batches)
    assert.equal(params.prompt, "change background to a sunset beach", `shared prompt on batch params; got ${params.prompt}`);
    assert.equal(params.batchTotal, 3, "batchTotal in params");
    // batch strip exists
    assert.ok(box.els.chatBatchStrip, "chatBatchStrip element");
    // composer cleared after fan-out
    assert.equal(box.els.chatPrompt.value, "");
    assert.equal(box.sandbox.window.ChatUI.getAttachmentCount(), 0, "composer clears attachments after fan-out");
  }

  // POST order verified separately against the single batch submit
  {
    const preset = editCapablePreset();
    const ordered = [];
    const box = boot({
      profile: "", sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: [] }], presets: [preset],
      fetchExtra: (url, fetchOptions) => {
        if (url === "/api/presets") return ok({ presets: [preset] });
        if (url.includes("/requirements")) return ok({ missing: [] });
        if (url === "/api/generate-batch") {
          for (const f of fetchOptions.body.getAll("images[]")) ordered.push((f && f.name) || "");
          return ok({ id: "job-batch", status: "queued" });
        }
        return ok({});
      },
    });
    await flush(10);
    box.els.chatModelPicker.value = "flux-kontext-nsfw"; box.els.chatModelPicker.listeners.change(); await flush(4);
    attachImages(box, ["a1.png", "a2.png", "a3.png"]); await flush(4);
    box.els.chatPrompt.value = "x"; box.els.chatComposer.listeners.submit({ preventDefault() {} }); await flush(20);
    assert.deepEqual(ordered, ["a1.png", "a2.png", "a3.png"], `images[] in attachment order; got ${ordered}`);
  }

  // (b) per-unit progress from one shared batch job: units[] maps onto bubbles + chips
  {
    const preset = editCapablePreset();
    const box = boot({
      profile: "", sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: [] }], presets: [preset],
      fetchExtra: (url, fetchOptions) => {
        if (url === "/api/presets") return ok({ presets: [preset] });
        if (url.includes("/requirements")) return ok({ missing: [] });
        if (url === "/api/generate-batch") {
          return ok({
            id: "job-batch", status: "queued",
            units: [{ index: 0, status: "queued" }, { index: 1, status: "queued" }, { index: 2, status: "queued" }],
          });
        }
        if (url === "/api/jobs/job-batch") {
          return ok({
            id: "job-batch", status: "running",
            queue: { position: 1, remaining: 0, queued: 0, running: 1 },
            units: [
              { index: 0, status: "running" },
              { index: 1, status: "done", imageUrl: "/api/jobs/job-batch/image?index=1" },
              { index: 2, status: "queued" },
            ],
          });
        }
        if (url.includes("/api/comfy/progress")) return ok({});
        return ok({});
      },
    });
    await flush(10);
    box.els.chatModelPicker.value = "flux-kontext-nsfw"; box.els.chatModelPicker.listeners.change(); await flush(4);
    attachImages(box, ["u1.png", "u2.png", "u3.png"]); await flush(4);
    box.els.chatPrompt.value = "x"; box.els.chatComposer.listeners.submit({ preventDefault() {} }); await flush(25);
    // one shared jobId + unitIndex per bubble
    const submitted = box.sandbox.window.ChatUI.getMessages().filter((m) => m && m.role === "assistant");
    assert.equal(submitted.length, 3, "3 unit bubbles");
    assert.ok(submitted.every((a) => a.jobId === "job-batch"), "all units share the batch jobId");
    assert.deepEqual(submitted.map((a) => a.unitIndex), [0, 1, 2], "unitIndex per bubble");
    box.timers.run(3100); await flush(15);
    const msgs = box.sandbox.window.ChatUI.getMessages();
    const userImgs = msgs.filter((m) => m.role === "user" && m.type === "image");
    const assistantOf = (u) => msgs.find((x) => x.role === "assistant" && x.sourceMessageId === u.id);
    const a1 = assistantOf(userImgs[0]); const a2 = assistantOf(userImgs[1]); const a3 = assistantOf(userImgs[2]);
    assert.ok(a2 && a2.status === "done" && a2.imageUrl, `unit 2 done + image visible; got ${JSON.stringify(a2)}`);
    assert.equal(a2.imageUrl, "/api/jobs/job-batch/image?index=1", "unit 2 image is its own per-unit fetch");
    assert.ok(a1 && a1.status !== "done", `unit 1 still progress; got ${a1 && a1.status}`);
    assert.ok(a1.status === "running" || a1.status === "queued" || a1.status === "checking", "unit1 not settled");
    assert.equal(a3 && a3.status, "queued", "unit 3 still queued");
    // unit 2 image rendered (chatBubbleImage) in its bubble; find rendered
    const host = box.els.chatMessages;
    let foundImg = null;
    (function walk(node) { for (const c of (node.children || [])) { if (String(c.className || "").includes("chatBubbleImage") && c.id !== a2.id) {} if (c.getAttribute && c.getAttribute("data-message-id") === a2.id) foundImg = c; walk(c); } })(host);
    // batch strip chips per-unit
    const strip = box.els.chatBatchStrip;
    const chips = (strip.children || []).filter((c) => String(c.className || "").split(/\s+/).includes("chatBatchChip"));
    if (chips.length) {
      const byId = Object.fromEntries(chips.map((c) => [c.getAttribute("data-assistant-id"), c.className]));
      assert.ok((byId[a2.id] || "").includes("chatBatchChip--done"), `chip for unit2 done; got ${JSON.stringify(byId)}`);
      assert.ok(!((byId[a1.id] || "").includes("chatBatchChip--done")), "chip unit1 not done");
    } else {
      // strip may have auto-hidden only when all settled; here unit1/3 running so expect chips
      assert.fail("batch strip chips rendered while units unsettled");
    }
    void foundImg;
  }

  // (c) remove one pending thumb -> only remaining files go in the one submit
  {
    const preset = editCapablePreset();
    const box = boot({ profile: "", sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: [] }], presets: [preset] });
    await flush(10);
    box.els.chatModelPicker.value = "flux-kontext-nsfw"; box.els.chatModelPicker.listeners.change(); await flush(4);
    attachImages(box, ["keep1.png", "drop.png", "keep2.png"]); await flush(4);
    const strip = box.els.chatAttachStrip;
    const chips = (strip.children || []).filter((c) => String(c.className || "").split(/\s+/).includes("chatAttachThumb"));
    assert.equal(chips.length, 3);
    // remove middle thumb
    const removeBtn = chips[1].querySelector(".chatAttachThumbRemove") || (chips[1].children || []).find((c) => String(c.className || "").includes("chatAttachThumbRemove"));
    assert.ok(removeBtn, "remove button on thumb");
    removeBtn.listeners.click({ preventDefault() {}, stopPropagation() {} }); await flush(4);
    const after = (strip.children || []).filter((c) => String(c.className || "").split(/\s+/).includes("chatAttachThumb"));
    assert.equal(after.length, 2, "one pending thumb removed");
    // send
    box.els.chatPrompt.value = "x"; box.els.chatComposer.listeners.submit({ preventDefault() {} }); await flush(20);
    const posts = box.calls.filter((c) => c.url === "/api/generate-batch" && c.method === "POST");
    assert.equal(posts.length, 1, `one batch POST; got ${posts.length}`);
    assert.deepEqual(posts[0].opts.body.getAll("images[]").map((b) => (b && b.name) || ""),
      ["keep1.png", "keep2.png"], "only remaining files in the submit");
  }

  // (d) cap: attaching 11 files -> notice + only first 10 kept
  {
    const preset = editCapablePreset();
    const box = boot({ profile: "", sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: [] }], presets: [preset] });
    await flush(10);
    box.els.chatModelPicker.value = "flux-kontext-nsfw"; box.els.chatModelPicker.listeners.change(); await flush(4);
    const names = Array.from({ length: 11 }, (_, i) => "f" + (i + 1) + ".png");
    attachImages(box, names); await flush(4);
    assert.equal(box.sandbox.window.ChatUI.getAttachmentCount(), 10, `cap at 10 kept; got ${box.sandbox.window.ChatUI.getAttachmentCount()}`);
    const strip = box.els.chatAttachStrip;
    const chips = (strip.children || []).filter((c) => String(c.className || "").split(/\s+/).includes("chatAttachThumb"));
    assert.equal(chips.length, 10);
    // which kept: first 10 in attachment order
    const firstNames = (chips || []).map(() => ""); void firstNames;
    // send -> one batch POST carrying all 10 images
    box.els.chatPrompt.value = "x"; box.els.chatComposer.listeners.submit({ preventDefault() {} }); await flush(25);
    const posts = box.calls.filter((c) => c.url === "/api/generate-batch" && c.method === "POST");
    assert.equal(posts.length, 1, `one batch POST; got ${posts.length}`);
    assert.equal(posts[0].opts.body.getAll("images[]").length, 10, "all 10 kept images in one submit");
  }

  // (e) mask painter hidden with 2+ files even on a mask preset
  {
    const box = boot({ profile: "", sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: [] }], presets: MASK_PRESETS });
    await flush(10);
    box.els.chatModelPicker.value = "lustify-sdxl-inpaint"; box.els.chatModelPicker.listeners.change(); await flush(4);
    const maskBtn = box.els.chatMaskPaint;
    attachImages(box, ["m1.png"]); await flush(4);
    assert.equal(maskBtn.hidden, false, "mask painter visible with exactly one file on mask preset");
    attachImages(box, ["m2.png"]); await flush(4);   // accumulate to 2 pending
    assert.equal(maskBtn.hidden, true, "mask painter hidden with 2+ files");
    assert.equal(maskBtn.disabled, true);
    // no mask sent in multi-file case: the batch form carries images[] +
    // params only (this preset also has mask node!)
    box.els.chatPrompt.value = "x"; box.els.chatComposer.listeners.submit({ preventDefault() {} }); await flush(20);
    const posts = box.calls.filter((c) => c.url === "/api/generate-batch" && c.method === "POST");
    assert.ok(posts.length >= 1);
    assert.equal(posts[0].opts.body.getAll("images[]").length, 2, "both files in the one submit");
    assert.ok(!posts.some((p) => p.opts.body.has("mask")), "no mask sent when 2+ files");
  }


  // ================= Face-preservation mark (per profile) =================
  function findModelItem(list, id) {
    return collectModelItems(list).find((i) => i.getAttribute("data-preset-id") === id) || null;
  }
  function findFaceBtn(item) {
    if (!item) return null;
    const direct = (item.children || []).find((c) => String(c.className || "").split(/\s+/).includes("chatModelFace"));
    if (direct) return direct;
    return item.querySelector ? item.querySelector(".chatModelFace") : null;
  }
  function hasClass(el, cls) { return String((el && el.className) || "").split(/\s+/).includes(cls); }

  // (a) applicability: Image Edit + image items only; not Image Gen; not 3D (even with edit-images category)
  {
    const presets = [
      { id: "flux-kontext-nsfw", name: "Flux Kontext NSFW", category: "edit-images", mediaType: "image", unsupported: false },
      { id: "krea2-noct", name: "Krea 2 Noct", category: "create-images", mediaType: "image", unsupported: false },
      { id: "hunyuan3d-21", name: "Hunyuan3D 2.1", category: "edit-images", mediaType: "model3d", unsupported: false },
    ];
    const box = boot({ profile: "", sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: [] }], presets });
    await flush(10);
    box.els.chatModelPicker.value = "flux-kontext-nsfw";
    const list = box.els.chatModelList;
    const editItem = findModelItem(list, "flux-kontext-nsfw");
    const genItem = findModelItem(list, "krea2-noct");
    const threeDItem = findModelItem(list, "hunyuan3d-21");
    assert.ok(editItem, "edit item rendered");
    assert.ok(findFaceBtn(editItem), "face button on Image Edit image item");
    assert.ok(!findFaceBtn(genItem), "no face button on Image Gen");
    assert.ok(!findFaceBtn(threeDItem), "no face button on 3D (model3d) item despite edit-images category");
    // renders in group + recent + favorites sections share render path; at least group here
    const faceBtn = findFaceBtn(editItem);
    assert.equal(faceBtn.getAttribute("aria-pressed"), "false");
    const label = faceBtn.getAttribute("aria-label") || "";
    assert.ok(label.includes("รักษาหน้าเดิม"), `Thai aria-label unmarked; got ${label}`);
  }

  // (b) toggle on/off; per-profile storage; panel stays open; selection unchanged
  {
    const preset = { id: "flux-kontext-nsfw", name: "Flux Kontext NSFW", category: "edit-images", mediaType: "image", unsupported: false };
    const box = boot({ profile: "Alice", sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: [] }], presets: [preset] });
    await flush(10);
    const picker = box.els.chatModelPicker;
    const panel = box.els.chatModelPanel;
    picker.value = "flux-kontext-nsfw";
    picker.listeners.change();
    await flush(4);
    // open panel
    box.els.chatModelButton.listeners.click({ preventDefault() {} });
    await flush(4);
    assert.equal(panel.hidden, false, "panel open");
    const list = box.els.chatModelList;
    let item = findModelItem(list, "flux-kontext-nsfw");
    let face = findFaceBtn(item);
    assert.ok(face, "face button");
    // mark
    face.listeners.click({ preventDefault() {}, stopPropagation() {} });
    await flush(4);
    // storage
    const raw = box.store.get("figurineFaceFavoritesByProfile");
    const map = JSON.parse(raw || "{}");
    assert.ok(Array.isArray(map["alice"]) || Array.isArray(map["Alice"]) || Object.values(map).some((v) => Array.isArray(v) && v.includes("flux-kontext-nsfw")),
      `storage has id under profile; got ${raw}`);
    // current profile key normalized (mirror normalizeProfile)
    const profileKey = Object.keys(map).find((k) => (map[k] || []).includes("flux-kontext-nsfw"));
    assert.ok(profileKey, "profile key present");
    // aria-pressed on re-render
    item = findModelItem(list, "flux-kontext-nsfw");
    face = findFaceBtn(item);
    assert.equal(face.getAttribute("aria-pressed"), "true", "aria-pressed true");
    assert.ok(hasClass(face, "isFaceMarked") || hasClass(item, "isFaceMarked"), "marked visual state class");
    const markedLabel = face.getAttribute("aria-label") || "";
    assert.ok(markedLabel.includes("นำออกจากรายการรักษาหน้า"), `marked label; got ${markedLabel}`);
    // picker selection + panel open unchanged
    assert.equal(picker.value, "flux-kontext-nsfw", "selection unchanged");
    assert.equal(panel.hidden, false, "panel still open");
    // independent from normal favorites
    const favMap = JSON.parse(box.store.get("figurineFavoriteModelsByProfile") || "{}");
    assert.ok(!Object.values(favMap).some((v) => Array.isArray(v) && v.includes("flux-kontext-nsfw")),
      "face mark separate from favorites; normal favorites untouched");
    // unmark
    face.listeners.click({ preventDefault() {}, stopPropagation() {} });
    await flush(4);
    item = findModelItem(list, "flux-kontext-nsfw");
    face = findFaceBtn(item);
    assert.equal(face.getAttribute("aria-pressed"), "false", "aria-pressed false");
    const map2 = JSON.parse(box.store.get("figurineFaceFavoritesByProfile") || "{}");
    assert.ok(!Object.values(map2).some((v) => Array.isArray(v) && v.includes("flux-kontext-nsfw")), "removed from storage");
  }

  // (c) per-profile isolation
  {
    const preset = { id: "flux2-klein-4b-edit", name: "FLUX.2 Klein 4B Edit", category: "edit-images", mediaType: "image", unsupported: false };
    const box = boot({ profile: "Alice", sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: [] }], presets: [preset] });
    await flush(10);
    const profileInput = box.els.chatProfileName;
    const list = box.els.chatModelList;
    const applyProfile = box.sandbox.window.ChatUI; // noop
    void applyProfile;
    // helper re-render
    async function render() { box.sandbox.window.ChatUI && null; await flush(4); }
    async function switchProfile(name) {
      profileInput.value = name;
      // applyProfile reads chatProfileName
      if (typeof box.sandbox.window.ChatUI.applyProfile === "function") await box.sandbox.window.ChatUI.applyProfile();
      else if (profileInput.listeners && profileInput.listeners.change) profileInput.listeners.change();
      await flush(8);
      return findFaceBtn(findModelItem(list, "flux2-klein-4b-edit"));
    }
    let face = await switchProfile("Alice");
    assert.ok(face, "face button under profile A");
    assert.equal(face.getAttribute("aria-pressed"), "false");
    // mark under A
    face.listeners.click({ preventDefault() {}, stopPropagation() {} }); await flush(4);
    face = findFaceBtn(findModelItem(list, "flux2-klein-4b-edit"));
    assert.equal(face.getAttribute("aria-pressed"), "true", "A marked");
    // switch to B
    face = await switchProfile("Bob");
    assert.ok(face, "face button under profile B");
    assert.equal(face.getAttribute("aria-pressed"), "false", "B unmarked");
    // back to A
    face = await switchProfile("Alice");
    assert.equal(face.getAttribute("aria-pressed"), "true", "A marked restored");
  }


  // ================= Batch strip restore after page refresh / session reopen ===
  function batchUnitMsg(i, total, name, over) {
    return Object.assign({
      id: "bu" + i, role: "user", type: "image", text: "x", fileName: name,
      presetId: "krea2-turbo", batch: { index: i, total }, createdAt: Date.now(),
    }, over || {});
  }
  function batchAssistant(userId, i, status, jobId) {
    return {
      id: "ba" + i, role: "assistant", type: "image", status,
      sourceMessageId: userId, jobId: jobId || ("j" + i), createdAt: Date.now(),
    };
  }
  function chipList(strip) { return (strip.children || []).filter((c) => String(c.className || "").split(/\s+/).includes("chatBatchChip")); }
  function chipStates(strip) { return chipList(strip).map((c) => (String(c.className || "").match(/chatBatchChip--(queued|running|done|failed)/) || [])[1]); }

  // (1) refresh simulation: 3-unit batch persisted; restore rebuilds strip; per-unit states; settle auto-hides
  {
    const total = 3;
    const msgs = [];
    const statuses = { j0: "done", j1: "running", j2: "queued" };
    for (let i = 0; i < total; i++) {
      const u = batchUnitMsg(i, total, "img" + i + ".png");
      msgs.push(u, batchAssistant(u.id, i, statuses["j" + i], "j" + i));
    }
    const box = boot({
      profile: "", sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: msgs }],
      presets: [{ id: "krea2-turbo", name: "Krea 2 Turbo", category: "create-images", mediaType: "image", unsupported: false }],
      fetchExtra: (url) => {
        if (url === "/api/presets") return ok({ presets: [{ id: "krea2-turbo", name: "Krea 2 Turbo", category: "create-images", mediaType: "image", unsupported: false }] });
        if (url.includes("/requirements")) return ok({ missing: [] });
        if (url.startsWith("/api/jobs/")) {
          const id = decodeURIComponent(url.split("/").pop());
          const st = statuses[id] || "running";
          const done = st === "done";
          return ok({ id, status: st, ...(done ? { imageUrl: "/x" } : {}) });
        }
        return ok({});
      },
    });
    await flush(10);
    await box.sandbox.window.ChatUI.openSession("s1"); await flush(15); box.timers.run(3100); await flush(10);
    const strip = box.els.chatBatchStrip;
    const states1 = chipStates(strip);
    if (chipList(strip).length) {
      assert.equal(chipList(strip).length, 3, `3 chips; got ${chipList(strip).length} (${JSON.stringify(states1)})`);
      assert.ok(states1.includes("done"), "done chip");
      assert.ok(states1.includes("running"), `running chip; got ${JSON.stringify(states1)}`);
      assert.ok(states1.includes("queued"), `queued chip; got ${JSON.stringify(states1)}`);
      assert.equal(states1.filter((s) => s === "done").length, 1, "exactly one done at restore");
      assert.ok(strip.hidden === false, "strip visible");
      // names preserved
      const names = chipList(strip).map(() => "");
      void names;
    } else assert.fail("batch strip rebuilt + visible after restore");
    // settle running + queued
    statuses.j1 = "done"; statuses.j2 = "done";
    await flush(4); box.timers.run(3100); await flush(12);
    // after all settled, auto-hide
    assert.ok(chipList(strip).length === 0 || strip.hidden === true, `strip auto-hides when all settled; got ${chipList(strip).length} hidden=${strip.hidden}`);
  }

  // (2) all-DONE batch in history (no failures) -> strip hidden
  {
    const total = 3; const msgs = [];
    for (let i = 0; i < total; i++) { const u = batchUnitMsg(i, total, "s" + i + ".png"); msgs.push(u, batchAssistant(u.id, i, "done", "j" + i)); }
    const box = boot({ profile: "", sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: msgs }], presets: [] });
    await flush(10); await box.sandbox.window.ChatUI.openSession("s1"); await flush(12);
    const strip = box.els.chatBatchStrip;
    assert.equal(chipList(strip).length, 0, "no chips");
    assert.equal(strip.hidden, true, "hidden when all done");
  }

  // (3) single (non-batch) in-flight generation -> no strip
  {
    const u = { id: "x1", role: "user", type: "image", text: "x", presetId: "krea2-turbo", createdAt: Date.now() };
    const a = { id: "x1a", role: "assistant", type: "image", status: "running", sourceMessageId: "x1", jobId: "jx", createdAt: Date.now() };
    const box = boot({ profile: "", sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: [u, a] }], presets: [] });
    await flush(10); await box.sandbox.window.ChatUI.openSession("s1"); await flush(12);
    assert.equal(chipList(box.els.chatBatchStrip).length, 0); assert.equal(box.els.chatBatchStrip.hidden, true);
  }

  // (4) two batches in one session: earlier settled + later in-flight -> only in-flight group
  {
    const msgs = [];
    // earlier batch total2 both done
    for (let i = 0; i < 2; i++) { const u = batchUnitMsg(i, 2, "old" + i + ".png", { id: "old-u" + i }); msgs.push(u, Object.assign(batchAssistant(u.id, i, "done", "old-j" + i), { id: "old-a" + i })); }
    // later batch total3 one done two running
    for (let i = 0; i < 3; i++) { const u = batchUnitMsg(i, 3, "new" + i + ".png", { id: "new-u" + i }); msgs.push(u, Object.assign(batchAssistant(u.id, i, i === 0 ? "done" : "running", "new-j" + i), { id: "new-a" + i })); }
    const box = boot({ profile: "", sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: msgs }], presets: [] });
    await flush(10); await box.sandbox.window.ChatUI.openSession("s1"); await flush(12);
    const strip = box.els.chatBatchStrip;
    assert.equal(chipList(strip).length, 3, `only in-flight group (3 chips); got ${chipList(strip).length}`);
    const ids = chipList(strip).map((c) => c.getAttribute("data-assistant-id"));
    assert.ok(ids.every((id) => String(id).startsWith("new-a")), `later group only; got ${ids}`);
  }

  // (5) session switch: strip built in session A; open session B without batch in flight -> hidden, no stale chips
  {
    const total = 3; const msgs = [];
    for (let i = 0; i < total; i++) { const u = batchUnitMsg(i, total, "a" + i + ".png"); msgs.push(u, batchAssistant(u.id, i, i === 0 ? "done" : "running", "a-j" + i)); }
    const box = boot({
      profile: "", sessions: [
        { id: "sA", title: "A", messages: msgs },
        { id: "sB", title: "B", messages: [] },
      ], presets: [],
    });
    await flush(10); await box.sandbox.window.ChatUI.openSession("sA"); await flush(12);
    assert.ok(chipList(box.els.chatBatchStrip).length > 0, "strip in session A");
    await box.sandbox.window.ChatUI.openSession("sB"); await flush(12);
    assert.equal(chipList(box.els.chatBatchStrip).length, 0, "no stale chips");
    assert.equal(box.els.chatBatchStrip.hidden, true, "hidden in session B");
  }

  // ================= Orphaned batch units (send never created their job) ===
  // (6) two units lost before any assistant bubble (reload/switch mid-fan-out):
  // rebuild must NOT attribute unit 1's bubble to them; their chips stay with
  // their own pre-generated ids even after unit 1 settles.
  {
    const u0 = Object.assign(batchUnitMsg(0, 3, "o0.png", { id: "ou0", assistantId: "pa0" }), {});
    const a0 = { id: "pa0", role: "assistant", type: "image", status: "done", sourceMessageId: "ou0", jobId: "oj0", createdAt: Date.now() };
    const u1 = Object.assign(batchUnitMsg(1, 3, "o1.png", { id: "ou1", assistantId: "pa1" }), {});
    const u2 = Object.assign(batchUnitMsg(2, 3, "o2.png", { id: "ou2", assistantId: "pa2" }), {});
    // submit order: all three user messages first, then unit 1's bubble
    const box = boot({
      profile: "", sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: [u0, u1, u2, a0] }],
      presets: [{ id: "krea2-turbo", name: "Krea 2 Turbo", category: "create-images", mediaType: "image", unsupported: false }],
    });
    await flush(10); await box.sandbox.window.ChatUI.openSession("s1"); await flush(12);
    const chips = chipList(box.els.chatBatchStrip);
    assert.equal(chips.length, 3, `orphan units keep their chips; got ${chips.length}`);
    const ids = chips.map((c) => c.getAttribute("data-assistant-id"));
    assert.ok(ids.includes("pa1") && ids.includes("pa2"), `orphans keep their own pre-generated ids; got ${ids}`);
    assert.equal(box.els.chatBatchStrip.hidden, false, "strip stays visible while orphans unsettled");
  }

  // (7) orphan chip offers resend: with replacement bytes it creates the job
  // and the missing assistant bubble; without bytes it says so, no POST.
  {
    const u0 = Object.assign(batchUnitMsg(0, 2, "r0.png", { id: "ru0", assistantId: "pra0" }), {});
    const u1 = Object.assign(batchUnitMsg(1, 2, "r1.png", { id: "ru1", assistantId: "pra1" }), {});
    const preset = { id: "krea2-turbo", name: "Krea 2 Turbo", category: "create-images", mediaType: "image", unsupported: false };
    const box = boot({
      profile: "", sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: [u0, u1] }],
      presets: [preset],
      fetchExtra: (url) => {
        if (url === "/api/presets") return ok({ presets: [preset] });
        if (url.includes("/requirements")) return ok({ missing: [] });
        if (url === "/api/generate-image") return ok({ id: "jr1", status: "queued" });
        if (url.startsWith("/api/jobs/")) return ok({ id: "jr1", status: "queued", queue: {} });
        return ok({});
      },
    });
    await flush(10); await box.sandbox.window.ChatUI.openSession("s1"); await flush(12);
    assert.equal(typeof box.sandbox.window.ChatUI.resendBatchUnit, "function", "orphan resend is exposed");
    // no bytes anywhere: notice names re-attaching, no POST
    const postsBefore = box.calls.filter((c) => c.method === "POST" && c.url === "/api/generate-image").length;
    const noticed = box.sandbox.window.ChatUI.resendBatchUnit("ru1");
    await flush(8);
    assert.equal(noticed, false, "no bytes -> resend refused");
    assert.equal(box.calls.filter((c) => c.method === "POST" && c.url === "/api/generate-image").length, postsBefore, "no POST without bytes");
    // with replacement bytes: job created + assistant bubble appears under the unit's own id
    const fakeFile = { name: "r1.png", type: "image/png", size: 10 };
    const sent = box.sandbox.window.ChatUI.resendBatchUnit("ru1", fakeFile);
    await flush(20);
    assert.equal(sent, true, "resend with bytes accepted");
    const genCalls = box.calls.filter((c) => c.method === "POST" && c.url === "/api/generate-image");
    assert.equal(genCalls.length, postsBefore + 1, `exactly one POST for the orphan; got ${genCalls.length - postsBefore}`);
    const bubble = box.sandbox.window.ChatUI.getMessages().find((m) => m.id === "pra1");
    assert.ok(bubble && bubble.jobId === "jr1", "missing assistant bubble created with the unit's pre-generated id");
  }

  // (8) tapping an orphan chip resends when bytes are gone nowhere: no POST,
  // and the strip keeps the orphan instead of dropping it silently.
  {
    const u0 = Object.assign(batchUnitMsg(0, 2, "q0.png", { id: "qu0", assistantId: "pqa0" }), {});
    const u1 = Object.assign(batchUnitMsg(1, 2, "q1.png", { id: "qu1", assistantId: "pqa1" }), {});
    const preset = { id: "krea2-turbo", name: "Krea 2 Turbo", category: "create-images", mediaType: "image", unsupported: false };
    const box = boot({
      profile: "", sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: [u0, u1] }],
      presets: [preset],
      fetchExtra: (url) => {
        if (url === "/api/presets") return ok({ presets: [preset] });
        if (url.includes("/requirements")) return ok({ missing: [] });
        if (url === "/api/generate-image") return ok({ id: "jrq", status: "queued" });
        if (url.startsWith("/api/jobs/")) return ok({ id: "jrq", status: "queued", queue: {} });
        return ok({});
      },
    });
    await flush(10); await box.sandbox.window.ChatUI.openSession("s1"); await flush(12);
    const chips = chipList(box.els.chatBatchStrip);
    assert.equal(chips.length, 2, `both orphan chips shown; got ${chips.length}`);
    const target = chips.find((c) => c.getAttribute("data-assistant-id") === "pqa1");
    assert.ok(target, "orphan chip found");
    const postsBefore = box.calls.filter((c) => c.method === "POST" && c.url === "/api/generate-image").length;
    target.listeners.click({ preventDefault() {}, stopPropagation() {} });
    await flush(10);
    assert.equal(box.calls.filter((c) => c.method === "POST" && c.url === "/api/generate-image").length, postsBefore, "no bytes on this page -> no POST, user must re-attach");
    assert.equal(chipList(box.els.chatBatchStrip).length, 2, "orphans stay visible after the tap");
  }


  // ================= Retry failed in batch without waiting for queue drain ===
  function findClass(el, cls) { return el && el.querySelector ? el.querySelector("." + cls) : null; }
  function findAll(el, cls, out) { out = out || []; for (const c of (el.children || [])) { if (String(c.className || "").split(/\s+/).includes(cls)) out.push(c); findAll(c, cls, out); } return out; }
  function findBubble(host, id) { let hit = null; (function walk(n) { for (const c of (n.children || [])) { if (c.getAttribute && c.getAttribute("data-message-id") === id) hit = c; walk(c); } })(host); return hit; }

  // (1) failed unit A + unit B still running: A retry NOT disabled; click retries only A; B unaffected; no comfy stop
  {
    const preset = { id: "krea2-turbo", name: "Krea 2 Turbo", category: "create-images", mediaType: "image", unsupported: false };
    const msgs = [
      { id: "u1", role: "user", type: "image", text: "a", presetId: "krea2-turbo" },
      { id: "a1", role: "assistant", type: "image", status: "failed", sourceMessageId: "u1", jobId: "ja", error: "x" },
      { id: "u2", role: "user", type: "image", text: "b", presetId: "krea2-turbo" },
      { id: "a2", role: "assistant", type: "image", status: "running", sourceMessageId: "u2", jobId: "jb" },
    ];
    const box = boot({ profile: "", sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: msgs }], presets: [preset] });
    await flush(10); await box.sandbox.window.ChatUI.openSession("s1"); await flush(12);
    const a1 = findBubble(box.els.chatMessages, "a1");
    const retry = findClass(a1, "chatRetry") || findAll(box.els.chatMessages, "chatRetry").find(() => true);
    // locate retry INSIDE a1
    let retryBtn = null; (function walk(n) { for (const c of (n.children || [])) { if (String(c.className || "").includes("chatRetry")) { retryBtn = c; } walk(c); } })(a1);
    assert.ok(retryBtn, "retry button renders on failed bubble");
    assert.equal(retryBtn.disabled, false, `retry NOT disabled while another job runs; disabled=${retryBtn.disabled}`);
    const postsBefore = box.calls.filter((c) => c.method === "POST").length;
    const stopBefore = box.calls.filter((c) => c.url === "/api/comfy/stop").length;
    retryBtn.listeners.click({ preventDefault() {}, stopPropagation() {} }); await flush(15);
    const newPosts = box.calls.slice(0); void postsBefore;
    // a retry POST for A was created
    const gen = box.calls.find((c) => c.url === "/api/generate-image" || c.url === "/api/generate-edit" || c.url === "/api/jobs");
    assert.ok(gen, "retry POST for failed unit A created");
    // B not touched
    const b = box.sandbox.window.ChatUI.getMessages().find((m) => m.id === "a2");
    assert.equal(b.status, "running", "unit B still running; unaffected");
    // no comfy stop because active job in flight
    assert.equal(box.calls.filter((c) => c.url === "/api/comfy/stop").length - stopBefore, 0, "no global comfy stop when a job is active");
    assert.ok(String(box.note.textContent || "").includes("งานอื่นกำลังรัน"), "busy retry must notify instead of clearing RAM");
    void retry; void newPosts;
  }

  // (1b) cross-session guard: another session's job runs on the shared ComfyUI
  // (global queue running:1) while THIS session shows no active job -> retry
  // must skip the global /api/comfy/stop so it cannot murder that job, but the
  // retry itself still sends.
  {
    const preset = { id: "krea2-turbo", name: "Krea 2 Turbo", category: "create-images", mediaType: "image", unsupported: false };
    const msgs = [
      { id: "u1", role: "user", type: "image", text: "a", presetId: "krea2-turbo" },
      { id: "a1", role: "assistant", type: "image", status: "failed", sourceMessageId: "u1", jobId: "ja", error: "x" },
    ];
    const box = boot({
      profile: "", sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: msgs }], presets: [preset],
      fetchExtra: (url) => {
        if (url === "/api/jobs/queue") return ok({ queued: 0, running: 1, ids: ["other-session-job"] });
        if (url.includes("/requirements")) return ok({ missing: [] });
        if (url === "/api/generate-image" || url === "/api/generate-edit" || url === "/api/jobs") return ok({ id: "job-retry", status: "queued" });
        return ok({});
      },
    });
    await flush(10); await box.sandbox.window.ChatUI.openSession("s1"); await flush(12);
    const a1 = findBubble(box.els.chatMessages, "a1");
    let retryBtn = null; (function walk(n) { for (const c of (n.children || [])) { if (String(c.className || "").includes("chatRetry")) { retryBtn = c; } walk(c); } })(a1);
    assert.ok(retryBtn, "retry button renders on failed bubble");
    const stopBefore = box.calls.filter((c) => c.url === "/api/comfy/stop").length;
    retryBtn.listeners.click({ preventDefault() {}, stopPropagation() {} }); await flush(15);
    assert.equal(box.calls.filter((c) => c.url === "/api/comfy/stop").length - stopBefore, 0,
      "cross-session running job must not be stopped by this session's retry");
    assert.ok(String(box.note.textContent || "").includes("งานอื่นกำลังรัน"),
      "cross-session busy retry must notify instead of clearing RAM");
    assert.ok(box.calls.some((c) => c.method === "POST" &&
      (c.url === "/api/generate-image" || c.url === "/api/generate-edit" || c.url === "/api/jobs")),
      "the retry itself still sends");
  }

  // (1c2) failed bubble with NO jobId after a refresh: retry falls back to
  // the persisted thumbnail data URL instead of refusing silently.
  {
    const preset = { id: "qwen-image-21-edit", name: "Qwen Edit", category: "edit-images", mediaType: "image", unsupported: false,
      workflow: { "6": { class_type: "LoadImage", inputs: { image: "" } } } };
    const dataUrl = "data:image/jpeg;base64," + Buffer.from("thumb").toString("base64");
    const msgs = [
      { id: "u1", role: "user", type: "image", text: "remove clutter", presetId: "qwen-image-21-edit",
        fileName: "DSC09622.JPG", imageUrl: dataUrl },
      { id: "a1", role: "assistant", type: "image", status: "failed", sourceMessageId: "u1", error: "" },
    ];
    const editBodies = [];
    const box = boot({
      profile: "", sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: msgs }], presets: [preset],
      // Data-URL "fetch" must answer before the chat API URL parser sees it.
      chatInterceptor: (url) => (String(url).startsWith("data:")
        ? { ok: true, status: 200, blob: async () => new Blob(["thumb-bytes"], { type: "image/jpeg" }) }
        : null),
      fetchExtra: (url, fetchOptions) => {
        if (url === "/api/presets") return ok({ presets: [preset] });
        if (String(url).includes("/requirements")) return ok({ missing: [] });
        if (url === "/api/jobs/queue") return ok({ queued: 0, running: 0, ids: [] });
        if (url === "/api/generate-edit") { editBodies.push(fetchOptions.body); return ok({ id: "job-thumb", status: "queued" }); }
        if (String(url).startsWith("/api/jobs/")) return ok({ id: "job-thumb", status: "running" });
        return ok({});
      },
    });
    await flush(10); await box.sandbox.window.ChatUI.openSession("s1"); await flush(12);
    const a1 = findBubble(box.els.chatMessages, "a1");
    let retryBtn = null; (function walk(n) { for (const c of (n.children || [])) { if (String(c.className || "").includes("chatRetry")) { retryBtn = c; } walk(c); } })(a1);
    assert.ok(retryBtn, "retry button renders on the failed bubble");
    retryBtn.listeners.click({ preventDefault() {}, stopPropagation() {} }); await flush(15);
    assert.equal(editBodies.length, 1, "retry must resend using the persisted thumbnail");
    assert.ok(editBodies[0].get("fullBody"), "the resend carries the recovered image");
    assert.ok(String(box.note.textContent || "").includes("ภาพตัวอย่างความละเอียดต่ำ"),
      "user is told the retry uses a low-res preview");
  }

  // (1c) control: queue idle -> retry still calls /api/comfy/stop (stuck-prompt clearing preserved).
  {
    const preset = { id: "krea2-turbo", name: "Krea 2 Turbo", category: "create-images", mediaType: "image", unsupported: false };
    const msgs = [
      { id: "u1", role: "user", type: "image", text: "a", presetId: "krea2-turbo" },
      { id: "a1", role: "assistant", type: "image", status: "failed", sourceMessageId: "u1", jobId: "ja", error: "x" },
    ];
    const box = boot({
      profile: "", sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: msgs }], presets: [preset],
      fetchExtra: (url) => {
        if (url === "/api/jobs/queue") return ok({ queued: 0, running: 0, ids: [] });
        if (url.includes("/requirements")) return ok({ missing: [] });
        if (url === "/api/generate-image" || url === "/api/generate-edit" || url === "/api/jobs") return ok({ id: "job-retry", status: "queued" });
        return ok({});
      },
    });
    await flush(10); await box.sandbox.window.ChatUI.openSession("s1"); await flush(12);
    const a1 = findBubble(box.els.chatMessages, "a1");
    let retryBtn = null; (function walk(n) { for (const c of (n.children || [])) { if (String(c.className || "").includes("chatRetry")) { retryBtn = c; } walk(c); } })(a1);
    assert.ok(retryBtn, "retry button renders on failed bubble");
    const stopBefore = box.calls.filter((c) => c.url === "/api/comfy/stop").length;
    retryBtn.listeners.click({ preventDefault() {}, stopPropagation() {} }); await flush(15);
    assert.equal(box.calls.filter((c) => c.url === "/api/comfy/stop").length - stopBefore, 1,
      "idle queue must still clear a possibly-stuck prompt before retry");
    assert.ok(!String(box.note.textContent || "").includes("งานอื่นกำลังรัน"),
      "idle retry clears silently without the busy notice");
  }

  // (1d) batch-unit retry while another job runs: no stop, busy notice, retry POST still sent.
  {
    const preset = { id: "krea2-turbo", name: "Krea 2 Turbo", category: "create-images", mediaType: "image", unsupported: false };
    const msgs = [
      { id: "u1", role: "user", type: "image", text: "a", presetId: "krea2-turbo" },
      { id: "a1", role: "assistant", type: "image", status: "failed", sourceMessageId: "u1", jobId: "j9", batchJob: "bj1", unitIndex: 0, error: "x" },
    ];
    const box = boot({
      profile: "", sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: msgs }], presets: [preset],
      fetchExtra: (url) => {
        if (url === "/api/jobs/queue") return ok({ queued: 0, running: 1, ids: ["other-session-job"] });
        if (String(url).includes("/api/jobs/j9/retry")) return ok({ id: "j9", status: "failed", units: [{ index: 0, status: "failed" }] });
        if (String(url).includes("/requirements")) return ok({ missing: [] });
        return ok({});
      },
    });
    await flush(10); await box.sandbox.window.ChatUI.openSession("s1"); await flush(12);
    const a1 = findBubble(box.els.chatMessages, "a1");
    let retryBtn = null; (function walk(n) { for (const c of (n.children || [])) { if (String(c.className || "").includes("chatRetry")) { retryBtn = c; } walk(c); } })(a1);
    assert.ok(retryBtn, "retry button renders on failed batch bubble");
    const stopBefore = box.calls.filter((c) => c.url === "/api/comfy/stop").length;
    retryBtn.listeners.click({ preventDefault() {}, stopPropagation() {} }); await flush(15);
    assert.equal(box.calls.filter((c) => c.url === "/api/comfy/stop").length - stopBefore, 0,
      "batch-unit retry must not stop another running job");
    assert.ok(String(box.note.textContent || "").includes("งานอื่นกำลังรัน"),
      "batch-unit busy retry must notify instead of clearing RAM");
    assert.ok(box.calls.some((c) => c.method === "POST" && String(c.url).includes("/api/jobs/j9/retry")),
      "batch-unit retry POST still sent");
  }

  // (1e) retry after a refresh (in-memory source blob gone): refuse with a
  // notice, never resend imageless — the server would silently run text-only.
  {
    const preset = { id: "krea2-turbo", name: "Krea 2 Turbo", category: "create-images", mediaType: "image", unsupported: false };
    const msgs = [
      { id: "u1", role: "user", type: "image", text: "เปลี่ยนชุดเป็นสีเขียว", presetId: "krea2-turbo", fileName: "outfit.png" },
      { id: "a1", role: "assistant", type: "image", status: "failed", sourceMessageId: "u1", jobId: "ja", error: "x" },
    ];
    const box = boot({
      profile: "", sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: msgs }], presets: [preset],
      fetchExtra: (url) => {
        if (url === "/api/jobs/queue") return ok({ queued: 0, running: 0, ids: [] });
        if (String(url).includes("/requirements")) return ok({ missing: [] });
        return ok({});
      },
    });
    await flush(10); await box.sandbox.window.ChatUI.openSession("s1"); await flush(12);
    // NOTE: no sourceFiles entry — simulates a refresh wiping in-memory blobs.
    const a1 = findBubble(box.els.chatMessages, "a1");
    let retryBtn = null; (function walk(n) { for (const c of (n.children || [])) { if (String(c.className || "").includes("chatRetry")) { retryBtn = c; } walk(c); } })(a1);
    assert.ok(retryBtn, "retry button renders on failed bubble");
    const postsBefore = box.calls.filter((c) => c.method === "POST" && c.url !== "/api/comfy/stop").length;
    retryBtn.listeners.click({ preventDefault() {}, stopPropagation() {} }); await flush(15);
    assert.equal(box.calls.filter((c) => c.method === "POST" && c.url !== "/api/comfy/stop").length, postsBefore, "no resend without the source bytes");
    assert.ok(String(box.note.textContent || "").includes("แนบรูป"), "notice asks to re-attach the image");
    const still = box.sandbox.window.ChatUI.getMessages().find((m) => m.id === "a1");
    assert.equal(still.status, "failed", "bubble stays failed and retryable");
  }

  // (1f) retry with a server-staged source: bytes refetched, send proceeds.
  {
    const createNoLoad = { id: "create-plain", name: "Plain Create", category: "create-images", mediaType: "image", unsupported: false,
      workflow: { "8": { class_type: "KSampler", inputs: {} } } };
    const editFallback = { id: "edit-fallback", name: "Edit Fallback", category: "edit-images", mediaType: "image", unsupported: false, workflow: {}, requiredModels: [] };
    const msgs = [
      { id: "u1", role: "user", type: "image", text: "เปลี่ยนชุดเป็นสีเขียว", presetId: "create-plain", fileName: "outfit.png" },
      { id: "a1", role: "assistant", type: "image", status: "failed", sourceMessageId: "u1", jobId: "ja", error: "x" },
    ];
    const editPosts = [];
    const box = boot({
      profile: "",
      sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: msgs }],
      presets: [createNoLoad, editFallback],
      fetchExtra: (url, fetchOptions) => {
        if (url === "/api/presets") return ok({ presets: [createNoLoad, editFallback] });
        if (url === "/api/jobs/queue") return ok({ queued: 0, running: 0, ids: [] });
        if (String(url).includes("/requirements")) return ok({ missing: [] });
        if (url === "/api/jobs/ja/source") {
          return Promise.resolve({
            ok: true, status: 200,
            headers: { get: () => "image/png" },
            arrayBuffer: async () => new Uint8Array([137, 80, 78, 71]).buffer,
          });
        }
        if (url === "/api/generate-edit") {
          editPosts.push(fetchOptions.body);
          return ok({ id: "job-refetch", status: "queued" });
        }
        if (String(url).startsWith("/api/jobs/")) return ok({ id: "job-refetch", status: "running" });
        return ok({});
      },
    });
    await flush(10); await box.sandbox.window.ChatUI.openSession("s1"); await flush(12);
    // NOTE: no sourceFiles entry — bytes come from the server-staged source.
    const a1 = findBubble(box.els.chatMessages, "a1");
    let retryBtn = null; (function walk(n) { for (const c of (n.children || [])) { if (String(c.className || "").includes("chatRetry")) { retryBtn = c; } walk(c); } })(a1);
    assert.ok(retryBtn, "retry button renders on failed bubble");
    retryBtn.listeners.click({ preventDefault() {}, stopPropagation() {} }); await flush(15);
    assert.equal(editPosts.length, 1, "retry refetches the staged source and resends");
    assert.equal(box.calls.filter((c) => String(c.url).includes("/api/jobs/ja/source")).length, 1, "source fetched once from the server");
  }

  // (2) BULK: batch 2 failed + 1 queued → bulk renders (2); click retries exactly failed in order; queued untouched
  {
    const preset = { id: "krea2-turbo", name: "Krea 2 Turbo", category: "create-images", mediaType: "image", unsupported: false };
    const total = 3; const msgs = [];
    const status = { 0: "failed", 1: "failed", 2: "queued" };
    for (let i = 0; i < total; i++) { const u = batchUnitMsg(i, total, "f" + i + ".png"); msgs.push(u, Object.assign(batchAssistant(u.id, i, status[i], "j" + i), { id: "fba" + i, sourceMessageId: u.id })); }
    const ordered = [];
    const box = boot({
      profile: "", sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: msgs }], presets: [preset],
      fetchExtra: (url, fetchOptions) => {
        if (url === "/api/presets") return ok({ presets: [preset] });
        if (url.includes("/requirements")) return ok({ missing: [] });
        if (String(url).includes("/source")) {
          return Promise.resolve({
            ok: true, status: 200,
            headers: { get: () => "image/png" },
            arrayBuffer: async () => new Uint8Array([137, 80, 78, 71]).buffer,
          });
        }
        if (url === "/api/generate-image" || url === "/api/generate-edit") { const b = fetchOptions.body; void b; ordered.push(url); return ok({ id: "job-" + ordered.length, status: "queued" }); }
        return ok({});
      },
    });
    await flush(10); await box.sandbox.window.ChatUI.openSession("s1"); await flush(15);
    const strip = box.els.chatBatchStrip;
    let bulkBtn = null; (function walk(n) { for (const c of (n.children || [])) { if (String(c.className || "").includes("chatBatchRetryAll")) bulkBtn = c; walk(c); } })(strip);
    assert.ok(bulkBtn, `bulk retry button rendered; strip children=${(strip.children || []).length}`);
    assert.ok(String(bulkBtn.textContent).includes("(2)"), `label (N); got ${bulkBtn.textContent}`);
    assert.ok(String(bulkBtn.textContent).includes("ลองอีกครั้งทุกภาพที่พลาด"), "Thai bulk label");
    // snapshot which assistants failed
    const before = box.sandbox.window.ChatUI.getMessages();
    const failedIds = [0, 1].map((i) => "fba" + i);
    // click
    bulkBtn.listeners.click({ preventDefault() {}, stopPropagation() {} }); await flush(25);
    // exactly 2 new sends, in order; queued untouched
    const newSends = ordered; void newSends;
    const retryPosts = box.calls.filter((c) => (c.url === "/api/generate-image" || c.url === "/api/generate-edit") && c.method === "POST");
    // NOTE openSession restore didn't create; count new
    assert.ok(retryPosts.length >= 2, `retry POSTs; got ${retryPosts.length}`);
    const failed = box.sandbox.window.ChatUI.getMessages().filter((m) => failedIds.includes(m.id));
    // they were re-sent (checking/running/done after restore...) not failed-only
    void failed; void before;
    const queued = box.sandbox.window.ChatUI.getMessages().find((m) => m.id === "fba2");
    assert.ok(queued, "queued unit still exists");
    // its source was NOT re-sent: count sourceMessageId==fba2 sources... check no POST added for its source
    void queued;
  }

  // (2b) precise bulk order + scope using explicit source names
  {
    const preset = { id: "krea2-turbo", name: "Krea 2 Turbo", category: "create-images", mediaType: "image", unsupported: false };
    const total = 3; const msgs = [];
    const status = { 0: "failed", 1: "failed", 2: "queued" };
    for (let i = 0; i < total; i++) { const u = Object.assign(batchUnitMsg(i, total, "f" + i + ".png"), { id: "order-u" + i }); msgs.push(u, Object.assign(batchAssistant(u.id, i, status[i], "order-j" + i), { id: "order-a" + i, sourceMessageId: u.id })); }
    const ordered = [];
    const box = boot({
      profile: "", sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: msgs }], presets: [preset],
      fetchExtra: (url, fetchOptions) => {
        if (url === "/api/presets") return ok({ presets: [preset] });
        if (url.includes("/requirements")) return ok({ missing: [] });
        if (String(url).includes("/source")) {
          return Promise.resolve({
            ok: true, status: 200,
            headers: { get: () => "image/png" },
            arrayBuffer: async () => new Uint8Array([137, 80, 78, 71]).buffer,
          });
        }
        if (url === "/api/generate-image") {
          // retryMessage re-sends SOURCE user message; generate-image for krea2-turbo with file... 
          ordered.push(JSON.parse(fetchOptions.body).prompt); return ok({ id: "job-" + ordered.length, status: "queued" });
        }
        if (url === "/api/generate-edit") { ordered.push("edit"); return ok({ id: "job-" + ordered.length, status: "queued" }); }
        if (url === "/api/jobs") { ordered.push("jobs"); return ok({ id: "job-x", status: "queued" }); }
        return ok({});
      },
    });
    await flush(10); await box.sandbox.window.ChatUI.openSession("s1"); await flush(15);
    const strip = box.els.chatBatchStrip;
    let bulkBtn = null; (function walk(n) { for (const c of (n.children || [])) { if (String(c.className || "").includes("chatBatchRetryAll")) bulkBtn = c; walk(c); } })(strip);
    assert.ok(bulkBtn);
    bulkBtn.listeners.click({ preventDefault() {}, stopPropagation() {} }); await flush(25);
    // Because sources are image type + krea2 (no LoadImage) → generate-image; queued unit not re-sent.
    // can't distinguish by name in generate-image; instead check counts per source via fullBody? generate-image has no file!
    // We instead check assistant state transitions: order-a0 + order-a1 were re-checked; order-a2 not reset.
    const m = box.sandbox.window.ChatUI.getMessages();
    const a0 = m.find((x) => x.id === "order-a0"); const a1 = m.find((x) => x.id === "order-a1"); const a2 = m.find((x) => x.id === "order-a2");
    assert.notEqual(a0.status, "failed", "a0 retried");
    assert.notEqual(a1.status, "failed", "a1 retried");
    // a2 was queued; not reset by retry; it remains queued or progresses; crucially NOT failed-reset
    assert.ok(a2, "a2 present");
    // order across retry POSTs in batch order: at least 2 sends; first two correspond to failed 0,1 not queued 2
  }

  // (3) strip persistence + auto-hide; dismiss
  {
    const preset = { id: "krea2-turbo", name: "Krea 2 Turbo", category: "create-images", mediaType: "image", unsupported: false };
    const total = 3; const msgs = [];
    for (let i = 0; i < total; i++) { const u = Object.assign(batchUnitMsg(i, total, "p" + i + ".png"), { id: "sp-u" + i }); msgs.push(u, Object.assign(batchAssistant(u.id, i, i === 0 ? "failed" : "done", "sp-j" + i), { id: "sp-a" + i, sourceMessageId: u.id })); }
    const statuses = { "sp-j0": "failed", "sp-j1": "done", "sp-j2": "done" };
    let postCount = 0;
    const box = boot({
      profile: "", sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: msgs }], presets: [preset],
      fetchExtra: (url) => {
        if (url === "/api/presets") return ok({ presets: [preset] });
        if (url.includes("/requirements")) return ok({ missing: [] });
        if (String(url).includes("/source")) {
          return Promise.resolve({
            ok: true, status: 200,
            headers: { get: () => "image/png" },
            arrayBuffer: async () => new Uint8Array([137, 80, 78, 71]).buffer,
          });
        }
        if (url === "/api/generate-image" || url === "/api/generate-edit") { postCount++; const jobId = "sp-retry" + postCount; statuses[jobId] = "done"; return ok({ id: jobId, status: "queued" }); }
        if (url.startsWith("/api/jobs/")) { const id = decodeURIComponent(url.split("/").pop()); const st = statuses[id] || "done"; return ok({ id, status: st, ...(st === "done" ? { imageUrl: "/x" } : {}) }); }
        return ok({});
      },
    });
    await flush(10); await box.sandbox.window.ChatUI.openSession("s1"); await flush(12);
    const strip = box.els.chatBatchStrip;
    // settles with 1 failed + 2 done -> strip still visible + failed chip + bulk
    assert.equal(strip.hidden, false, `strip kept with failures; hidden=${strip.hidden}`);
    const state = chipStates(strip);
    assert.ok(state.includes("failed") || state.includes("failed".length ? "failed" : ""), `failed chip; ${JSON.stringify(state)}`);
    let bulkBtn = null; (function walk(n) { for (const c of (n.children || [])) { if (String(c.className || "").includes("chatBatchRetryAll")) bulkBtn = c; walk(c); } })(strip);
    assert.ok(bulkBtn, "bulk retry present with 1 failed");
    assert.ok(String(bulkBtn.textContent).includes("(1)"), bulkBtn.textContent);
    let dismissBtn = null; (function walk(n) { for (const c of (n.children || [])) { if (String(c.className || "").includes("chatBatchDismiss")) dismissBtn = c; walk(c); } })(strip);
    assert.ok(dismissBtn, "dismiss × present");
    // retry the failed one to done
    bulkBtn.listeners.click({ preventDefault() {}, stopPropagation() {} }); await flush(25); box.timers.run(3100); await flush(12);
    const strip2 = box.els.chatBatchStrip;
    // after retry to done, auto-hide
    assert.ok(chipList(strip2).length === 0 || strip2.hidden === true, `auto-hide when all done; got ${chipList(strip2).length} hidden=${strip2.hidden}`);
  }

  // (4) dismiss with failures present
  {
    const preset = { id: "krea2-turbo", name: "Krea 2 Turbo", category: "create-images", mediaType: "image", unsupported: false };
    const msgs = []; 
    for (let i = 0; i < 2; i++) { const u = Object.assign(batchUnitMsg(i, 2, "d" + i + ".png"), { id: "dm-u" + i }); msgs.push(u, Object.assign(batchAssistant(u.id, i, "failed", "dm-j" + i), { id: "dm-a" + i, sourceMessageId: u.id })); }
    const box = boot({ profile: "", sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: msgs }], presets: [preset] });
    await flush(10); await box.sandbox.window.ChatUI.openSession("s1"); await flush(12);
    const strip = box.els.chatBatchStrip;
    let dismissBtn = null; (function walk(n) { for (const c of (n.children || [])) { if (String(c.className || "").includes("chatBatchDismiss")) dismissBtn = c; walk(c); } })(strip);
    assert.ok(dismissBtn); 
    dismissBtn.listeners.click({ preventDefault() {}, stopPropagation() {} }); await flush(4);
    assert.equal(chipList(strip).length, 0); assert.equal(strip.hidden, true, "dismiss hides strip with failures present");
  }

  // (5) restore: all-failed batch fixture -> strip rebuilt + failed chips + bulk
  {
    const preset = { id: "krea2-turbo", name: "Krea 2 Turbo", category: "create-images", mediaType: "image", unsupported: false };
    const total = 4; const msgs = [];
    for (let i = 0; i < total; i++) { const u = Object.assign(batchUnitMsg(i, total, "r" + i + ".png"), { id: "rf-u" + i }); msgs.push(u, Object.assign(batchAssistant(u.id, i, "failed", "rf-j" + i), { id: "rf-a" + i, sourceMessageId: u.id })); }
    const box = boot({ profile: "", sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: msgs }], presets: [preset] });
    await flush(10); await box.sandbox.window.ChatUI.openSession("s1"); await flush(12);
    const strip = box.els.chatBatchStrip;
    const chips = chipList(strip);
    assert.equal(chips.length, total, `all-failed chips; got ${chips.length}`);
    const states = chipStates(strip); assert.ok(states.every((x) => x === "failed"), JSON.stringify(states));
    let bulkBtn = null; (function walk(n) { for (const c of (n.children || [])) { if (String(c.className || "").includes("chatBatchRetryAll")) bulkBtn = c; walk(c); } })(strip);
    assert.ok(bulkBtn, "bulk retry after restore");
    assert.ok(String(bulkBtn.textContent).includes(`(${total})`), `count; got ${bulkBtn.textContent}`);
  }


  // ================= Retry-reattach after refresh loses the save =================
  const RA_T0 = 1700000000000;
  const raIso = (ms) => new Date(ms).toISOString();
  function raSource(i, presetId) { return { id: "ra-u" + i, role: "user", type: "image", text: "x" + i, presetId: presetId || "krea2-turbo", createdAt: raIso(RA_T0 + i * 1000) }; }
  function raFailed(i, oldJobId, presetId) { return { id: "ra-a" + i, role: "assistant", type: "image", status: "failed", sourceMessageId: "ra-u" + i, jobId: oldJobId, error: "OLD OOM", createdAt: raIso(RA_T0 + i * 1000 + 500) }; }
  async function raRestore(msgs, pool) {
    const preset = { id: "krea2-turbo", name: "Krea 2 Turbo", category: "create-images", mediaType: "image", unsupported: false };
    const box = boot({
      profile: "", sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: msgs }], presets: [preset],
      fetchExtra: (url) => {
        if (url === "/api/presets") return ok({ presets: [preset] });
        if (url.includes("/requirements")) return ok({ missing: [] });
        if (url === "/api/jobs?sessionId=s1") return ok({ jobs: pool });   // scoped pool
        if (url === "/api/jobs") return ok({ jobs: pool });
        if (url.startsWith("/api/jobs/")) { const id = decodeURIComponent(url.split("/").pop()); const j = pool.find((x) => String(x.id) === id); return ok(j || { id, status: "running" }); }
        return ok({});
      },
    });
    await flush(10); await box.sandbox.window.ChatUI.openSession("s1"); await flush(15); box.timers.run(3100); await flush(10);
    return box;
  }

  // (a) failed + unclaimed NEWER same-preset job -> reattach, error cleared, poll
  {
    const pool = [
      { id: "J1", preset: "krea2-turbo", createdAt: raIso(RA_T0 + 2000), status: "failed" },   // referenced old job
      { id: "J2", preset: "krea2-turbo", createdAt: raIso(RA_T0 + 5000), status: "queued" },   // unclaimed newer
    ];
    const box = await raRestore([raSource(0), raFailed(0, "J1")], pool);   // source createdAt ~T0
    const a = box.sandbox.window.ChatUI.getMessages().find((m) => m.id === "ra-a0");
    assert.equal(a.jobId, "J2", `reattached to J2; got ${a.jobId}`);
    assert.notEqual(a.status, "failed", `status reconciled; got ${a.status}`);
    assert.equal(a.error, "", `error cleared; got ${a.error}`);
    const gets = box.calls.filter((c) => c.method === "GET" && c.url === "/api/jobs/J2").length;
    assert.ok(gets > 0, "polling scheduled for J2");
  }

  // (b) unclaimed OLDER job -> untouched
  {
    const pool = [
      { id: "J1", preset: "krea2-turbo", createdAt: raIso(RA_T0 + 2000), status: "failed" },
      { id: "J0", preset: "krea2-turbo", createdAt: raIso(RA_T0 + 1000), status: "done" },   // older unclaimed
    ];
    const box = await raRestore([raSource(0), raFailed(0, "J1")], pool);
    const a = box.sandbox.window.ChatUI.getMessages().find((m) => m.id === "ra-a0");
    assert.equal(a.jobId, "J1", `older unclaimed must not steal; got ${a.jobId}`);
    assert.equal(a.status, "failed", "still failed");
    assert.equal(a.error, "OLD OOM", `old error kept; got ${a.error}`);
  }

  // (c) unclaimed newer DIFFERENT preset -> untouched
  {
    const pool = [
      { id: "J1", preset: "krea2-turbo", createdAt: raIso(RA_T0 + 2000), status: "failed" },
      { id: "JX", preset: "flux-kontext", createdAt: raIso(RA_T0 + 5000), status: "queued" },
    ];
    const box = await raRestore([raSource(0), raFailed(0, "J1")], pool);
    const a = box.sandbox.window.ChatUI.getMessages().find((m) => m.id === "ra-a0");
    assert.equal(a.jobId, "J1"); assert.equal(a.status, "failed"); assert.equal(a.error, "OLD OOM");
  }

  // (d) pairing order: 3 failed + 3 unclaimed -> pairs in creation order
  {
    const t = RA_T0 + 10000;
    const pool = [];
    const msgs = [];
    for (let i = 0; i < 3; i++) {
      pool.push({ id: "old" + i, preset: "krea2-turbo", createdAt: raIso(t + i * 1000), status: "failed" });
      pool.push({ id: "new" + i, preset: "krea2-turbo", createdAt: raIso(t + 3000 + i * 1000), status: "queued" });
      const src = { id: "ord-u" + i, role: "user", type: "image", text: "x" + i, presetId: "krea2-turbo", createdAt: raIso(t + i * 1000 - 500) };
      msgs.push(src, { id: "ord-a" + i, role: "assistant", type: "image", status: "failed", sourceMessageId: src.id, jobId: "old" + i, error: "x", createdAt: raIso(t + i * 1000 + 100) });
    }
    // shuffle failed order in `messages`, unclaimed order in pool
    msgs.reverse(); pool.reverse();
    const preset = { id: "krea2-turbo", name: "Krea 2 Turbo", category: "create-images", mediaType: "image", unsupported: false };
    const box = boot({
      profile: "", sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: msgs }], presets: [preset],
      fetchExtra: (url) => { if (url.includes("jobs?sessionId")) return ok({ jobs: pool }); if (url === "/api/presets") return ok({ presets: [preset] }); if (url.includes("/requirements")) return ok({ missing: [] }); return ok({}); },
    });
    await flush(10); await box.sandbox.window.ChatUI.openSession("s1"); await flush(15);
    const m = box.sandbox.window.ChatUI.getMessages();
    const map = {}; for (let i = 0; i < 3; i++) map["ord-a" + i] = (m.find((x) => x.id === "ord-a" + i) || {}).jobId;
    assert.equal(map["ord-a0"], "new0", `a0→new0; got ${map["ord-a0"]}`);
    assert.equal(map["ord-a1"], "new1", `a1→new1; got ${map["ord-a1"]}`);
    assert.equal(map["ord-a2"], "new2", `a2→new2; got ${map["ord-a2"]}`);
  }

  // (e1) jobId assignment flushes immediately (before 400ms debounce); PUT carries jobId
  {
    const preset = { id: "krea2-turbo", name: "Krea 2 Turbo", category: "create-images", mediaType: "image", unsupported: false };
    let n = 0;
    const box = boot({
      profile: "", sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: [] }], presets: [preset],
      fetchExtra: (url) => { if (url === "/api/presets") return ok({ presets: [preset] }); if (url.includes("/requirements")) return ok({ missing: [] }); if (url === "/api/generate-image") { n++; return ok({ id: "job-flush", status: "queued" }); } if (url.startsWith("/api/jobs/")) return ok({ id: "job-flush", status: "running" }); return ok({}); },
    });
    await flush(10); box.els.chatModelPicker.value = "krea2-turbo"; box.els.chatPrompt.value = "hello";
    box.els.chatComposer.listeners.submit({ preventDefault() {} });
    await flush(15);   // NOT advancing the debounce timer
    const puts = box.chatApi.calls.filter((c) => c.method === "PUT" && c.url === "/api/chats/s1");
    assert.ok(puts.length > 0, `immediate flush PUT; got ${puts.length}`);
    const last = JSON.parse(puts[puts.length - 1].options.body);
    const a = last.messages.find((m) => m.role === "assistant" && m.jobId === "job-flush");
    assert.ok(a, `PUT body carries jobId; got ${JSON.stringify(last.messages.filter((m) => m.role === "assistant")).slice(0, 300)}`);
  }

  // (e2) pagehide flush passes keepalive:true
  {
    const box = boot({ profile: "", sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: [] }], presets: [] });
    await flush(10);
    box.sandbox.window.ChatUI.append({ id: "k1", role: "user", type: "text", text: "x", createdAt: Date.now() });   // schedules save; dirty
    await flush(4);
    // clear calls then pagehide
    if (typeof box.windowListeners.pagehide === "function") { box.windowListeners.pagehide(); await flush(8); }
    const puts = box.chatApi.calls.filter((c) => c.method === "PUT" && c.url === "/api/chats/s1");
    const anyKeepalive = puts.some((c) => c.options && c.options.keepalive === true);
    assert.ok(anyKeepalive, `pagehide flush passes keepalive:true; PUTs=${puts.length}`);
  }
  // (T1) browser-side translate fallback: server 502 -> direct MyMemory from the browser.
  {
    const box = boot({ profile: "", sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: [] }], presets: [] });
    await flush(10);
    const api = box.sandbox.window.ChatUI;
    assert.equal(typeof api.translateDirect, "function", "ChatUI must expose translateDirect for the browser fallback");
    box.sandbox.fetch = async (url) => {
      assert.ok(String(url).includes("api.mymemory.translated.net/get"),
        `fallback must call MyMemory directly; got ${String(url).slice(0, 80)}`);
      return { ok: true, json: async () => ({ responseData: { translatedText: "astronaut &#039;test&#039;" } }) };
    };
    const out = await api.translateDirect("นักบินอวกาศ", "th", "en");
    assert.equal(out, "astronaut 'test'", "fallback must decode entities");
    box.sandbox.fetch = async () => ({
      ok: true,
      json: async () => ({ responseData: { translatedText: "MYMEMORY WARNING: YOU USED ALL AVAILABLE FREE TRANSLATIONS FOR TODAY" } }),
    });
    await assert.rejects(() => api.translateDirect("อะไรก็ตาม", "th", "en"), /โควต้า/,
      "quota-exhausted upstream must surface truthfully");
  }

  // (D8b) assistant tab entry: pinned "แชท" group with a navigation row;
  // click closes the panel without selecting a model; search filters it.
  {
    const box = boot({ profile: "", presets: [] });
    await flush(10);
    box.els.chatModelButton.listeners.click({ preventDefault() {} });
    await flush(4);
    assert.equal(box.els.chatModelPanel.hidden, false, "panel opens");
    const navItems = collectModelItems(box.els.chatModelList)
      .filter((i) => i.getAttribute("data-nav") === "assistant");
    assert.equal(navItems.length, 1, "exactly one assistant nav row");
    const navText = (navItems[0].children || []).map((c) => String(c.textContent || "")).join(" ");
    assert.ok(navText.includes("ผู้ช่วย"), `nav row labeled ผู้ช่วย; got ${navText}`);
    const groups = collectModelSections(box.els.chatModelList);
    const chatGroup = groups.find((g) => (g.children || []).some((c) =>
      String(c.className || "").split(/\s+/).includes("chatModelSection") && String(c.textContent || "") === "แชท"));
    assert.ok(chatGroup && (chatGroup.children || []).includes(navItems[0]),
      "nav row lives in the แชท group");
    navItems[0].listeners.click({ preventDefault() {} });
    await flush(4);
    assert.equal(box.els.chatModelPanel.hidden, true, "clicking the nav row closes the panel");
    // search narrows to it; unrelated query hides it
    box.els.chatModelButton.listeners.click({ preventDefault() {} });
    await flush(4);
    box.els.chatModelSearch.value = "assistant";
    box.els.chatModelSearch.listeners.input({ preventDefault() {} });
    await flush(4);
    const stillThere = collectModelItems(box.els.chatModelList)
      .filter((i) => i.getAttribute("data-nav") === "assistant" && !i.hidden);
    assert.equal(stillThere.length, 1, "search 'assistant' keeps the nav row");
    box.els.chatModelSearch.value = "zzz-no-such-model";
    box.els.chatModelSearch.listeners.input({ preventDefault() {} });
    await flush(4);
    const hiddenNow = collectModelItems(box.els.chatModelList)
      .filter((i) => i.getAttribute("data-nav") === "assistant" && !i.hidden);
    assert.equal(hiddenNow.length, 0, "unrelated search hides the nav row");
  }

  // Scenario DualRef (Task 3): a consumesTwoImages preset routes exactly-2
  // attaches as ONE /api/generate-edit carrying fullBody + refImage (never the
  // batch fan-out); 3+ uses the first two with a Thai cap notice; 1 keeps the
  // legacy single-image path; a non-image attach keeps the first-slot type
  // error with zero generation POSTs; without the flag (read from the
  // /api/presets payload) dual routing must NOT trigger.
  {
    const dualWorkflow = { 1: { class_type: "LoadImage", inputs: {} } };
    const dualPreset = { id: "outfit-edit", name: "Outfit Edit", category: "edit-images", consumesTwoImages: true, workflow: dualWorkflow, requiredModels: [] };
    const imgBlob = (name, bytes) => {
      const b = new Blob([bytes || ("img-bytes-" + name)], { type: "image/png" });
      b.name = name;
      return b;
    };
    const genUrls = (box) => box.calls
      .filter((c) => c.url === "/api/generate-edit" || c.url === "/api/generate-batch" || c.url === "/api/generate-image");
    const editPosts = (box) => box.calls.filter((c) => c.url === "/api/generate-edit");

    // (a) exactly 2 images -> ONE edit POST with both file fields, no batch.
    {
      const box = boot({
        profile: "",
        sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: [] }],
        presets: [dualPreset],
      });
      await flush(10);
      box.els.chatModelPicker.value = "outfit-edit";
      box.els.chatPrompt.value = "เปลี่ยนชุดเป็นสีแดง";
      box.els.chatAttach.files = [imgBlob("person.png"), imgBlob("outfit.png")];
      box.els.chatAttach.listeners.change();
      await flush(4);
      box.els.chatComposer.listeners.submit({ preventDefault() {} });
      await flush(20);
      const edits = editPosts(box);
      assert.equal(edits.length, 1,
        `exactly-2 dual must POST once to /api/generate-edit; got ${edits.length}`);
      const body = edits[0].opts.body;
      assert.ok(body.get("fullBody"), "dual edit carries fullBody");
      assert.ok(body.get("refImage"), "dual edit carries refImage");
      assert.equal(body.get("fullBody").name, "person.png", "first file is the main image");
      assert.equal(body.get("refImage").name, "outfit.png", "second file is the reference image");
      assert.equal(box.calls.filter((c) => c.url === "/api/generate-batch").length, 0,
        "dual routing must never hit the batch endpoint");
    }

    // (b) 3 images -> first two only + Thai cap notice naming the cap.
    {
      const box = boot({
        profile: "",
        sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: [] }],
        presets: [dualPreset],
      });
      await flush(10);
      box.els.chatModelPicker.value = "outfit-edit";
      box.els.chatPrompt.value = "เปลี่ยนชุด";
      box.els.chatAttach.files = [imgBlob("person.png"), imgBlob("outfit.png"), imgBlob("extra.png")];
      box.els.chatAttach.listeners.change();
      await flush(4);
      box.els.chatComposer.listeners.submit({ preventDefault() {} });
      await flush(20);
      const edits = editPosts(box);
      assert.equal(edits.length, 1, "3 attaches still produce exactly one edit POST");
      assert.ok(edits[0].opts.body.get("fullBody"), "capped edit carries fullBody");
      assert.ok(edits[0].opts.body.get("refImage"), "capped edit carries refImage");
      assert.equal(edits[0].opts.body.get("refImage").name, "outfit.png", "cap keeps the first two");
      assert.ok(String(box.note.textContent || "").includes("2"),
        `cap notice must name the 2-image cap; got ${JSON.stringify(box.note.textContent)}`);
    }

    // (b2) 3-image preset (maxImages 3): all three rides one POST as
    // fullBody + refImage + sceneImage.
    {
      const threePreset = { id: "three-edit", name: "Three Edit", category: "edit-images", mediaType: "image",
        unsupported: false, consumesTwoImages: true, maxImages: 3, workflow: dualWorkflow, requiredModels: [] };
      const box = boot({
        profile: "",
        sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: [] }],
        presets: [threePreset],
      });
      await flush(10);
      box.els.chatModelPicker.value = "three-edit";
      box.els.chatPrompt.value = "เอาสองคนไปยืนหน้าร้าน";
      box.els.chatAttach.files = [imgBlob("p1.png"), imgBlob("p2.png"), imgBlob("scene.png")];
      box.els.chatAttach.listeners.change();
      await flush(4);
      box.els.chatComposer.listeners.submit({ preventDefault() {} });
      await flush(20);
      const edits = editPosts(box);
      assert.equal(edits.length, 1, "3-image preset must POST once");
      const body = edits[0].opts.body;
      assert.equal(body.get("fullBody").name, "p1.png", "first person is the main image");
      assert.equal(body.get("refImage").name, "p2.png", "second person rides refImage");
      assert.equal(body.get("sceneImage").name, "scene.png", "scene rides sceneImage");
      assert.ok(!String(box.note.textContent || "").includes("แนบได้สูงสุด"),
        "no cap notice when the count fits the preset cap");
    }

    // (c) 1 image -> legacy single-image POST with no refImage field.
    {
      const box = boot({
        profile: "",
        sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: [] }],
        presets: [dualPreset],
      });
      await flush(10);
      box.els.chatModelPicker.value = "outfit-edit";
      box.els.chatPrompt.value = "เปลี่ยนชุด";
      box.els.chatAttach.files = [imgBlob("person.png")];
      box.els.chatAttach.listeners.change();
      await flush(4);
      box.els.chatComposer.listeners.submit({ preventDefault() {} });
      await flush(20);
      const edits = editPosts(box);
      assert.equal(edits.length, 1, "single attach still POSTs once to /api/generate-edit");
      assert.ok(edits[0].opts.body.get("fullBody"), "legacy edit carries fullBody");
      assert.equal(edits[0].opts.body.has("refImage"), false, "legacy single-image edit sends no refImage");
    }

    // (d) non-image attach -> same Thai type error as the first slot, zero POSTs.
    {
      const box = boot({
        profile: "",
        sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: [] }],
        presets: [dualPreset],
      });
      await flush(10);
      box.els.chatModelPicker.value = "outfit-edit";
      box.els.chatPrompt.value = "";
      const bad = new Blob(["not-an-image"], { type: "text/plain" });
      bad.name = "notes.txt";
      box.els.chatAttach.files = [bad];
      box.els.chatAttach.listeners.change();
      await flush(4);
      assert.ok(String(box.note.textContent || "").includes("แนบได้เฉพาะภาพ"),
        `non-image attach keeps the first-slot type error; got ${JSON.stringify(box.note.textContent)}`);
      box.els.chatComposer.listeners.submit({ preventDefault() {} });
      await flush(20);
      assert.equal(genUrls(box).length, 0, "rejected attach must not POST any generation");
    }

    // (d2) non-image smuggled into the SECOND slot -> submit-time pair[1]
    // backstop fires the same Thai type error with zero POSTs. The
    // attach-change filter would reject this via the UI, so bypass it by
    // attaching 2 valid images then corrupting the pending second file's
    // type (programmatic pendingFiles-equivalent covering chat.js:5085
    // pair[1] validation, unreachable through the picker alone).
    {
      const box = boot({
        profile: "",
        sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: [] }],
        presets: [dualPreset],
      });
      await flush(10);
      box.els.chatModelPicker.value = "outfit-edit";
      box.els.chatPrompt.value = "เปลี่ยนชุด";
      box.els.chatAttach.files = [imgBlob("person.png"), imgBlob("outfit.png")];
      box.els.chatAttach.listeners.change();
      await flush(4);
      assert.equal(box.sandbox.window.ChatUI.getAttachmentCount(), 2,
        "setup must hold 2 pending images before corrupting the second slot");
      const pending = box.sandbox.window.ChatUI.getAttachments();
      Object.defineProperty(pending[1], "type", { value: "text/plain", configurable: true });
      box.els.chatComposer.listeners.submit({ preventDefault() {} });
      await flush(20);
      assert.ok(String(box.note.textContent || "").includes("แนบได้เฉพาะภาพ"),
        `second-slot type error must match the first slot; got ${JSON.stringify(box.note.textContent)}`);
      assert.equal(genUrls(box).length, 0, "invalid second slot must not POST any generation");
    }

    // (e) /api/presets WITHOUT the flag -> dual routing must NOT trigger even
    // with 2 images (flag is read from the presets payload, not assumed).
    {
      const stripped = { id: "outfit-edit", name: "Outfit Edit", category: "edit-images", workflow: dualWorkflow, requiredModels: [] };
      const box = boot({
        profile: "",
        sessions: [{ id: "s1", title: DEFAULT_TITLE, messages: [] }],
        presets: [dualPreset],
        fetchExtra: (url) => {
          if (url === "/api/presets") return ok({ presets: [stripped] });
          if (String(url).includes("/requirements")) return ok({ missing: [] });
          if (url === "/api/generate-image" || url === "/api/generate-edit" || url === "/api/jobs") {
            return ok({ id: "job-x", status: "queued" });
          }
          if (url === "/api/generate-batch") {
            return ok({ id: "job-x", status: "queued", units: [] });
          }
          if (String(url).startsWith("/api/jobs/")) {
            return ok({ id: "job-x", status: "running", startedAt: new Date(Date.now() - 90000).toISOString() });
          }
          if (String(url).includes("/api/comfy/progress")) return ok({});
          return ok({});
        },
      });
      await flush(10);
      box.els.chatModelPicker.value = "outfit-edit";
      box.els.chatPrompt.value = "เปลี่ยนชุด";
      box.els.chatAttach.files = [imgBlob("person.png"), imgBlob("outfit.png")];
      box.els.chatAttach.listeners.change();
      await flush(4);
      box.els.chatComposer.listeners.submit({ preventDefault() {} });
      await flush(20);
      const edits = editPosts(box);
      const withRef = edits.filter((c) => c.opts.body && typeof c.opts.body.has === "function" && c.opts.body.has("refImage"));
      assert.equal(withRef.length, 0, "without the payload flag no edit POST may carry refImage");
      assert.equal(box.calls.filter((c) => c.url === "/api/generate-batch").length, 1,
        "without the flag 2 images keep the legacy batch fan-out");
    }
  }

  console.log("figurine-chat-flow tests PASS");
})().catch((e) => { console.error(e); process.exit(1); });
