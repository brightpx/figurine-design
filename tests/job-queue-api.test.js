const assert = require("node:assert/strict");
const os = require("node:os");
const path = require("node:path");
process.env.DATA_DIR = path.join(os.tmpdir(), "fig-queue-" + process.pid);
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
} finally {
await new Promise((r) => listener.close(r));
}
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
