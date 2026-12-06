const assert = require("node:assert/strict");
const fs = require("node:fs");
const js = fs.readFileSync("public/chat.js", "utf8");
new Function(js);
for (const needle of [
  "/api/presets/", "/api/models/download", "/api/models/", "/api/generate-edit",
  "/api/generate-image", "/api/jobs/", "ChatContext.reconcileJobs", "figurineChat",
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
assert.ok(/async function refreshJobProgress[\s\S]*รอมาแล้ว/.test(js),
  "chat progress must show elapsed time even when ComfyUI has no step counter");
const init = js.slice(js.indexOf("function init()"), js.indexOf("const api ="));
assert.ok(/loadSessions\(\)/.test(init), "init must load server-backed chat sessions");
assert.ok(/chatProfileName/.test(init), "init must wire the profile picker");
assert.ok(/batching\s*=\s*true/.test(restore) && /render\(messages\)/.test(restore),
  "restore must batch state updates into one final render to avoid flicker");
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
      list.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
      return ok(list.map(summary));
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

function boot(options) {
  const opts = options || {};
  const els = makeEls();
  const store = new Map();
  if (opts.profile !== undefined && opts.profile !== null) store.set("figurineProfile", opts.profile);
  if (opts.legacy) store.set("figurineChat", JSON.stringify(opts.legacy));
  const timers = createTimers();
  const chatApi = createChatApi(opts.sessions || [], opts.profile || "");
  const calls = [];
  const presets = opts.presets || [];
  function defaultFetch(url, fetchOptions) {
    if (url === "/api/presets") return ok({ presets });
    if (url.includes("/requirements")) return ok({ missing: [] });
    if (url === "/api/generate-image" || url === "/api/generate-edit" || url === "/api/jobs") {
      return ok({ id: "job-x", status: "queued" });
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
    },
    document: {
      getElementById: (id) => els[id] || null,
      createElement: (tag) => fakeEl(tag),
      querySelector: () => null,
      querySelectorAll: () => [],
      body: fakeEl("body"),
      documentElement: { style: {} },
    },
    localStorage: {
      getItem: (key) => (store.has(key) ? store.get(key) : null),
      setItem: (key, value) => { store.set(key, String(value)); },
      removeItem: (key) => { store.delete(key); },
    },
    fetch: (url, fetchOptions) => {
      const u = String(url);
      calls.push({ url: u, opts: fetchOptions, method: String((fetchOptions && fetchOptions.method) || "GET").toUpperCase() });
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
  };
  vm.runInNewContext(js, sandbox);
  return { els, store, timers, chatApi, calls, sandbox };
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
    assert.ok(!box.chatApi.calls.some((c) => c.method === "PUT"),
      "the save must wait for the debounce window");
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
      "the most recent session must open first");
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
    box.els.chatClear.listeners.click({ preventDefault() {} });
    await flush(12);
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

  assert.ok(js.includes("data-message-id") && js.includes("function patchMessage"),
    "polling must patch the changed bubble in place instead of re-rendering the whole chat");
  assert.ok(/host\.children[\s\S]*length/.test(js) && !/Array\.isArray\(host\.children\)/.test(js),
    "patch must accept the browser's HTMLCollection, not only a real Array");
  assert.ok(/hasActive[\s\S]*api\/comfy\/stop/.test(js),
    "retry must not interrupt another job that is still running");
  assert.ok(/assistant\.status !== "failed"/.test(js),
    "retry must ignore a second click once the message is no longer failed");
  console.log("figurine-chat-flow tests PASS");
})().catch((e) => { console.error(e); process.exit(1); });
