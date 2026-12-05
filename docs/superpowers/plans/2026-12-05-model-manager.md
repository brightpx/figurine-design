# PC Model Manager — Delete Models Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a Models tab to the PC page that lists every catalog model with installed state and disk usage, and deletes the real installed file plus its Hugging Face cache (single model or all models of a preset) after a confirmation popup.

**Architecture:** Reuse `modelCatalog.list()` for installed state and paths, add a catalog helper that exposes both the HF snapshot link and the resolved blob, add `downloads.forget(id)` so a deleted model can be downloaded again, and add one `POST /api/models/delete` endpoint that accepts either `{id}` or `{presetId}`. The UI mirrors the existing Log tab pattern: a tab button, a panel, a confirmation modal, and a result toast, all rendered with `textContent`.

**Tech Stack:** Node/CommonJS, Express 5, existing `model-catalog.json` / `preset-catalog.json`, static HTML/CSS/vanilla JS, no new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-05-model-manager-design.md`

## Global Constraints

- Delete the real installed model file **and** its HF cache blob/snapshot — deleting only one side of a hardlink frees ~0 bytes.
- Never derive a filesystem path from user input: resolve every target from `modelCatalog.get(id)` / catalog-owned paths only.
- Do **not** delete preset tabs, workflow JSON, catalog entries, generated images, STLs, or `log.txt`.
- Skip `openvino-image` pseudo-entries (`filename: ""`, `gb: 0`) with a `skipped` reason.
- Deletion is irreversible, no recycle bin; confirm with a popup showing name(s), total GB and both absolute paths; plain OK, no typed phrase.
- Warn when a model is used by more than one preset, but still allow the delete.
- After delete: clear persisted download status with `downloads.forget(id)` so the existing popup offers a fresh download.
- Count freed bytes once per physical file even when the installed path and cache blob are hardlinks (dedupe by `dev + ino`).
- Public Quick tunnel has no auth by design; `/api/models/delete` is reachable by anyone with the link — document this in README.
- No change to mobile chat UI or endpoints; no new npm dependency; Windows paths.

## Review Focus

- **Installed file is a hardlink to the HF cache blob** → both paths are removed and freed bytes are counted once — pinned in Task 1 test.
- **Traversal id like `../../evil`** → rejected as unknown model, nothing outside the catalog tree is touched — pinned in Task 1 test.
- **`openvino-image` requiredModel in a preset group** → reported in `skipped`, not deleted, not counted — pinned in Task 2 test.
- **Preset group where two presets share one model id** → deduped, reported as shared, still deletable — pinned in Task 2 and Task 3 tests.
- **Deleted id had a persisted `done` download status** → `GET /api/models/<id>/status` returns 404 afterwards — pinned in Task 1 test.
- **HF cache is absent but installed file exists** → installed file is deleted, response reports a skipped cache, no 500 — pinned in Task 1 test.

---

### Task 1: Cache paths, download-state forget, single-model delete API

**Files:**
- Modify: `model-catalog.js:25-40`
- Modify: `model-downloads.js:77`
- Modify: `server.js:556-564` (insert delete route after this block)
- Test: `tests/model-delete-api.test.js`

**Interfaces:**
- Consumes: `modelCatalog.get(id)`, `modelCatalog.list()`, `modelCatalog.installedPath(entry)` (`model-catalog.js:63-67`), `modelCatalog.cacheDir(entry)` (`:25-27`), `downloads.get(id)`, `server.start(port)`.
- Produces:
  - `modelCatalog.cachePaths(entry) -> { blob: string|null, snapshot: string|null }` — `blob` is the existing `cacheFile(entry)` result; `snapshot` is the `snapshots/<hash>/<filename>` link before `realpathSync`.
  - `downloads.forget(id) -> void` — removes in-memory state and its persisted JSON file; never throws.
  - `POST /api/models/delete` with `{id}` → `200 {deleted:[{id,name,gb,path,cachePaths:[]}], skipped:[], freedBytes, freeBefore, freeAfter}`; `404 {error:"unknown model id"}` when the id is not in the catalog.

- [x] **Step 1: Write the failing test** (`tests/model-delete-api.test.js`)

```js
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const tmp = path.join(os.tmpdir(), "fig-model-delete-" + process.pid);
process.env.DATA_DIR = path.join(tmp, "data");
process.env.PLAYGROUND_MODELS = path.join(tmp, "playground");
process.env.HF_HUB_CACHE = path.join(tmp, "hf");
fs.rmSync(tmp, { recursive: true, force: true });

