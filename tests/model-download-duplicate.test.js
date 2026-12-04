// tests/model-download-duplicate.test.js — a duplicate downloader must not flip status
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const EventEmitter = require("node:events");

process.env.DATA_DIR = path.join(os.tmpdir(), "fig-dl-dup-" + process.pid);
fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true });

const cp = require("node:child_process");
let spawnCount = 0;
cp.spawn = () => {
  spawnCount++;
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  process.nextTick(() => child.emit("close", 3)); // exit code 3 = another session owns the lock
  return child;
};

const ROOT = path.join(__dirname, "..");
const modelCatalog = require("../model-catalog");
const server = require("../server");
const downloads = require("../model-downloads");
const notInstalled = modelCatalog.list().find((m) => !m.installed);
assert.ok(notInstalled, "catalog must have at least one model that is not installed yet");
const model = notInstalled;

async function main() {
  downloads.start(model.id, { name: model.name, repoId: model.repoId, filename: model.filename, localPath: model.localPath });
  const listener = server.start(0);
  await new Promise((resolve) => listener.once("listening", resolve));
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(spawnCount, 1, "resumeDownloads must try to start one downloader");
  assert.equal(downloads.get(model.id).status, "running", "exit code 3 must leave status untouched");

  const res = await fetch(`http://127.0.0.1:${listener.address().port}/api/models/download`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: model.id }),
  });
  assert.equal(res.status, 202);

  await new Promise((resolve) => listener.close(resolve));
  listener.stopRunner();
  fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true });
  console.log("figurine-model-download-duplicate tests PASS");
}

main().catch((err) => { console.error(err); process.exit(1); });
