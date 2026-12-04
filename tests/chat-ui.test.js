// tests/chat-ui.test.js — chat renderer, grouped picker, composer and local history
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const html = fs.readFileSync("public/chat.html", "utf8");
const css = fs.readFileSync("public/chat.css", "utf8");
const js = fs.readFileSync("public/chat.js", "utf8");

// Brief test, verbatim core: the client must parse and use the agreed hooks.
new Function(js); // must parse
assert.ok(html.includes("chatModelPicker") && html.includes("chatMessages"));
assert.ok(js.includes('localStorage.setItem("figurineChat"'));
assert.ok(js.includes("/api/presets") && js.includes("ChatContext.groupPresets"));
assert.ok(/max-width:\s*767px/.test(css));

// Additional pins from the brief / controller ruling.
for (const id of [
  "chatApp", "chatMessages", "chatModelPicker", "chatResolution",
  "chatComposer", "chatAttach", "chatPrompt", "chatSend",
]) {
  assert.ok(html.includes(`id="${id}"`), `chat shell must expose #${id}`);
}
assert.ok(html.includes('accept="image/*"'), "attach must be images only");
for (const px of [512, 768, 1024, 1536]) {
  assert.ok(html.includes(`<option value="${px}"`), `resolution ${px} must be pinned`);
}
assert.ok(html.includes("15MB"), "15MB upload limit must be shown");

assert.ok(css.includes("100dvh"), "single viewport column must use 100dvh");
assert.ok(css.includes("env(safe-area-inset-bottom)"), "composer must respect the home bar");
assert.ok(css.includes("overflow-y: auto"), "message list must scroll");
assert.ok(/\.chatBubble--user[\s\S]*?margin-left:\s*auto/.test(css), "user bubbles go right");
assert.ok(/\.chatBubble--assistant[\s\S]*?margin-right:\s*auto/.test(css), "results go left");
assert.ok(/min-height:\s*44px/.test(css), "tap targets must be at least 44px");

assert.ok(js.includes("<optgroup") || js.includes('"optgroup"'), "picker must be grouped");
assert.ok(js.includes("keydown") && js.includes("Enter") && js.includes("shiftKey"),
  "Enter sends, Shift+Enter inserts a newline");
assert.ok(js.includes("textContent"), "Thai text must be rendered without HTML parsing");
assert.ok(js.includes('localStorage.getItem("figurineChat"'), "load must read the saved history");
assert.ok(js.includes("unsupportedReason"), "unsupported presets must show their reason");
assert.ok(js.includes(".disabled = true"), "unsupported preset rows must be disabled");
assert.ok(!/if\s*\(\s*!groups\.length\s*\)\s*return\s*;/.test(js),
  "unsupported rows must render even when groupPresets returns zero groups");

function fakeEl(tag) {
  const el = {
    tagName: String(tag || "").toUpperCase(),
    children: [],
    attrs: {},
    classList: {
      set: new Set(),
      add(c) { this.set.add(c); },
      remove(c) { this.set.delete(c); },
      contains(c) { return this.set.has(c); },
    },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; },
    appendChild(child) { this.children.push(child); child.parentElement = this; return child; },
    removeChild(child) {
      const i = this.children.indexOf(child);
      if (i >= 0) this.children.splice(i, 1);
      return child;
    },
    replaceChildren(...nodes) { this.children = []; nodes.forEach((n) => this.appendChild(n)); },
    addEventListener(type, fn) { (this.listeners = this.listeners || {})[type] = fn; },
    value: "", textContent: "", label: "", title: "", disabled: false,
    files: [], parentElement: null, scrollTop: 0, scrollHeight: 100,
  };
  Object.defineProperty(el, "firstChild", { get() { return this.children[0] || null; } });
  return el;
}

