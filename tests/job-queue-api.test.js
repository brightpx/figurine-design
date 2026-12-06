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
} finally {
await new Promise((r) => listener.close(r));
}
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
