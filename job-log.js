"use strict";

// Per-job append-only logs for the PC Log page. Never throws into callers.
const fs = require("node:fs");
const path = require("node:path");

const DEFAULT_MAX_AGE_MS = 30 * 24 * 3600 * 1000;
const dataDir = () => process.env.DATA_DIR || path.join(__dirname, "data");
const safeId = (id) => String(id || "unknown").replace(/[^A-Za-z0-9_-]/g, "_");
const jobDir = (id) => path.join(dataDir(), safeId(id));
const logPath = (id) => path.join(jobDir(id), "log.txt");
const eventsPath = () => path.join(dataDir(), "logs", "events.jsonl");
const clean = (line) => String(line == null ? "" : line).replace(/\u001b\[[0-9;]*m/g, "").slice(0, 2000);

function beginJobLog(id, meta = {}) {
  try {
    fs.mkdirSync(jobDir(id), { recursive: true });
    fs.writeFileSync(logPath(id), JSON.stringify({ id: safeId(id), startedAt: new Date().toISOString(), ...meta }) + "\n");
  } catch { /* logging must never break the job */ }
}

function logJob(id, line) {
  try {
    fs.mkdirSync(jobDir(id), { recursive: true });
    fs.appendFileSync(logPath(id), `${new Date().toISOString()} ${clean(line)}\n`);
  } catch { /* ignore */ }
}

function endJobLog(id, ok) {
  logJob(id, ok ? "job done" : "job failed");
}

function readJobLog(id) {
  try { return fs.readFileSync(logPath(id), "utf8"); } catch { return ""; }
}

function pruneJobLogs(maxAgeMs = DEFAULT_MAX_AGE_MS) {
  const cutoff = Date.now() - maxAgeMs;
  let removed = 0;
  try {
    for (const entry of fs.readdirSync(dataDir(), { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const file = path.join(dataDir(), entry.name, "log.txt");
      try {
        if (fs.statSync(file).mtimeMs < cutoff) {
          fs.unlinkSync(file);
          removed++;
        }
      } catch { /* no log.txt in this job dir */ }
    }
  } catch { /* no data dir yet */ }
  return removed;
}

function appendEvent(event) {
  try {
    fs.mkdirSync(path.dirname(eventsPath()), { recursive: true });
    const record = { ...event, createdAt: event && event.createdAt ? event.createdAt : new Date().toISOString() };
    fs.appendFileSync(eventsPath(), JSON.stringify(record) + "\n");
  } catch { /* ignore */ }
}

function readEvents() {
  try {
    return fs.readFileSync(eventsPath(), "utf8").split("\n")
      .filter(Boolean)
      .map((line) => { try { return JSON.parse(line); } catch { return null; } })
      .filter(Boolean);
  } catch { return []; }
}

module.exports = {
  beginJobLog, logJob, endJobLog, readJobLog, pruneJobLogs, appendEvent, readEvents,
};
