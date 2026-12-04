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

console.log("figurine-chat-ui tests PASS");