const modelCatalog = require("../model-catalog");
const downloads = require("../model-downloads");
const server = require("../server");
const entry = modelCatalog.all().find((m) => m.filename && m.gb > 0);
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
await new Promise((r) => listener.once("listening", r));
const base = `http://127.0.0.1:${listener.address().port}`;

async function main() {
  const traversal = await fetch(base + "/api/models/delete", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: "../../evil" }),
  });
  assert.equal(traversal.status, 404, "unknown ids must be rejected");
  assert.ok(fs.existsSync(installed), "rejected delete must leave files intact");

  const res = await fetch(base + "/api/models/delete", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: entry.id }),
  });
  const data = await res.json();
  assert.equal(res.status, 200);
  assert.equal(data.deleted.length, 1);
  assert.ok(data.deleted[0].path === installed);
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
  const second = await (await fetch(base + "/api/models/delete", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: entry.id }),
  })).json();
  assert.equal(second.deleted.length, 1);
  assert.ok(second.skipped.some((s) => /cache/i.test(s.reason)), "missing cache must be reported as skipped");

  listener.stopRunner();
  await new Promise((r) => listener.close(r));
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
```

- [x] **Step 2: Run test to verify it fails**

Run: `node tests/model-delete-api.test.js`
Expected: FAIL — `cachePaths`/`forget` undefined and no delete route (404).

- [x] **Step 3: Implement catalog helper, forget and single delete**

In `model-catalog.js`, add `snapshotPath(entry)` returning the `snapshots/<hash>/<filename>` path or `null`, and export `cachePaths(entry) -> {blob, snapshot}` where `blob` reuses `cacheFile(entry)`. In `model-downloads.js`, add `forget(id)`: `delete load()[id]`, `fs.rmSync(file(id), {force:true})` inside try/catch, export it. In `server.js`, add `POST /api/models/delete`: accept only `id` or `presetId` in the body (no other path input), reject with 404 when the catalog lookup fails, resolve `entry.localPath` and `cachePaths(entry)`, count unique `dev+ino` via `fs.statSync`, delete with `fs.rmSync(..., {force:true})`, skip pseudo entries with `filename: ""`, call `recordEvent("model-delete", ..., {modelId:id, status:"done"})` on success and `recordEvent("model-delete", error, {modelId:id})` on failure, and include `freeBefore`/`freeAfter` from `fs.statfsSync` when available.

- [x] **Step 4: Run test to verify it passes**

Run: `node tests/model-delete-api.test.js && node tests/model-catalog.test.js && node tests/model-download-resume.test.js`
Expected: PASS.

- [x] **Step 5: Commit**

`git add model-catalog.js model-downloads.js server.js tests/model-delete-api.test.js && git commit -m "feat: add model delete API with HF cache cleanup"`

---

### Task 2: Preset-group deletion, dedupe and shared-model report

**Files:**
- Modify: `server.js:475-492`, `server.js` delete route from Task 1
- Test: `tests/model-delete-group.test.js`

**Interfaces:**
- Consumes: `missingModels(preset)`'s matching rule (`:483-484`), `POST /api/models/delete` from Task 1, `presetCatalog.get(id)`.
- Produces: `POST {presetId}` returns the same response shape plus `shared: {<id>: [presetId, ...]}` for ids used by more than one preset; `skipped` contains `{id, name, reason}` entries.

- [x] **Step 1: Write the failing test** (`tests/model-delete-group.test.js`)

```js
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const tmp = path.join(os.tmpdir(), "fig-model-group-" + process.pid);
process.env.DATA_DIR = path.join(tmp, "data");
process.env.PLAYGROUND_MODELS = path.join(tmp, "playground");
process.env.HF_HUB_CACHE = path.join(tmp, "hf");
fs.rmSync(tmp, { recursive: true, force: true });

