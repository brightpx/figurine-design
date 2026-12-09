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

// Draft parse: last fenced PROMPT block per reply; single-line English; latest wins at session level.
const reply1 = "ปรับให้แล้วครับ\n```\nPROMPT: A fictional fox sitting on a rock.\n```";
const reply2 = "เพิ่มให้คุกเข่าแล้ว\n```\nPROMPT: A fictional fox kneeling on a rock, turning its face toward the camera.\n```";
assert.equal(assistant.extractPromptDraft(reply1), "A fictional fox sitting on a rock.");
assert.equal(assistant.extractPromptDraft("no block"), "");
assert.equal(assistant.extractPromptDraft(reply1 + "\n" + reply2), "A fictional fox kneeling on a rock, turning its face toward the camera.");
assert.equal(assistant.extractPromptDraft("```PROMPT:\nA fox.\n```"), "", "PROMPT content must be single-line; label on fence language not supported");
assert.equal(assistant.extractPromptDraft("```\nPROMPT: A fox.\n```\n```\nPROMPT: A cat.\n```"), "A cat.");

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

// ---------------- Server endpoint (LLM_MOCK) ----------------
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

  await new Promise((resolve) => listener.close(resolve));
  listener.stopRunner();
}

serverTests().then(() => { console.log("figurine-assistant-chat tests PASS"); process.exit(0); })
  .catch((err) => { console.error(err); process.exit(1); });
