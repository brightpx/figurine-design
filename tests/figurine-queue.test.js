const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

// Isolate persistence per test run via temp DATA_DIR.
const tmpDir = path.join(__dirname, "..", "data", "_test-tmp");
process.env.DATA_DIR = tmpDir;
if (fs.existsSync(tmpDir)) {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

const jobs = require("../jobs");

// Step 1: createJob heightCm 10 consentOnline false -> queued
const j = jobs.createJob({ fullBodyPath: "a.jpg", heightCm: 10, consentOnline: false });
assert.equal(j.status, "queued");
assert.equal(j.heightCm, 10);
assert.equal(j.consentOnline, false);
assert.ok(j.id);
assert.equal(jobs.getJob(j.id).id, j.id);

// Defaults: heightCm=10, consentOnline=false
const d = jobs.createJob({ fullBodyPath: "a.jpg" });
assert.equal(d.heightCm, 10);
assert.equal(d.consentOnline, false);
assert.equal(d.status, "queued");

// Validation: fullBodyPath required
assert.throws(() => jobs.createJob({}), /fullBodyPath/);
assert.throws(() => jobs.createJob({ fullBodyPath: "" }), /fullBodyPath/);

// Validation: height 5-30 else throw
assert.throws(() => jobs.createJob({ fullBodyPath: "a.jpg", heightCm: 4 }), /height/);
assert.throws(() => jobs.createJob({ fullBodyPath: "a.jpg", heightCm: 31 }), /height/);

// listJobs contains created jobs
assert.ok(jobs.listJobs().some((x) => x.id === j.id));

// Step 6 pin: timeout/failed case
const t = jobs.createJob({ fullBodyPath: "b.jpg", heightCm: 10 });
jobs.setStatus(t.id, "running");
jobs.setStatus(t.id, "failed", "timeout 20min");
assert.equal(jobs.getJob(t.id).status, "failed");
assert.ok(jobs.getJob(t.id).log.join("\n").includes("timeout 20min"));

// Persisted to disk under DATA_DIR
assert.ok(fs.existsSync(path.join(tmpDir, j.id, "job.json")));

console.log("figurine-queue tests PASS");