async function main() {
  // Exercise persistence in a DOM-less context: load() must be forgiving, persist() exact.
  const store = new Map();
  const sandbox = {
    window: {},
    document: { getElementById: () => null },
    localStorage: {
      getItem: (key) => (store.has(key) ? store.get(key) : null),
      setItem: (key, value) => { store.set(key, String(value)); },
    },
    console,
    setTimeout,
    clearTimeout,
    fetch: () => Promise.reject(new Error("offline")),
  };
  vm.runInNewContext(js, sandbox);
  const ui = sandbox.window.ChatUI;
  assert.ok(ui, "browser must expose window.ChatUI");
  for (const fn of ["render", "append", "persist", "load"]) {
    assert.equal(typeof ui[fn], "function", `ChatUI.${fn} must be exported`);
  }
  // JSON round-trip normalizes values created in the VM realm.
  assert.equal(JSON.stringify(ui.load()), "[]", "missing history -> empty array");
  store.set("figurineChat", "not json");
  assert.equal(JSON.stringify(ui.load()), "[]", "corrupt history -> empty array");
  const sample = [{ id: "m1", role: "user", type: "text", text: "สวัสดี" }];
  ui.persist(sample);
  assert.equal(store.get("figurineChat"), JSON.stringify(sample));
  assert.deepEqual(JSON.parse(JSON.stringify(ui.load())), sample);

  // Picker: only the three allowed groups, with unsupported presets as disabled rows.
  const elements = {};
  for (const id of [
    "chatApp", "chatMessages", "chatModelPicker", "chatResolution",
    "chatComposer", "chatAttach", "chatPrompt", "chatSend",
  ]) {
    elements[id] = fakeEl("div");
  }
  elements.chatResolution.value = "768";
  elements.chatAttach.parentElement = fakeEl("label");
  const reason = "ComfyUI 0.34 bundled with AI Playground lacks the TextEncodeQwenImage21 node that Qwen-Image-2.1 workflows require; no local node is available.";
  const presets = [
    { id: "3d-image-to-model", name: "Image To 3D Model", category: "edit-images", mediaType: "model3d", unsupported: false },
    { id: "krea2-turbo", name: "Krea 2 Turbo", category: "create-images", mediaType: "image", unsupported: false },
    { id: "colorize", name: "Colorize", category: "edit-images", mediaType: "image", unsupported: false },
    { id: "qwen-image-21", name: "Qwen-Image-2.1", category: "create-images", mediaType: "image", unsupported: true, unsupportedReason: reason },
    { id: "ltx-video", name: "LTX-Video", category: "create-videos", mediaType: "video", unsupported: false },
  ];
  const pickerSandbox = {
    window: { ChatContext: require("../public/chat-context") },
    document: {
      getElementById: (id) => elements[id] || null,
      createElement: (tag) => fakeEl(tag),
      querySelector: () => null,
    },
    localStorage: { getItem: () => null, setItem: () => {} },
    fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({ presets }) }),
    Promise, setTimeout, clearTimeout, console,
  };
  vm.runInNewContext(js, pickerSandbox);
  await new Promise((resolve) => setImmediate(resolve));

  const picker = elements.chatModelPicker;
  assert.deepEqual(picker.children.map((g) => g.label), ["3D", "Image Gen", "Image Edit"],
    "only the three allowed groups may be shown");
  const options = picker.children.flatMap((g) => g.children);
  const unsupported = options.find((o) => o.value === "qwen-image-21");
  assert.ok(unsupported, "unsupported preset must appear as a row");
  assert.equal(unsupported.disabled, true, "unsupported row must not be selectable");
  assert.equal(unsupported.getAttribute("disabled"), "", "disabled attribute must be set");
  assert.match(unsupported.textContent, /TextEncodeQwenImage21/, "reason must be visible in the row");
  assert.equal(unsupported.title, reason, "full reason available on hover");
  assert.ok(options.some((o) => o.value === "krea2-turbo" && !o.disabled), "supported rows stay selectable");
  assert.ok(!options.some((o) => o.value === "ltx-video"), "video presets stay hidden");

  // Empty-groups case: a catalog with only unsupported presets must still show their reason.
  const emptyElements = {};
  for (const id of [
    "chatApp", "chatMessages", "chatModelPicker", "chatResolution",
    "chatComposer", "chatAttach", "chatPrompt", "chatSend",
  ]) {
    emptyElements[id] = fakeEl("div");
  }
  emptyElements.chatAttach.parentElement = fakeEl("label");
  const onlyUnsupported = [
    { id: "qwen-image-21", name: "Qwen-Image-2.1", category: "create-images", mediaType: "image", unsupported: true, unsupportedReason: reason },
    { id: "unsupported-video", name: "Old Video", category: "create-videos", mediaType: "video", unsupported: true, unsupportedReason: "hidden media type" },
  ];
  const emptySandbox = {
    window: { ChatContext: require("../public/chat-context") },
    document: {
      getElementById: (id) => emptyElements[id] || null,
      createElement: (tag) => fakeEl(tag),
      querySelector: () => null,
    },
    localStorage: { getItem: () => null, setItem: () => {} },
    fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({ presets: onlyUnsupported }) }),
    Promise, setTimeout, clearTimeout, console,
  };
  vm.runInNewContext(js, emptySandbox);
  await new Promise((resolve) => setImmediate(resolve));
  const emptyPicker = emptyElements.chatModelPicker;
  assert.deepEqual(emptyPicker.children.map((g) => g.label), ["Image Gen"],
    "unsupported-only catalog still gets an allowed group");
  const emptyOptions = emptyPicker.children.flatMap((g) => g.children);
  assert.equal(emptyOptions.length, 1, "only the allowed-media unsupported row is shown");
  assert.equal(emptyOptions[0].value, "qwen-image-21");
  assert.equal(emptyOptions[0].disabled, true);
  assert.match(emptyOptions[0].textContent, /TextEncodeQwenImage21/);
  assert.ok(!emptyOptions.some((o) => o.value === "unsupported-video"),
    "video presets stay hidden even when unsupported");

  console.log("figurine-chat-ui tests PASS");
}

main().catch((err) => { console.error(err); process.exit(1); });
