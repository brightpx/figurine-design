const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "fig-queue-"));
const jobs = require("../jobs");
const a = jobs.createJob({ fullBodyPath: "x.png", kind: "image", preset: "qwen-image-21" });
const b = jobs.createJob({ fullBodyPath: "y.png", kind: "edit", preset: "qwen-image-21-edit" });
const c = jobs.createJob({ fullBodyPath: "z.png", kind: "model3d" });
async function main() {
let s = jobs.queueStats();
assert.equal(s.queued, 3);
assert.equal(s.positionById[a.id], 1);
assert.equal(s.positionById[b.id], 2);
assert.equal(s.positionById[c.id], 3);
jobs.setStatus(a.id, "running", "start");
s = jobs.queueStats();
assert.equal(s.running, 1);
assert.equal(s.queued, 2);
assert.equal(s.positionById[b.id], 1);
const server = require("../server");
// app.listen (not server.start): start() spawns the serial runner whose
// immediate tick would move job b queued->running before the asserts run.
const listener = server.app.listen(0, "127.0.0.1");
await new Promise((r) => listener.once("listening", r));
try {
const base = `http://127.0.0.1:${listener.address().port}`;
const q = await (await fetch(base + "/api/jobs/queue")).json();
assert.equal(q.queued, 2);
assert.equal(q.running, 1);
const detail = await (await fetch(base + "/api/jobs/" + b.id)).json();
// remaining = jobs ahead of it: (position - 1) queued + currently running.
// b is 1st queued behind 1 running job -> remaining 1; position null -> remaining 0.
assert.deepEqual(detail.queue, { position: 1, remaining: 1, queued: 2, running: 1 });
const detailC = await (await fetch(base + "/api/jobs/" + c.id)).json();
// c is 2nd queued behind 1 running + 1 queued -> remaining 2 (was queued-position=0 before).
assert.deepEqual(detailC.queue, { position: 2, remaining: 2, queued: 2, running: 1 });
const detailA = await (await fetch(base + "/api/jobs/" + a.id)).json();
// running jobs are not in the queued ordering; position null -> remaining 0.
assert.deepEqual(detailA.queue, { position: null, remaining: 0, queued: 2, running: 1 });
// --- GET /api/jobs list + ?sessionId filter (orphan healing) -----------------
// Jobs created by chat now carry params.sessionId; the list route returns all
// jobs sorted by createdAt, or only those whose params.sessionId matches.
const d = jobs.createJob({ fullBodyPath: "d.png", kind: "image", preset: "krea2-turbo", params: { sessionId: "sess-orphan-1", prompt: "x" } });
const e = jobs.createJob({ fullBodyPath: "e.png", kind: "edit", preset: "qwen-image-21-edit", params: { sessionId: "sess-orphan-2" } });
const allRes = await fetch(base + "/api/jobs");
assert.equal(allRes.status, 200);
const all = await allRes.json();
assert.ok(Array.isArray(all), "unfiltered /api/jobs returns an array");
const allIds = all.map((j) => j.id);
for (const id of [a.id, b.id, c.id, d.id, e.id]) assert.ok(allIds.includes(id), "unfiltered list includes " + id);
for (let i = 1; i < all.length; i++) {
  assert.ok(String(all[i - 1].createdAt) <= String(all[i].createdAt), "jobs sorted by createdAt ascending");
}
const listedD = all.find((j) => j.id === d.id);
assert.deepEqual(Object.keys(listedD.queue).sort(), ["position", "queued", "remaining", "running"],
  "listed jobs carry the queue hint shape");
assert.equal(listedD.params.sessionId, "sess-orphan-1", "listed job keeps params.sessionId");
const scoped1 = await (await fetch(base + "/api/jobs?sessionId=sess-orphan-1")).json();
assert.deepEqual(scoped1.map((j) => j.id), [d.id], "sessionId filter returns only matching jobs");
assert.equal(scoped1[0].params.sessionId, "sess-orphan-1");
const scoped2 = await (await fetch(base + "/api/jobs?sessionId=sess-orphan-2")).json();
assert.deepEqual(scoped2.map((j) => j.id), [e.id], "second sessionId filter returns only its job");
const scopedNone = await (await fetch(base + "/api/jobs?sessionId=no-such-session")).json();
assert.deepEqual(scopedNone, [], "unknown sessionId yields an empty list");
const detailD = await (await fetch(base + "/api/jobs/" + d.id)).json();
assert.equal(detailD.params.sessionId, "sess-orphan-1", "job detail keeps params.sessionId");
// --- POST /api/jobs/:id/cancel ----------------------------------------------
{
  const comfy = require("../comfy");
  const origGenerate = comfy.generate;
  const origStop = comfy.stopGeneration;
  let genCalls = 0;
  let stopCalls = 0;
  let genOpts = null;
  let cancelledAtStop = null;
  let releaseGen = null;
  comfy.generate = async (_preset, opts) => {
    genCalls++;
    genOpts = opts;
    return new Promise((_resolve, reject) => {
      releaseGen = () => reject(new TypeError("fetch failed: prompt interrupted"));
    });
  };
  comfy.stopGeneration = async () => {
    stopCalls++;
    // Observe the predicate while the cancel is in flight (it clears when
    // the job settles, which this rejection immediately triggers).
    cancelledAtStop = genOpts && typeof genOpts.isCancelled === "function" ? genOpts.isCancelled() : null;
    if (releaseGen) { const release = releaseGen; releaseGen = null; setImmediate(release); }
    return { interrupted: true, freed: true };
  };
  try {
    // (i) queued job: settles failed with the cancel text; never dispatched.
    const qJob = jobs.createJob({ fullBodyPath: "q.png", kind: "image", preset: "qwen-image-21" });
    const qRes = await fetch(base + "/api/jobs/" + qJob.id + "/cancel", { method: "POST" });
    assert.equal(qRes.status, 200);
    const qBody = await qRes.json();
    assert.equal(qBody.status, "failed");
    assert.ok((qBody.log || []).some((l) => String(l).includes("ยกเลิกงานโดยผู้ใช้")) || String(qBody.error || "").includes("ยกเลิกงานโดยผู้ใช้"),
      "queued cancel must record the cancel text");
    assert.equal(jobs.getJob(qJob.id).status, "failed");
    assert.notEqual(jobs.nextQueued() && jobs.nextQueued().id, qJob.id,
      "cancelled queued job must never be dispatched");
    assert.equal(genCalls, 0, "cancelled queued job must never run");

    // (ii) running job: ComfyUI interrupted, final error is the cancel text
    // (not the interrupt error), and generate is not retried.
    const rJob = jobs.createJob({ fullBodyPath: "r.png", kind: "image", preset: "qwen-image-21" });
    jobs.setStatus(rJob.id, "running", "start");
    const runPromise = server.runImageJob(jobs.getJob(rJob.id));
    for (let i = 0; i < 20 && genCalls === 0; i++) await new Promise((r) => setImmediate(r));
    assert.equal(genCalls, 1, "running job generate must be in flight");
    assert.equal(typeof (genOpts && genOpts.isCancelled), "function",
      "generate opts must carry the cancellation predicate");
    const cRes = await fetch(base + "/api/jobs/" + rJob.id + "/cancel", { method: "POST" });
    assert.equal(cRes.status, 200);
    assert.equal(stopCalls, 1, "cancelling a running job must interrupt ComfyUI");
    assert.equal(cancelledAtStop, true, "predicate must report the job as cancelled while cancelling");
    await runPromise;
    const settled = jobs.getJob(rJob.id);
    assert.equal(settled.status, "failed");
    assert.ok((settled.log || []).some((l) => String(l).includes("ยกเลิกงานโดยผู้ใช้")),
      "final stored failure must be the cancel text, got: " + (settled.log || []).join(" | "));
    assert.equal(genCalls, 1, "cancelled generate must not be retried");

    // Retry predicate: a cancelled job never resubmits even when the failure
    // is the connection-loss kind that normally restarts + retries once.
    let retryCalls = 0;
    await assert.rejects(comfy.withComfyRetry(async () => {
      retryCalls++;
      throw new TypeError("fetch failed");
    }, async () => {}, () => true));
    assert.equal(retryCalls, 1, "cancelled job must not retry after a connection failure");

    // (iii) done job: unchanged 200.
    const dJob2 = jobs.createJob({ fullBodyPath: "d2.png", kind: "image", preset: "qwen-image-21" });
    jobs.setStatus(dJob2.id, "done", "image saved: x.png");
    const dRes = await fetch(base + "/api/jobs/" + dJob2.id + "/cancel", { method: "POST" });
    assert.equal(dRes.status, 200);
    assert.equal((await dRes.json()).status, "done");

    // (iv) invalid id 400 / unknown job 404.
    const badRes = await fetch(base + "/api/jobs/not!valid/cancel", { method: "POST" });
    assert.equal(badRes.status, 400);
    assert.equal((await badRes.json()).error, "invalid id");
    const unknownRes = await fetch(base + "/api/jobs/12345678-1234-4234-8234-123456789abc/cancel", { method: "POST" });
    assert.equal(unknownRes.status, 404);
  } finally {
    comfy.generate = origGenerate;
    comfy.stopGeneration = origStop;
  }
}
} finally {
await new Promise((r) => listener.close(r));
try { fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); } catch (_) {}
}
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
