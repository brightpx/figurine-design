"use strict";

// Conversational-assistant sessions. Deliberately separate from chat-sessions
// (`data/chats` + `/api/chats`): no mixing with generation-chat history.
// Stored one JSON file per session under data/assistant-chats. `owner` is the
// same per-profile namespace pattern as chat-sessions.

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const ID_RE = /^[0-9a-f-]{8,36}$/i;
const OWNER_MAX = 40;
const DEFAULT_TITLE = "Assistant";

function isValidId(id) { return typeof id === "string" && ID_RE.test(id); }
function assertValidId(id) { if (!isValidId(id)) throw new Error(`invalid id: ${id}`); }
function dataDir() { return process.env.DATA_DIR || path.join(__dirname, "data"); }
function dir() { return path.join(dataDir(), "assistant-chats"); }
function sessionPath(id) { assertValidId(id); return path.join(dir(), id + ".json"); }
function clone(v) { return JSON.parse(JSON.stringify(v)); }
function normalizeOwner(value) { return Array.from(String(value || "").trim()).slice(0, OWNER_MAX).join("").trim(); }
function normalizeTitle(title) { return typeof title === "string" && title.trim() ? title.trim().slice(0, 80) : DEFAULT_TITLE; }

function normalizePendingAttach(raw) {
  if (!raw || typeof raw !== "object") return null;
  const attachId = String(raw.attachId || "");
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(attachId)) return null;
  return {
    attachId,
    fileName: String(raw.fileName || "").slice(0, 120),
    phase: raw.phase === "draft" ? "draft" : "caption",
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : new Date().toISOString(),
  };
}

function normalizeRecord(id, raw) {
  if (!raw || raw.id !== id) return null;
  const now = new Date().toISOString();
  return {
    id,
    title: normalizeTitle(raw.title),
    owner: normalizeOwner(raw.owner),
    createdAt: typeof raw.createdAt === "string" ? raw.createdAt : now,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : now,
    messages: Array.isArray(raw.messages) ? raw.messages : [],
    draftPrompt: typeof raw.draftPrompt === "string" ? raw.draftPrompt : "",
    imageContext: Array.isArray(raw.imageContext) ? raw.imageContext.map(String).slice(-50) : [],
    presetId: typeof raw.presetId === "string" ? raw.presetId : "",
    resolution: raw.resolution == null ? 1024 : raw.resolution,
    source: "assistant",
    pendingAttach: normalizePendingAttach(raw.pendingAttach),
    attachError: typeof raw.attachError === "string" ? raw.attachError.slice(0, 500) : "",
  };
}

function persist(session) {
  fs.mkdirSync(dir(), { recursive: true });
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
  try { return normalizeRecord(id, JSON.parse(fs.readFileSync(sessionPath(id), "utf8"))); }
  catch { return null; }
}

function list(ownerFilter) {
  const hasFilter = ownerFilter !== undefined;
  const filter = hasFilter ? normalizeOwner(ownerFilter) : undefined;
  let names = [];
  try { names = fs.readdirSync(dir()); } catch { return []; }
  const out = [];
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    const id = name.slice(0, -5);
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
      draftPrompt: session.draftPrompt,
    });
  }
  out.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)) || String(b.updatedAt).localeCompare(String(a.updatedAt)));
  return out;
}

function create(owner, title) {
  const now = new Date().toISOString();
  const session = {
    id: crypto.randomUUID(),
    title: normalizeTitle(title),
    owner: normalizeOwner(owner),
    createdAt: now,
    updatedAt: now,
    messages: [],
    draftPrompt: "",
    imageContext: [],
    presetId: "",
    resolution: 1024,
    source: "assistant",
    pendingAttach: null,
    attachError: "",
  };
  persist(session);
  return clone(session);
}

function save(id, patch = {}) {
  assertValidId(id);
  const session = get(id);
  if (!session) return null;
  if (Array.isArray(patch.messages)) session.messages = patch.messages;
  if (typeof patch.draftPrompt === "string") session.draftPrompt = patch.draftPrompt.slice(0, 4000);
  if (Array.isArray(patch.imageContext)) session.imageContext = patch.imageContext.map(String).slice(-50);
  if ("pendingAttach" in patch) session.pendingAttach = normalizePendingAttach(patch.pendingAttach);
  if (typeof patch.attachError === "string") session.attachError = patch.attachError.slice(0, 500);
  if (typeof patch.title === "string") session.title = normalizeTitle(patch.title);
  if (typeof patch.presetId === "string") session.presetId = patch.presetId.slice(0, 100);
  if (patch.resolution !== undefined) session.resolution = patch.resolution;
  session.updatedAt = new Date().toISOString();
  persist(session);
  return clone(session);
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

// Title-only rename like chat-sessions.rename: unknown id -> null;
// empty title falls back to DEFAULT_TITLE; bumps updatedAt;
// messages and owner unchanged.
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
// Same semantics as chat-sessions.reassignOwner.
function reassignOwner(from, to) {
  const fromNorm = normalizeOwner(from);
  const toNorm = normalizeOwner(to);
  if (fromNorm === toNorm) return 0;
  let names;
  try {
    names = fs.readdirSync(dir());
  } catch {
    return 0;
  }
  let moved = 0;
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    const id = name.slice(0, -5);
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

function sessionDir(id) {
  assertValidId(id);
  const d = path.join(dir(), id);
  fs.mkdirSync(d, { recursive: true });
  return d;
}

module.exports = { get, list, create, save, remove, rename, reassignOwner, sessionDir, normalizeOwner, isValidId, DEFAULT_TITLE };
