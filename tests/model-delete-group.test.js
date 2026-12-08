"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

async function main() {
  const tmp = path.join(os.tmpdir(), "fig-model-group-" + process.pid);
  process.env.DATA_DIR = path.join(tmp, "data");
  process.env.PLAYGROUND_MODELS = path.join(tmp, "playground");
  process.env.HF_HUB_CACHE = path.join(tmp, "hf");
  fs.rmSync(tmp, { recursive: true, force: true });

  const modelCatalog = require("../model-catalog");
  const presetCatalog = require("../preset-catalog");
  const server = require("../server");
  const presets = presetCatalog.all();
  const catalog = modelCatalog.all();
  const usedBy = (m) => presets.filter((p) => (p.requiredModels || []).some((r) => r.model === m.name)).map((p) => p.id);
  const preset = presets.find((p) => (p.requiredModels || []).some((r) => r.type === "openvino-image") &&
    (p.requiredModels || []).some((r) => catalog.some((m) => m.filename && m.name === r.model && usedBy(m).length > 1)));
  assert.ok(preset, "fixture needs a preset with openvino-image and a shared model");
  // Resolve required models exactly like the server (name+type, then name):
  // the catalog can hold duplicate names under different types (e.g.
  // "checkpoint" vs "checkpoints"), and only the resolved entry is deleted.
  const sharedModel = (preset.requiredModels || [])
    .filter((r) => r.type !== "openvino-image")
    .map((r) => catalog.find((x) => x.name === r.model && x.type === r.type) ||
      catalog.find((x) => x.name === r.model))
    .find((m) => m && m.filename && usedBy(m).length > 1);
  const installed = modelCatalog.installedPath(sharedModel);
  fs.mkdirSync(path.dirname(installed), { recursive: true });
  fs.writeFileSync(installed, "x".repeat(2048));

  const listener = server.start(0);
  try {
    await new Promise((r) => listener.once("listening", r));
    const base = `http://127.0.0.1:${listener.address().port}`;
    const post = (body) => fetch(base + "/api/models/delete", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });

    const unknown = await post({ presetId: "no-such-preset" });
    assert.equal(unknown.status, 404, "unknown preset must be rejected");

    const res = await post({ presetId: preset.id });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.ok(data.skipped.some((s) => /openvino/i.test(s.reason)), "openvino-image must be skipped");
    assert.equal(new Set(data.deleted.map((d) => d.id)).size, data.deleted.length, "ids must be deduped");
    assert.ok(data.deleted.some((d) => d.id === sharedModel.id), "shared model must still be deleted");
    assert.ok(Array.isArray(data.shared[sharedModel.id]) && data.shared[sharedModel.id].length > 1,
      "shared models must report every preset that uses them");

    const events = (await (await fetch(base + "/api/logs")).json()).events;
    assert.ok(events.some((e) => e.type === "model-delete" && e.status === "done"), "deletes must be logged");
    console.log("figurine-model-delete-group tests PASS");
  } finally {
    listener.stopRunner();
    await new Promise((r) => listener.close(r));
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
