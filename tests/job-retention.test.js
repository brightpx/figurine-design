// tests/job-retention.test.js — job output retention + ComfyUI log rotation.
// Temp DATA_DIR only; job ages are faked via backdated job.json timestamps.
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const tmpRoot = path.join(os.tmpdir(), "fig-retention-" + process.pid + "-" + Date.now());
process.env.DATA_DIR = tmpRoot;

const jobs = require("../jobs");
const comfy = require("../comfy");

const DAY_MS = 24 * 3600 * 1000;

function seedJob({ status = "done", ageDays = 10, createdAt = null } = {}) {
  const id = crypto.randomUUID();
  const ts = new Date(Date.now() - ageDays * DAY_MS).toISOString();
  const record = {
    id,
    status,
    fullBodyPath: "x.png",
    createdAt: createdAt || ts,
    updatedAt: ts,
    log: [],
  };
  const dir = path.join(tmpRoot, id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "job.json"), JSON.stringify(record) + "\n", "utf8");
  fs.writeFileSync(path.join(dir, "output.bin"), "data");
  return record;
}

function resetTmp() {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
  fs.mkdirSync(tmpRoot, { recursive: true });
}

async function main() {
  // Part A: only old terminal jobs are pruned; queued/running are never touched.
  resetTmp();
  const oldDone = seedJob({ status: "done", ageDays: 10 });
  const newDone = seedJob({ status: "done", ageDays: 1 });
  const oldFailed = seedJob({ status: "failed", ageDays: 10 });
  const queued = seedJob({ status: "queued", ageDays: 0 });
  const running = seedJob({ status: "running", ageDays: 0 });

  const res = jobs.pruneOldJobs({ olderThanMs: 7 * DAY_MS });
  assert.deepEqual(new Set(res.removed), new Set([oldDone.id, oldFailed.id]),
    "prune removes exactly the two 10d terminal jobs");
  for (const gone of [oldDone, oldFailed]) {
    assert.ok(!fs.existsSync(path.join(tmpRoot, gone.id)), "pruned job dir is gone: " + gone.id);
  }
  for (const kept of [newDone, queued, running]) {
    assert.ok(fs.existsSync(path.join(tmpRoot, kept.id, "job.json")), "job is kept: " + kept.id);
  }

  // Part B: newest-20 guard — 25 old terminal jobs prune down to the 20 newest.
  resetTmp();
  const seeded = [];
  for (let i = 0; i < 25; i++) {
    // Staggered createdAt (oldest first); all older than the 7d cutoff.
    const createdAt = new Date(Date.now() - 10 * DAY_MS + i * 3600 * 1000).toISOString();
    seeded.push(seedJob({ status: "done", ageDays: 10, createdAt }));
  }
  const res2 = jobs.pruneOldJobs({ olderThanMs: 7 * DAY_MS });
  assert.equal(res2.removed.length, 5, "25 old terminal jobs prune down to 20");
  const remaining = seeded.filter((j) => fs.existsSync(path.join(tmpRoot, j.id, "job.json")));
  assert.equal(remaining.length, 20, "exactly 20 job dirs remain");
  const removedIds = new Set(res2.removed);
  const oldestFirst = [...seeded].sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  for (const victim of oldestFirst.slice(0, 5)) {
    assert.ok(removedIds.has(victim.id), "the 5 oldest jobs are removed: " + victim.id);
  }
  for (const kept of oldestFirst.slice(5)) {
    assert.ok(!removedIds.has(kept.id), "the 20 newest jobs are kept: " + kept.id);
  }

  // Part C: log rotation predicate around the byte boundary.
  const logPath = path.join(tmpRoot, "comfy.log");
  fs.writeFileSync(logPath, "x".repeat(100));
  assert.equal(comfy.shouldRotateComfyLog(logPath, 50), true, "100 bytes > 50 max rotates");
  assert.equal(comfy.shouldRotateComfyLog(logPath, 200), false, "100 bytes <= 200 max keeps");
  assert.equal(comfy.shouldRotateComfyLog(path.join(tmpRoot, "no-such.log"), 10), false,
    "missing log never rotates");

  fs.rmSync(tmpRoot, { recursive: true, force: true });
}

main().then(
  () => {},
  (err) => { console.error(err && err.stack ? err.stack : err); process.exit(1); },
);
