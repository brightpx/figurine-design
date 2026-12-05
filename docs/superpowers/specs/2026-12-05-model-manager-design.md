# PC Model Manager — Delete Models to Reclaim Disk — Design

## Intent / why

The user wants to reclaim disk space on the PC without losing the ability to download models again. Today the catalog and the download UI exist, but there is no way to delete an installed model file from the web UI; users must manually browse `C:\Users\Public\AI Playground\resources\models\ComfyUI`. This adds a PC page that deletes the **model file only**, keeps the preset tab/catalog entry, and lets the user re-download later with the existing popup.

## Goals

- Add a **Models** page/tab to the PC UI showing every catalog entry with installed state, approximate GB, absolute installed path, and which presets use it.
- Delete one model, or delete all models required by a preset (**group = preset**, e.g. HD Image, Pro 2 Image, Edit By Prompt).
- Deletion removes the real file from the Playground model tree **and its Hugging Face cache blob/snapshot** to actually reclaim disk (hardlinks mean deleting only one path frees ~0 bytes); it does **not** remove the preset, catalog entry, or download button.
- Before deleting, show a confirmation popup with model name(s), total GB, and **both** absolute paths (Playground installed path + HF cache path); a simple OK is enough (no typed confirmation). Warn that the HF cache is shared with AI Playground/other HF tools.
- After deletion, mark the model as “ต้องโหลดใหม่”, clear any persisted download status for that id, and show disk freed.
- Warn when a model is shared by multiple presets, but still allow the delete.

## Non-goals

- No deletion of preset tabs, workflow JSON, or the catalog entry itself.
- No deletion of generated images/STL/log files — that is a separate concern.
- No cloud operation; no new npm dependency.
- No change to mobile chat UI.

## Anti-goals

- Path traversal / deleting arbitrary files: only paths derived from `model-catalog.json` ids are allowed.
- Deleting `openvino-image` pseudo-entries (no real file) — skip them with a note.
- Silently deleting a file shared by other presets without showing the dependency warning.

## Constraints

- `model-catalog.js` computes installed path as `PLAYGROUND_MODELS/<type>/<owner---repo>/<filename>`.
- `model-downloads.js` persists status in `data/model-downloads/*.json`.
- Existing UI at `public/index.html` has tab bars and model download buttons; reuse those patterns.
- Windows paths, Express 5, Node CommonJS.

## Decisions made by the human partner

- Delete the real model file to reclaim disk; keep the tab/preset so it can be downloaded again.
- Group deletions by **preset**.
- Confirm with a popup showing name + size + path, then OK (no typed phrase).

## Builder calls (recorded explicitly)

- New API: `POST /api/models/delete` accepts `{id}` or `{presetId}`, resolves ids only from the catalog, deletes with `fs.rmSync`, returns `{deleted: [{id,name,gb,path}], skipped: [...], freedBytes, freeBefore, freeAfter}`.
- Never derive a filesystem path from user input directly — only from `modelCatalog.get(id).localPath`.
- Delete persisted download state for deleted ids (call `downloads.forget(id)`; add that function if absent). Re-download fetches fresh from Hugging Face because both the installed file and cache blob are gone.
- Cache deletion ruling: also remove the HF cache snapshot/blob returned by `modelCatalog.cacheFile(entry)`; count freed bytes once even when the installed file was a hardlink to it. This affects shared HF cache users — the confirmation must say so.
- The UI shows `usedBy` presets computed from `preset-catalog.json` `requiredModels` and flags `shared: true` when more than one preset uses the file.
- Group delete deduplicates ids shared across multiple requiredModels and skips `openvino-image` (no file).
- Disk free is read via `fs.statfsSync` where available, else omitted.
- Models page lives in the existing `public/index.html`, not a new HTML file.
- Deletion is irreversible; no recycle bin.

## Parts of the implementation

1. **Catalog helpers** — `model-catalog.js` may need an `entryById` lookup (exists as `get`) and a used-by map built in the API.
2. **Delete API + state reset** — `server.js` endpoint, `model-downloads.js` `forget(id)`; path safety and skipped reasons.
3. **PC Models UI** — table with status/GB/path/usedBy, single delete button, preset group selector + delete group button, confirmation modal listing targets and total GB, result toast with freed disk.
4. **Tests** — delete API RED/GREEN, path-traversal rejection, shared-model warning, preset group dedupe, PC UI syntax/strings, full suite.

## Left to the human partner

Nothing blocking.

## Left to the builder

Exact CSS, modal markup, and how to surface the new tab alongside existing preset tabs are builder decisions.
