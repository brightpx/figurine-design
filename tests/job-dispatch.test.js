// tests/job-dispatch.test.js — one global dispatcher serializes every job kind
const assert = require("node:assert/strict");
const path = require("node:path");
process.env.DATA_DIR = path.join(require("node:os").tmpdir(), "fig-dispatch-" + process.pid);
const jobs = require("../jobs");
const server = require("../server");
assert.equal(typeof server.startQueue, "function", "server must own one global dispatcher");
const a = jobs.createJob({ fullBodyPath: "x.png", kind: "image", preset: "qwen-image-21" });
jobs.createJob({ fullBodyPath: "y.png", kind: "edit", preset: "qwen-image-21-edit" });
const handled = [];
async function main() {
const stop = server.startQueue({
  jobs,
  deps: {
    runModel3d: async (job) => handled.push(["3d", job.id]),
    runImage: async (job) => handled.push([job.kind, job.id]),
  },
});
await new Promise((r) => setTimeout(r, 250));
assert.equal(jobs.getJob(a.id).status, "running");
assert.equal(jobs.queueStats().queued, 1, "second job must stay queued");
assert.deepEqual(handled, [["image", a.id]]);
stop();
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