const modelCatalog = require("../model-catalog");
const presetCatalog = require("../preset-catalog");
const server = require("../server");
const presets = presetCatalog.all();
const sharedModel = modelCatalog.all().find((m) => {
  const used = presets.filter((p) => (p.requiredModels || []).some((r) => r.model === m.name));
  return m.filename && used.length > 1;
});
assert.ok(sharedModel, "fixture needs a model shared by multiple presets");
const installed = modelCatalog.installedPath(sharedModel);
fs.mkdirSync(path.dirname(installed), { recursive: true });
fs.writeFileSync(installed, "x".repeat(2048));

const listener = server.start(0);
await new Promise((r) => listener.once("listening", r));
const base = `http://127.0.0.1:${listener.address().port}`;

async function main() {
  const unknown = await fetch(base + "/api/models/delete", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ presetId: "no-such-preset" }),
  });
  assert.equal(unknown.status, 404);

  const preset = presets.find((p) => (p.requiredModels || []).some((r) => r.model === sharedModel.name) &&
    (p.requiredModels || []).some((r) => r.type === "openvino-image"));
  assert.ok(preset, "fixture needs a preset with an openvino-image requirement");
  const res = await fetch(base + "/api/models/delete", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ presetId: preset.id }),
  });
  const data = await res.json();
  assert.equal(res.status, 200);
  assert.ok(data.skipped.some((s) => /openvino/i.test(s.reason)), "openvino-image must be skipped");
  assert.equal(new Set(data.deleted.map((d) => d.id)).size, data.deleted.length, "ids must be deduped");
  assert.ok(data.deleted.some((d) => d.id === sharedModel.id));
  assert.ok(Array.isArray(data.shared[sharedModel.id]) && data.shared[sharedModel.id].length > 1,
    "shared models must report every preset that uses them");

  const events = (await (await fetch(base + "/api/logs")).json()).events;
  assert.ok(events.some((e) => e.type === "model-delete" && e.status === "done"), "deletes must be logged");

  listener.stopRunner();
  await new Promise((r) => listener.close(r));
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
```

- [x] **Step 2: Run test to verify it fails**

Run: `node tests/model-delete-group.test.js`
Expected: FAIL — response has no `shared`/`skipped` for a preset group.

- [x] **Step 3: Implement preset resolution and shared map**

Extract `presetModelIds(preset)` in `server.js` from `missingModels` (`:479-485`): same `type === "openvino-image"` skip and the same name+type then name-only lookup, returning `{ids, skipped}`. In the delete route, when `presetId` is present, call `presetCatalog.get(presetId)` (404 if missing), then `presetModelIds`; dedupe ids. Build `shared` by scanning every preset's `requiredModels` and mapping each matched `m.id` to the list of preset ids, including only arrays with length > 1. Delete each resolved id, accumulate `deleted`/`skipped`, and record one `model-delete` event with `{presetId, status:"done"}`.

- [x] **Step 4: Run test to verify it passes**

Run: `node tests/model-delete-group.test.js && node tests/model-delete-api.test.js && node tests/preset-catalog.test.js`
Expected: PASS.

- [x] **Step 5: Commit**

`git add server.js tests/model-delete-group.test.js && git commit -m "feat: delete all models required by a preset"`

---

### Task 3: PC Models tab, confirmation modal and result toast

**Files:**
- Modify: `public/index.html:93-126` (tabs/modals), `:1423-1453` (activate functions), `:1507-1521` (tab creation/bootstrap)
- Test: `tests/model-manager-ui.test.js`

**Interfaces:**
- Consumes: `GET /api/models` → `{models, root}`, `GET /api/presets` → `{presets}`, `POST /api/models/delete` from Tasks 1–2.
- Produces: `modelsTab` button (`dataset.modelsTab = "true"`), `#modelsPanel`, `activateModels()`, `loadModelsPanel()`, `renderModelsTable()`, `openDeleteModal(targets, label)`, `confirmDelete()`, `#modelDeleteResult` toast.

- [x] **Step 1: Write the failing test** (`tests/model-manager-ui.test.js`)

