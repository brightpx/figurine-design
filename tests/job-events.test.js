const assert = require("node:assert/strict");
const fs = require("node:fs");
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
  assert.ok(logs.events.some((x) => x.kind === "event" && /unknown preset|not-real/.test(x.message)),
    "rejected requests must become log events even without a job");

  const huge = "z".repeat(5000);
  await fetch(base + "/api/models/download", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: huge }),
  });
  const after = await (await fetch(base + "/api/logs")).json();
  const event = after.events.find((x) => x.type === "model-download" && x.modelId === huge);
  assert.ok(event, "huge model id must still record an event");
  assert.ok(String(event.message).length <= 2000, "event messages must be capped at 2000 chars");
  assert.ok(/record\.message = record\.message\.slice\(0, 2000\)/.test(fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8")),
    "recordEvent must cap message after spreading extra");
  await new Promise((r) => listener.close(r));
  console.log("figurine-job-events tests PASS");
}
main().catch((e) => { console.error(e); process.exit(1); });
