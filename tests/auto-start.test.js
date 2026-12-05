// tests/auto-start.test.js — starting the web server must start the dispatcher
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

process.env.DATA_DIR = path.join(os.tmpdir(), "figurine-auto-start-" + process.pid);
fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true });

global.__runnerStarted = 0;
const runnerPath = require.resolve("../runner");
require.cache[runnerPath] = {
  id: runnerPath,
  filename: runnerPath,
  loaded: true,
  exports: {
    runJob: async (job) => {
      global.__runnerStarted++;
      require("../jobs").setStatus(job.id, "done", "stub runner");
      return job;
    },
    startRunner: () => 1,
    runNextJob: () => null,
    commandFor: () => ({ cmd: "", args: [] }),
  },
  children: [],
  paths: [],
};

const jobs = require("../jobs");
const server = require("../server");

async function main() {
  const queued = jobs.createJob({ fullBodyPath: "body.jpg" });
  const listener = server.start(0);
  await new Promise((resolve) => listener.once("listening", resolve));
  assert.equal(global.__runnerStarted, 1, "server.start() must start the serial dispatcher");
  assert.equal(jobs.getJob(queued.id).status, "done", "dispatcher must pick up queued jobs");
  assert.equal(typeof listener.stopRunner, "function", "server.stopRunner must stay available");
  await new Promise((resolve) => listener.close(resolve));
  listener.stopRunner();
  console.log("figurine-auto-start tests PASS");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