```js
const assert = require("node:assert/strict");
const fs = require("node:fs");
const html = fs.readFileSync("public/index.html", "utf8");
const scripts = [...html.matchAll(/<script(?![^>]*type="importmap")(?![^>]*type="module")[^>]*>([\s\S]*?)<\/script>/g)];
for (const s of scripts) new Function(s[1]);
const js = scripts.map((s) => s[1]).join("\n");

assert.ok(html.includes('id="modelsPanel"') && js.includes('dataset.modelsTab = "true"'),
  "Models must be its own tab like Log");
assert.ok(js.includes("function activateModels()") && js.includes("function loadModelsPanel()"));
assert.ok(js.includes('id="deleteModelsModal"') && js.includes('id="deleteModelsSummary"'));
assert.ok(js.includes("/api/models/delete") && js.includes("freedBytes"),
  "delete result must show reclaimed disk");
assert.ok(js.includes("usedBy") && js.includes("shared"),
  "shared models must be flagged in the table and modal");
assert.ok(js.includes("modelMissingSummary") && js.includes("HF"),
  "confirmation must warn that the HF cache is shared");
assert.ok(js.includes("textContent"), "model names and paths must never use innerHTML");
```

- [x] **Step 2: Run test to verify it fails**

Run: `node tests/model-manager-ui.test.js`
Expected: FAIL — no Models panel or tab.

- [x] **Step 3: Implement the tab and modal**

Add a `#modelsPanel` next to `#logPanel` containing a table (name, GB, installed state, absolute install path, used-by presets, per-row delete button), a preset `<select id="modelPresetSelect">` plus `#deletePresetModels`, and a `#modelDeleteResult` toast. Add `#deleteModelsModal` with `#deleteModelsList`, `#deleteModelsSummary`, `#confirmDeleteModels` and `#cancelDeleteModels`. In `loadAll()`, append a Models tab button with `dataset.modelsTab = "true"` after the Log tab; `activateModels()` mirrors `activateLog()` (deactivate other tabs/panels, show Models panel, call `loadModelsPanel()`). Compute `usedBy` in JS from `GET /api/presets` `requiredModels` matched to each model by `model === m.name` and `type === m.type`; flag `shared` when more than one preset matches. `openDeleteModal` shows every target's name, GB and both paths (installed + HF cache when present) with a shared-cache warning; `confirmDelete()` POSTs `{id}` or `{presetId}`, then refetches `/api/models`, re-renders, and shows freed GB from `freedBytes`. Render all values with `textContent`; disable buttons while a request is in flight.

- [x] **Step 4: Run test to verify it passes**

Run: `node tests/model-manager-ui.test.js && node tests/figurine-ui.test.js && node tests/pc-log-ui.test.js`
Expected: PASS.

- [x] **Step 5: Commit**

`git add public/index.html tests/model-manager-ui.test.js && git commit -m "feat: add PC Models tab with delete confirmation"`

---

### Task 4: Documentation, test wiring and final verification

**Files:**
- Modify: `README.md:12`, `tests/cloudflare-doc.test.js:8`, `package.json:8`
- No new code.

- [x] **Step 1: Update README warning**

Append to the existing public-tunnel warning: `/api/models/delete` is reachable through the same link and permanently deletes model files and HF cache; anyone with the link can do it. Add `"/api/models/delete"` to the assertions in `tests/cloudflare-doc.test.js`.

- [x] **Step 2: Wire the two new tests into `npm test`**

Append `node tests/model-delete-api.test.js && node tests/model-delete-group.test.js && node tests/model-manager-ui.test.js` to the `test` script in `package.json:8`.

- [x] **Step 3: Run the full suite**

Run: `npm test`
Expected: exit 0.

- [x] **Step 4: Browser check**

Start server on port 3002, open PC `/`, click the Models tab, confirm rows show installed grid / GB / used-by, click one row's delete button, confirm the modal lists both paths and the shared warning, cancel once, then delete a throwaway model in a temp `PLAYGROUND_MODELS` fixture and confirm the toast shows freed GB and the row changes to “ต้องโหลดใหม่”. Also confirm clicking the Models tab does not break preset tabs or the Log tab.

- [x] **Step 5: Commit**

`git add README.md tests/cloudflare-doc.test.js package.json && git commit -m "docs: warn about public model-delete endpoint and wire tests"`

---

### Task 5: Qwen-Image-2.1 enablement

Handled in a separate plan: `docs/superpowers/plans/2026-12-05-qwen-image.md`. It is deliberately not folded into this plan because it changes the ComfyUI runtime rather than the model catalog UI.
