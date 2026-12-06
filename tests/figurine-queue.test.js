const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { setTimeout: sleep } = require("node:timers/promises");

// Isolate persistence per test run via temp DATA_DIR.
const tmpDir = path.join(__dirname, "..", "data", "_test-tmp");
process.env.DATA_DIR = tmpDir;
if (fs.existsSync(tmpDir)) {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

const jobs = require("../jobs");

async function main() {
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

  // Step 6 pin: timeout/failed case (manual mark)
  const t = jobs.createJob({ fullBodyPath: "b.jpg", heightCm: 10 });
  jobs.setStatus(t.id, "running");
  jobs.setStatus(t.id, "failed", "timeout 20min");
  assert.equal(jobs.getJob(t.id).status, "failed");
  assert.ok(jobs.getJob(t.id).log.join("\n").includes("timeout 20min"));

  // Auto-timeout pin: a running job past RUN_TIMEOUT_MS flips to failed
  // on read, via applyTimeout — exercised here with a fast env override
  // so a regression fails this suite (not just a throwaway run).
  process.env.JOB_TIMEOUT_MS = "300";
  delete require.cache[require.resolve("../jobs")];
  const fastJobs = require("../jobs");
  const auto = fastJobs.createJob({ fullBodyPath: "c.jpg", heightCm: 10 });
  fastJobs.setStatus(auto.id, "running");
  assert.equal(fastJobs.getJob(auto.id).status, "running");
  await sleep(600);
  const flipped = fastJobs.getJob(auto.id);
  assert.equal(flipped.status, "failed");
  assert.ok(flipped.log.join("\n").includes("timeout"));

  // Hunyuan-xpu jobs get a longer allowance and must not flip on the short timeout.
  const hy = fastJobs.createJob({ fullBodyPath: "h.jpg", engine: "hunyuan-xpu" });
  fastJobs.setStatus(hy.id, "running");
  await sleep(600);
  assert.equal(fastJobs.getJob(hy.id).status, "running",
    "hunyuan-xpu must not use the 20-minute default timeout");

  // Image-generation jobs carry a preset and can take longer than 20 minutes.
  const img = fastJobs.createJob({ fullBodyPath: "generated-image", engine: "mock", preset: "z-image" });
  fastJobs.setStatus(img.id, "running");
  await sleep(600);
  assert.equal(fastJobs.getJob(img.id).status, "running",
    "preset image jobs must not use the 20-minute default timeout");

  const withParams = fastJobs.createJob({
    fullBodyPath: "p.jpg", preset: "upscale", params: { upscaleFactor: "3" },
  });
  assert.equal(fastJobs.getJob(withParams.id).preset, "upscale");
  assert.deepEqual(fastJobs.getJob(withParams.id).params, { upscaleFactor: "3" });

  // Persisted flip survives reload
  delete require.cache[require.resolve("../jobs")];
  delete process.env.JOB_TIMEOUT_MS;
  const reloaded = require("../jobs");
  assert.equal(reloaded.getJob(auto.id).status, "failed");

  // Persisted to disk under DATA_DIR
  assert.ok(fs.existsSync(path.join(tmpDir, j.id, "job.json")));

  // Restart recovery: a job left "running" (server killed mid-job) must go
  // back to queued so the dispatcher runs it again instead of zombies.
  const orphan = reloaded.createJob({ fullBodyPath: "orphan.jpg", preset: "krea2-turbo", kind: "image" });
  reloaded.setStatus(orphan.id, "running", "started");
  const runningBefore = reloaded.listJobs().filter((x) => x.status === "running").length;
  assert.equal(reloaded.recoverRunningJobs(), runningBefore);
  assert.equal(reloaded.getJob(orphan.id).status, "queued");
  assert.ok(reloaded.getJob(orphan.id).log.join("\n").includes("recovered after restart"));
  assert.equal(reloaded.getJob(orphan.id).startedAt, null, "recovery must clear stale startedAt");
  const restartAt = Date.now();
  reloaded.setStatus(orphan.id, "running", "restarted for real");
  assert.ok(Date.parse(reloaded.getJob(orphan.id).startedAt) >= restartAt - 1000,
    "re-run must stamp a fresh startedAt");

  console.log("figurine-queue tests PASS");
}

main().catch((err) => {
  console.error("figurine-queue tests FAIL", err);
  process.exit(1);
});
