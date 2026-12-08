"use strict";

// แชทหลายห้อง: persist หนึ่งไฟล์ต่อหนึ่ง session ใต้ data/chats/<id>.json
// ใช้ path.join เสมอ (รันบน Windows ได้) และเขียนแบบ temp file + rename
// เพื่อไม่ให้อ่านเจอ JSON ที่เขียนค้างกลางไฟล์

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const DEFAULT_TITLE = "แชทใหม่";
const OWNER_MAX = 40;

// Allowlist กัน path traversal: session id ต้องเป็น UUID (hex + ขีด) เท่านั้น
const ID_RE = /^[0-9a-f-]{8,36}$/i;

function isValidId(id) {
  return typeof id === "string" && ID_RE.test(id);
}

function assertValidId(id) {
  if (!isValidId(id)) {
    throw new Error(`invalid id: ${id}`);
  }
}

function dataDir() {
  return process.env.DATA_DIR || path.join(__dirname, "data");
}

function chatsDir() {
  return path.join(dataDir(), "chats");
}

function sessionPath(id) {
  assertValidId(id);
  return path.join(chatsDir(), id + ".json");
}

function ensureChatsDir() {
  fs.mkdirSync(chatsDir(), { recursive: true });
}

function clone(session) {
  return JSON.parse(JSON.stringify(session));
}

function normalizeTitle(title) {
  if (typeof title === "string" && title.trim()) return title.trim();
  return DEFAULT_TITLE;
}

function normalizeOwner(value) {
  return Array.from(String(value || "").trim()).slice(0, OWNER_MAX).join("").trim();
}

function normalizeRecord(id, raw) {
  if (!raw || raw.id !== id) return null;
  const now = new Date().toISOString();
  return {
    id,
    title: typeof raw.title === "string" && raw.title ? raw.title : DEFAULT_TITLE,
    owner: normalizeOwner(raw.owner),
    createdAt: typeof raw.createdAt === "string" ? raw.createdAt : now,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : now,
    messages: Array.isArray(raw.messages) ? raw.messages : [],
  };
}

// atomic-ish: เขียนไฟล์ชั่วคราวในโฟลเดอร์เดียวกันแล้ว rename ทับ
function persist(session) {
  ensureChatsDir();
  const file = sessionPath(session.id);
  const tmp = file + "." + crypto.randomBytes(6).toString("hex") + ".tmp";
  try {
    fs.writeFileSync(tmp, JSON.stringify(session, null, 2) + "\n", "utf8");
    fs.renameSync(tmp, file);
  } catch (err) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* best effort */ }
    throw err;
  }
}

function get(id) {
  if (!isValidId(id)) return null;
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(sessionPath(id), "utf8"));
  } catch {
    return null; // missing or corrupt -> treated as not found
  }
  return normalizeRecord(id, raw);
}

function list(ownerFilter) {
  const hasFilter = ownerFilter !== undefined;
  const filter = hasFilter ? normalizeOwner(ownerFilter) : undefined;
  let names;
  try {
    names = fs.readdirSync(chatsDir());
  } catch {
    return []; // no chats dir yet
  }
  const out = [];
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    const id = name.slice(0, -".json".length);
    if (!isValidId(id)) continue;
    const session = get(id);
    if (!session) continue;
    if (hasFilter && session.owner !== filter) continue;
    out.push({
      id: session.id,
      title: session.title,
      owner: session.owner,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
      messageCount: session.messages.length,
    });
  }
  // ISO timestamps sort lexicographically; newest-CREATED first so viewing
  // a session (which only bumps updatedAt) never reshuffles the list.
  out.sort((a, b) =>
    String(b.createdAt).localeCompare(String(a.createdAt)) ||
    String(b.updatedAt).localeCompare(String(a.updatedAt)));
  return out;
}

function create(title, owner) {
  const now = new Date().toISOString();
  const session = {
    id: crypto.randomUUID(),
    title: normalizeTitle(title),
    owner: normalizeOwner(owner),
    createdAt: now,
    updatedAt: now,
    messages: [],
  };
  persist(session);
  return clone(session);
}

// full messages replace; title undefined keeps the stored one.
// owner is immutable after creation (never changed via PUT).
//
// Data-loss guard: there is no legitimate client flow that empties a
// session with history (no delete-messages feature); an empty full-replace
// over non-empty stored history is always a stale snapshot (e.g. a stale
// tab or flush-on-hide PUTting an empty list after a page refresh). Refuse
// it: return the stored record unchanged, nothing persisted, updatedAt not
// bumped. Empty over stored-empty stays a normal (no-op) save; unknown id
// still returns null; title-only rename uses rename(), not this path.
function save(id, messages, title) {
  assertValidId(id);
  if (!Array.isArray(messages)) {
    throw new Error("messages must be an array");
  }
  const session = get(id);
  if (!session) return null;
  if (messages.length === 0 && session.messages.length > 0) {
    return clone(session);
  }
  session.messages = messages;
  if (title !== undefined) session.title = normalizeTitle(title);
  session.updatedAt = new Date().toISOString();
  persist(session);
  return clone(session);
}

// Title-only rename: unknown id -> null; title via normalizeTitle; bumps
// updatedAt; messages and owner unchanged.
function rename(id, title) {
  if (!isValidId(id)) return null;
  const session = get(id);
  if (!session) return null;
  session.title = normalizeTitle(title);
  session.updatedAt = new Date().toISOString();
  persist(session);
  return clone(session);
}

// Carry history on profile rename: move every session owned by `from` to `to`.
// Both names normalized with normalizeOwner; equal -> 0. Owner is the ONLY
// field changed; updatedAt and everything else stay identical. Atomic persist.
function reassignOwner(from, to) {
  const fromNorm = normalizeOwner(from);
  const toNorm = normalizeOwner(to);
  if (fromNorm === toNorm) return 0;
  let names;
  try {
    names = fs.readdirSync(chatsDir());
  } catch {
    return 0; // no chats dir yet
  }
  let moved = 0;
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    const id = name.slice(0, -".json".length);
    if (!isValidId(id)) continue;
    const session = get(id);
    if (!session) continue;
    if (session.owner !== fromNorm) continue;
    session.owner = toNorm;
    persist(session);
    moved++;
  }
  return moved;
}

function remove(id) {
  if (!isValidId(id)) return false;
  const file = sessionPath(id);
  if (!fs.existsSync(file)) return false;
  try {
    fs.rmSync(file, { force: true });
  } catch {
    return false;
  }
  return !fs.existsSync(file);
}

module.exports = {
  DEFAULT_TITLE,
  normalizeOwner,
  isValidId,
  list,
  get,
  create,
  save,
  rename,
  reassignOwner,
  remove,
};
