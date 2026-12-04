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
function installedPath(entry) {
  const parts = entry.name.split("/");
  const flat = parts.slice(0, 2).join("---");
  return path.join(PLAYGROUND_MODELS, entry.type, flat, ...parts.slice(2));
}

function list() {
  return all().map((e) => {
    const localPath = installedPath(e);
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

module.exports = { all, list, get, installedPath, PLAYGROUND_MODELS };
