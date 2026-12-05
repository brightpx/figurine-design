const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
process.env.DATA_DIR = path.join(os.tmpdir(), "fig-log-api-" + process.pid);

async function main() {
  const dir = path.join(process.env.DATA_DIR, "j1");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "job.json"), JSON.stringify({
    id: "j1", status: "done", preset: "z-image", createdAt: new Date().toISOString(),
  }));
  fs.writeFileSync(path.join(dir, "log.txt"), "job j1\n");

  const { app } = require("../server");
  const listener = app.listen(0);
  await new Promise((r) => listener.once("listening", r));
  const base = `http://127.0.0.1:${listener.address().port}`;

  const r = await fetch(base + "/api/logs");
  const d = await r.json();
  assert.equal(r.status, 200);
  assert.ok(Array.isArray(d.jobs) && Array.isArray(d.events));
  assert.ok(d.jobs.some((j) => j.id === "j1"), "log list must include jobs from job.json");

  const detail = await (await fetch(base + "/api/logs/j1")).json();
  assert.equal(detail.job.id, "j1");
  assert.ok(detail.log.includes("job j1"));

  const old = await fetch(base + "/api/logs/no-such-job");
  assert.equal(old.status, 404);

  const dl = await fetch(base + "/api/logs/j1/download");
  assert.equal(dl.status, 200);
  assert.match(dl.headers.get("content-disposition") || "", /attachment/);

  const noLogDir = path.join(process.env.DATA_DIR, "j2");
  fs.mkdirSync(noLogDir, { recursive: true });
  fs.writeFileSync(path.join(noLogDir, "job.json"), JSON.stringify({ id: "j2", status: "failed", createdAt: new Date().toISOString() }));
  const noLog = await (await fetch(base + "/api/logs/j2")).json();
  assert.equal(noLog.log, "ไม่มี log.txt", "jobs without log.txt must render the fallback note");

  const eventRes = await fetch(base + "/api/logs/event:123:deadbeef");
  assert.equal(eventRes.status, 404);

  await new Promise((r) => listener.close(r));
  console.log("figurine-log-api tests PASS");
}
main().catch((e) => { console.error(e); process.exit(1); });
