"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

async function main() {
  const tmp = path.join(os.tmpdir(), "fig-model-delete-" + process.pid);
  process.env.DATA_DIR = path.join(tmp, "data");
  process.env.PLAYGROUND_MODELS = path.join(tmp, "playground");
  process.env.HF_HUB_CACHE = path.join(tmp, "hf");
  fs.rmSync(tmp, { recursive: true, force: true });

  const modelCatalog = require("../model-catalog");
  const downloads = require("../model-downloads");
  const server = require("../server");
  const entry = modelCatalog.all().find((m) => m.filename && m.gb > 0);
  assert.ok(entry, "fixture needs a downloadable model");
  const installed = modelCatalog.installedPath(entry);
  const repoDir = "models--" + entry.repoId.replace(/\//g, "--");
  const blob = path.join(process.env.HF_HUB_CACHE, repoDir, "blobs", "abc123");
  fs.mkdirSync(path.dirname(blob), { recursive: true });
  fs.writeFileSync(blob, "model bytes".repeat(100));
  // All three paths are hardlinks to one physical file: freed bytes must be counted once.
  fs.mkdirSync(path.dirname(installed), { recursive: true });
  fs.linkSync(blob, installed);
  const snapFile = path.join(process.env.HF_HUB_CACHE, repoDir, "snapshots", "rev1", entry.filename);
  fs.mkdirSync(path.dirname(snapFile), { recursive: true });
  fs.linkSync(blob, snapFile);

  downloads.start(entry.id, { name: entry.name });
  downloads.done(entry.id, true); // avoid resumeDownloads() spawning a real download in this test
  const listener = server.start(0);
  try {
    await new Promise((r) => listener.once("listening", r));
    const base = `http://127.0.0.1:${listener.address().port}`;
    const post = (body) => fetch(base + "/api/models/delete", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });

    const traversal = await post({ id: "../../evil" });
    assert.equal(traversal.status, 404, "unknown ids must be rejected");
    assert.ok(fs.existsSync(installed), "rejected delete must leave files intact");

    const res = await post({ id: entry.id });
    assert.equal(res.status, 200, "delete route must exist");
    const data = await res.json();
    assert.equal(data.deleted.length, 1);
    assert.equal(data.deleted[0].path, installed, "response must name the catalog-owned path");
    assert.ok(!fs.existsSync(installed), "installed file must be gone");
    assert.ok(!fs.existsSync(blob), "HF blob must be gone");
    assert.ok(!fs.existsSync(snapFile), "HF snapshot must be gone");
    const oneCopy = "model bytes".repeat(100).length;
    assert.ok(data.freedBytes >= oneCopy && data.freedBytes < oneCopy * 2,
      "hardlinked copies must be counted once");
    assert.equal((await fetch(base + "/api/models/" + encodeURIComponent(entry.id) + "/status")).status, 404,
      "persisted download status must be forgotten");
    assert.equal(typeof data.freeBefore, "number");
    assert.equal(typeof data.freeAfter, "number");

    // Absent cache must not break deletion of the installed file.
    fs.mkdirSync(path.dirname(installed), { recursive: true });
    fs.writeFileSync(installed, "again");
    const secondRes = await post({ id: entry.id });
    assert.equal(secondRes.status, 200);
    const second = await secondRes.json();
    assert.equal(second.deleted.length, 1);
    assert.ok(second.skipped.some((s) => /cache/i.test(s.reason)), "missing cache must be reported as skipped");

    // A target that cannot be removed must not be reported as deleted or have its status forgotten.
    fs.mkdirSync(installed, { recursive: true });
    fs.writeFileSync(path.join(installed, "keep.txt"), "locked");
    downloads.start(entry.id, { name: entry.name });
    downloads.done(entry.id, true);
    const lockedRes = await post({ id: entry.id });
    const locked = await lockedRes.json();
    assert.equal(lockedRes.status, 200);
    assert.equal(locked.deleted.length, 0, "failed removal must not be claimed as deleted");
    assert.ok(locked.skipped.some((s) => /ลบไม่ได้/.test(s.reason)), "failed removal must be reported");
    assert.ok(fs.existsSync(installed), "the surviving file must stay on disk");
    assert.equal((await fetch(base + "/api/models/" + encodeURIComponent(entry.id) + "/status")).status, 200,
      "download status must survive a failed removal");
    fs.rmSync(installed, { recursive: true, force: true });
    console.log("figurine-model-delete-api tests PASS");
  } finally {
    listener.stopRunner();
    await new Promise((r) => listener.close(r));
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
