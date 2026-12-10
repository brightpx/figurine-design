// tests/assistant-sessions-parity.test.js — assistant sessions behave like /chat sessions.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(ROOT, "public", "assistant.html"), "utf8");
const js = fs.readFileSync(path.join(ROOT, "public", "assistant.js"), "utf8");
const css = fs.readFileSync(path.join(ROOT, "public", "assistant.css"), "utf8");
const assistantChats = require("../assistant-chats");

// 1. Backend: owner carry like chat-sessions.reassignOwner
assert.equal(typeof assistantChats.reassignOwner, "function", "assistant-chats exposes reassignOwner like chat-sessions");
assert.equal(typeof assistantChats.rename, "function", "assistant-chats exposes rename like chat-sessions");

// 2. Sidebar structure parity with chat
assert.ok(html.includes('id="assistantSidebar"'), "sidebar has id");
assert.ok(html.includes("assistantSidebarHead"), "sidebar head like chat");
assert.ok(html.includes('id="assistantSidebarToggle"'), "sidebar toggle like chat");
assert.ok(html.includes('id="assistantSidebarBackdrop"'), "sidebar backdrop like chat");
assert.ok(html.includes('id="assistantSessionList"'), "session list host");

// 3. Row features: rename + meta + empty state handling in JS
assert.ok(js.includes("assistantSessionRename"), "rename button like chat");
assert.ok(js.includes("assistantSessionMeta") || js.includes("metaText"), "meta line like chat (count + date)");
assert.ok(js.includes("ยังไม่มีบทสนทนา"), "empty state like chat");

// 4. Profile parity: normalize + active per-profile memory + claim-owner carry
assert.ok(js.includes("normalizeProfile"), "profile normalize like chat");
assert.ok(js.includes("ActiveAssistantSession") || js.includes("ActiveSessionByProfile"), "remember active session per profile like chat");
assert.ok(js.includes("claim-owner"), "profile rename carries history like chat");

// 5. Title parity: derived from first user text + uniquify, not always default
assert.ok(js.includes("titleFromMessages") || js.includes("first user"), "title derived from messages like chat");
assert.ok(js.includes("uniquifyDerivedTitle") || js.includes(' (" + n + ")') || js.includes("(2)"), "dedupe derived titles like chat");

// 6. CSS parity: toggle/backdrop/rename input responsive
assert.ok(css.includes("assistantSidebarToggle"), "toggle style");
assert.ok(css.includes("assistantSidebarBackdrop"), "backdrop style");
assert.ok(css.includes("assistantSessionRename"), "rename style");

console.log("figurine-assistant-sessions-parity tests PASS");
