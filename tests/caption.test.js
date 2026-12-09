// tests/caption.test.js — image-to-English-prompt caption endpoint
const assert = require("node:assert/strict");
const os = require("node:os");
const path = require("node:path");
const fs = require("node:fs");

const TMP = path.join(os.tmpdir(), "figurine-caption-test-" + process.pid);
process.env.DATA_DIR = path.join(TMP, "data");
process.env.CAPTION_MOCK = "astronaut";
process.env.CAPTION_MODEL_DIR = path.join(TMP, "caption-model");

const server = require("../server");

const PNG_1PX = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nWQAAAAASUVORK5CYII=",
  "base64",
);

function imageForm() {
  const form = new FormData();
  form.append("image", new Blob([PNG_1PX], { type: "image/png" }), "pic.png");
  return form;
}

async function main() {
  const listener = server.start(0);
  await new Promise((resolve) => listener.once("listening", resolve));
  const base = `http://127.0.0.1:${listener.address().port}`;

  // No image uploaded -> 400, and no model run.
  const noFile = await fetch(base + "/api/caption", { method: "POST", body: new FormData() });
  const noFileBody = await noFile.json();
  assert.equal(noFile.status, 400, JSON.stringify(noFileBody));
  assert.ok(noFileBody.error, "400 response carries error text");

  // Mock mode: fixed text, image still required, no model files needed.
  process.env.CAPTION_MOCK = "A fictional astronaut sits inside a small glass figurine.";
  const mocked = await fetch(base + "/api/caption", { method: "POST", body: imageForm() });
  const mockedText = await mocked.text();
  assert.equal(mocked.status, 200, mockedText);
  const mockedBody = JSON.parse(mockedText);
  assert.equal(mockedBody.text, process.env.CAPTION_MOCK);
  assert.ok(Object.prototype.hasOwnProperty.call(mockedBody, "text"), "{text} shape");
  assert.equal(Object.keys(mockedBody).length, 1, "only {text} on success");

  // Caption output is required: empty caption -> 400.
  process.env.CAPTION_MOCK = "";
  const empty = await fetch(base + "/api/caption", { method: "POST", body: imageForm() });
  const emptyBody = await empty.json();
  assert.equal(empty.status, 400, JSON.stringify(emptyBody));
  assert.ok(emptyBody.error, "empty caption carries error text");

  // Model files absent -> 503 {error, missing}; no auto-download, no sidecar.
  delete process.env.CAPTION_MOCK;
  process.env.CAPTION_MODEL_DIR = path.join(TMP, "no-such-caption-model");
  const missing = await fetch(base + "/api/caption", { method: "POST", body: imageForm() });
  const missingText = await missing.text();
  assert.equal(missing.status, 503, missingText);
  const missingBody = JSON.parse(missingText);
  assert.ok(missingBody.error, "503 error message");
  assert.ok(Array.isArray(missingBody.missing), "503 lists missing files");
  assert.ok(missingBody.missing.length > 0, "missing list is non-empty");
  assert.ok(missingBody.missing.some((f) => String(f).includes("model.safetensors") || String(f).includes("config.json")),
    `missing names actual caption model files: ${JSON.stringify(missingBody.missing).slice(0, 300)}`);

  await new Promise((resolve) => listener.close(resolve));
  listener.stopRunner();
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ }
  console.log("figurine-caption tests PASS");
}

main().catch((err) => { console.error(err); process.exit(1); });
