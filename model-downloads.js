"use strict";

// Lightweight status store for on-demand model downloads.
const state = new Map();

function start(id) {
  state.set(id, { id, status: "running", log: [], startedAt: Date.now() });
}

function log(id, text) {
  const e = state.get(id);
  if (e && text) e.log.push(String(text).trim().slice(-2000));
}

function done(id, ok) {
  const e = state.get(id);
  if (!e) return;
  e.status = ok ? "done" : "failed";
  e.updatedAt = Date.now();
}

function get(id) {
  const e = state.get(id);
  return e ? { ...e, log: [...e.log] } : undefined;
}

module.exports = { start, log, done, get };
