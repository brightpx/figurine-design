"use strict";

// Persistent status for on-demand model downloads. Survives server/browser restart.
const fs = require("node:fs");
const path = require("node:path");

const DIR = () => path.join(process.env.DATA_DIR || path.join(__dirname, "data"), "model-downloads");
const file = (id) => path.join(DIR(), id.replace(/[^A-Za-z0-9_-]/g, "_") + ".json");
let state = null;

function load() {
  if (state) return state;
  state = {};
  try {
    fs.mkdirSync(DIR(), { recursive: true });
    for (const f of fs.readdirSync(DIR())) {
      if (!f.endsWith(".json")) continue;
      const s = JSON.parse(fs.readFileSync(path.join(DIR(), f), "utf8"));
      if (s && s.id) state[s.id] = s;
    }
  } catch { /* empty */ }
  return state;
}

function persist(s) {
  try {
    fs.mkdirSync(DIR(), { recursive: true });
    fs.writeFileSync(file(s.id), JSON.stringify(s, null, 2));
  } catch { /* read-only */ }
}

function start(id, meta = {}) {
  const s = {
    id, status: "running", percent: 0, log: [],
    startedAt: Date.now(), ...meta,
  };
  load()[id] = s;
  persist(s);
  return s;
}

function progress(id, pct, speed) {
  const s = load()[id];
  if (!s) return;
  s.percent = Math.max(0, Math.min(100, Number(pct) || 0));
  if (speed) s.speed = String(speed);
  persist(s);
}

function log(id, text) {
  const s = load()[id];
  if (!s || !text) return;
  s.log = s.log || [];
  s.log.push(String(text).trim().slice(-2000));
  if (s.log.length > 40) s.log = s.log.slice(-40);
  persist(s);
}

function done(id, ok) {
  const s = load()[id];
  if (!s) return;
  s.status = ok ? "done" : "failed";
  s.percent = ok ? 100 : s.percent;
  s.updatedAt = Date.now();
  persist(s);
}

function get(id) {
  const s = load()[id];
  return s ? { ...s, log: [...(s.log || [])] } : undefined;
}

function forget(id) {
  try {
    delete load()[id];
    fs.rmSync(file(id), { force: true });
  } catch { /* read-only or missing status file */ }
}

function pending() {
  return Object.values(load()).filter((s) => s.status === "running" || s.status === "failed");
}

module.exports = { start, progress, log, done, get, forget, pending };
