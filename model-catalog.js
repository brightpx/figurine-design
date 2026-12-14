"use strict";

// Model catalog from AI Playground presets. Every listed model can be
// downloaded on demand (via /api/models/download) instead of assuming it is
// already on disk — same idea as Intel's Model Manager.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ROOT = __dirname;
const CATALOG = path.join(ROOT, "model-catalog.json");
const PLAYGROUND_MODELS =
  process.env.PLAYGROUND_MODELS ||
  "C:\\Users\\Public\\AI Playground\\resources\\models\\ComfyUI";

function all() {
  return JSON.parse(fs.readFileSync(CATALOG, "utf8"));
}

// HF path -> installed flat path: owner/repo/file -> type/owner---repo/file
const HF_CACHE = process.env.HF_HUB_CACHE ||
  path.join(os.homedir(), ".cache", "huggingface", "hub");

function cacheDir(entry) {
  return path.join(HF_CACHE, "models--" + entry.repoId.replace("/", "--"));
}

function snapshotPath(entry) {
  const snaps = path.join(cacheDir(entry), "snapshots");
  try {
    for (const hash of fs.readdirSync(snaps)) {
      const candidate = path.join(snaps, hash, entry.filename);
      if (fs.existsSync(candidate) && fs.statSync(candidate).size > 0) return candidate;
    }
  } catch { /* no cache */ }
  return null;
}

// Both paths are needed to reclaim disk: HF snapshots are usually symlinks to
// a blob, but a hardlinked snapshot shares its blob's inode under a different
// name, so realpath alone cannot find the blob.
function cachePaths(entry) {
  const snapshot = snapshotPath(entry);
  if (!snapshot) return { blob: null, snapshot: null };
  let blob = null;
  try { blob = fs.realpathSync(snapshot); } catch { /* no blob */ }
  if (!blob || blob === snapshot) {
    try {
      const st = fs.statSync(snapshot);
      const blobs = path.join(cacheDir(entry), "blobs");
      for (const f of fs.readdirSync(blobs)) {
        const candidate = path.join(blobs, f);
        try {
          const b = fs.statSync(candidate);
          if (b.dev === st.dev && b.ino === st.ino) { blob = candidate; break; }
        } catch { /* stale blob */ }
      }
    } catch { /* no blobs dir */ }
  }
  return { blob, snapshot };
}

function cacheFile(entry) {
  return cachePaths(entry).blob;
}

function cleanJunk(entry) {
  const blobs = path.join(cacheDir(entry), "blobs");
  try {
    for (const f of fs.readdirSync(blobs)) {
      const p = path.join(blobs, f);
      if (fs.existsSync(p) && fs.statSync(p).size === 0) fs.rmSync(p, { force: true });
    }
  } catch { /* no blobs */ }
}

function importFromCache(entry) {
  const src = cacheFile(entry);
  if (!src) return false;
  const target = installedPath(entry);
  if (fs.existsSync(target) && fs.statSync(target).size > 0) return true;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  try { fs.linkSync(src, target); }
  catch { fs.copyFileSync(src, target); }
  return true;
}

// ComfyUI scans `upscale_models` (extra_model_paths maps the app's
// upscale_models dir); the catalog's short type name is `upscale`.
const TYPE_DIRS = { upscale: "upscale_models" };

function installedPath(entry) {
  const parts = entry.name.split("/");
  const flat = parts.slice(0, 2).join("---");
  // Optional per-entry root (e.g. models that no longer fit on C:).
  const base = entry.root || PLAYGROUND_MODELS;
  return path.join(base, TYPE_DIRS[entry.type] || entry.type, flat, ...parts.slice(2));
}

function list() {
  return all().map((e) => {
    const localPath = installedPath(e);
    if (!fs.existsSync(localPath) || fs.statSync(localPath).size === 0) {
      cleanJunk(e);
      importFromCache(e);
    }
    let size = 0;
    if (fs.existsSync(localPath) && fs.statSync(localPath).isFile()) {
      size = fs.statSync(localPath).size;
    }
    return {
      ...e,
      installed: size > 0,
      localPath,
      sizeMB: Math.round(size / (1024 * 1024)),
    };
  });
}

function get(id) {
  return list().find((m) => m.id === id);
}

module.exports = {
  all, list, get, installedPath, PLAYGROUND_MODELS,
  cacheFile, cachePaths, snapshotPath, cleanJunk, importFromCache,
};
