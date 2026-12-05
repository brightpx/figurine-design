const assert = require("node:assert/strict");
const os = require("node:os");
const path = require("node:path");
process.env.DATA_DIR = path.join(os.tmpdir(), "fig-events-" + process.pid);

async function main() {
  const { app } = require("../server");
  const listener = app.listen(0);
  await new Promise((r) => listener.once("listening", r));
  const base = `http://127.0.0.1:${listener.address().port}`;
  await fetch(base + "/api/generate-image", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ presetId: "not-real", prompt: "x" }),
  });
  const res = await fetch(base + "/api/logs");
  assert.equal(res.status, 200, "/api/logs must exist");
  const logs = await res.json();
  assert.ok(logs.some((x) => x.kind === "event" && /unknown preset|not-real/.test(x.message)),
    "rejected requests must become log events even without a job");
  await new Promise((r) => listener.close(r));
  listener.stopRunner();
  console.log("figurine-job-events tests PASS");
}
main().catch((e) => { console.error(e); process.exit(1); });
