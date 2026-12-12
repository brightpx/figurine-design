# Reliability + Batch Plan Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make generation reliable on 16GB XPU (no silent OOM loops, no mystery reloads), make multi-image batches atomic, and add data retention.

**Architecture:** Server stays the source of truth for VRAM/model state (it owns modelCatalog + ComfyUI); clients stay thin (display + user choices). Batch becomes one server job with per-unit progress instead of N chained jobs. All new behavior is gated by failing tests first; each task commits independently.

**Tech Stack:** Node + Express (server.js), ComfyUI local API (comfy.js), vanilla JS pages (public/chat.js, public/assistant.js), VM + fetch-stub tests (node --test style files run via `npm test`).

**Spec:** This conversation (user-approved scope 2026-12-12): items 1–6 as listed in "Task Structure" below; Thai UI copy; local-only Intel Arc XPU; no paid services; quick tunnels stay ephemeral (never hardcode a tunnel URL anywhere).

## Global Constraints

- Every task ends with `npm test` green before commit; never break existing suites.
- Thai user-facing copy, same tone as existing notices.
- Windows paths via `path.join` only; no hardcoded `C:\` or `/tmp` (tests use `os.tmpdir()`).
- No new npm dependencies.
- `COMFY_LOWVRAM` env semantics unchanged (off by default); user toggle from the chat settings panel persists in `data/comfy/lowvram.json`.

## Review Focus

- Offline or dead quick-tunnel must show "disconnected", never a stale URL or a stuck green dot. (Task 1 test pins it.)
- ComfyUI down during a VRAM pre-check must ALLOW the job (unknown ≠ insufficient), never 409. (Task 3 test pins it.)
- Retention pruning must never touch queued/running jobs and always keeps the newest 20 terminal jobs even if old. (Task 4 tests pin it.)
- A 1-image "batch" must take the exact legacy code path (no new endpoint). (Task 5 test pins it.)
- A huge model under low-VRAM mode that still OOMs must surface the 409 alternative list, not a bare failure. (Task 6 test pins it.)

---

### Task 1: In-app tunnel URL + copy + connection dot

**Files:**
- Modify: `public/chat.html` (sidebar footer block)
- Modify: `public/assistant.html` (sidebar footer block)
- Modify: `public/chat.js` (render + poll hookup)
- Modify: `public/assistant.js` (render + 30s heartbeat poller)
- Modify: `public/chat.css`, `public/assistant.css` (bar styles)
- Test: `tests/tunnel-bar.test.js` (new)

**Interfaces:**
- Consumes: existing `GET /api/jobs/queue` pollers (chat `pollQueueOnce`, assistant per-job polls); `navigator.clipboard.writeText` with textarea fallback (same pattern as `copyDraftText`).
- Produces: DOM ids `tunnelBar`, `tunnelLink`, `tunnelCopy`, `tunnelDot` on both pages; dot states via class `is-ok` / `is-dead` on `#tunnelDot`.

- [ ] **Step 1: Write the failing test** — `tests/tunnel-bar.test.js`: boot chat VM with `window.location = {hostname: "abc.trycloudflare.com", origin: "https://abc.trycloudflare.com"}`; assert `#tunnelLink` text contains that origin and `#tunnelDot` starts without `is-dead`; boot with hostname `localhost` and assert the bar shows the "เปิดผ่าน tunnel เพื่อแชร์" hint instead of a link; simulate a failed queue poll and assert `#tunnelDot` gains `is-dead`.
- [ ] **Step 2: Run test to verify it fails** — Run: `node tests/tunnel-bar.test.js`. Expected: FAIL (ids/elements missing).
- [ ] **Step 3: Implement sidebar footer in both HTML files** — static block only; link `href` + text set by JS, never hardcoded.
- [ ] **Step 4: Implement render + hookup in both JS files** — chat: update dot inside existing `pollQueueOnce` finally-block; assistant: new 30s `setInterval` guarded by `document.visibilityState !== "hidden"` (cleared on hide like chat's `pauseQueuePolling`).
- [ ] **Step 5: Run test to verify it passes** — Run: `node tests/tunnel-bar.test.js`. Expected: PASS.
- [ ] **Step 6: Run full suite** — Run: `npm test`. Expected: all PASS.
- [ ] **Step 7: Commit** — `git add public/chat.html public/assistant.html public/chat.js public/assistant.js public/chat.css public/assistant.css tests/tunnel-bar.test.js && git commit -m "feat: in-app tunnel link with copy and connection dot"`

### Task 2: ComfyUI crash watchdog with user-visible degraded state

**Files:**
- Modify: `comfy.js` (counter + window)
- Modify: `server.js` (hook + endpoint)
- Modify: `public/chat.js`, `public/assistant.js`, `public/chat.html`, `public/assistant.html`, `public/chat.css`, `public/assistant.css` (banner)
- Test: `tests/comfy-health.test.js` (new)

**Interfaces:**
- Consumes: existing `withComfyRetry` retry path in `comfy.js generate()`; `jobs.queueStats()`.
- Produces: `comfy.recordCrash() -> void`, `comfy.crashStats() -> {count, windowStart}` (sliding 1h window, module state); `GET /api/comfy/health -> {up, lowVram, crashesLastHour, degraded}` (`degraded = crashesLastHour >= 3`); banner ids `comfyHealth` on both pages with text `ComfyUI ล้มบ่อย (N ครั้ง/ชม.) — งานใหม่อาจช้าหรือล้ม`.

- [ ] **Step 1: Write the failing test** — unit: call `recordCrash()` 3× with injected clock, assert `crashStats().count === 3` and old timestamps outside the window are dropped; server: force 3 crashes via the real retry path with stubbed ComfyUI (require-cache stub like `image-gen.test.js`), assert `GET /api/comfy/health` returns `degraded: true`; client (chat VM): stub `/api/comfy/health` degraded and assert banner visible with the count in text.
- [ ] **Step 2: Run test to verify it fails** — Run: `node tests/comfy-health.test.js`. Expected: FAIL (`recordCrash` not a function).
- [ ] **Step 3: Implement counter in `comfy.js`** — array of epoch-ms timestamps, prune older than 3_600_000 on read; `recordCrash()` pushes `Date.now()`; export both.
- [ ] **Step 4: Hook the retry path + add the endpoint in `server.js`** — call `comfy.recordCrash()` inside the existing `withComfyRetry` onRetry callback in `runImageJob` (the one that already logs "ComfyUI crashed mid-generation"); add `GET /api/comfy/health` after `GET /api/comfy/mode`.
- [ ] **Step 5: Implement banners** — both pages poll the endpoint on their existing visible-timers (chat: inside `pollQueueOnce`; assistant: reuse the Task-1 30s heartbeat to also fetch health); show/hide `#comfyHealth` by `degraded`.
- [ ] **Step 6: Run test to verify it passes** — Run: `node tests/comfy-health.test.js`. Expected: PASS.
- [ ] **Step 7: Run full suite** — Run: `npm test`. Expected: all PASS.
- [ ] **Step 8: Commit** — `git add comfy.js server.js public/chat.js public/assistant.js public/chat.html public/assistant.html public/chat.css public/assistant.css tests/comfy-health.test.js && git commit -m "feat: ComfyUI crash watchdog with degraded banner"`

### Task 3: VRAM pre-check with alternative suggestions (server gate)

**Files:**
- Modify: `server.js` (`estimateVramGB`, `suggestCoolerPresets`, 409 gate in both generate routes)
- Test: extend `tests/assistant-model-guard.test.js` (server section) — no new file; the 409 contract lives there already.

**Interfaces:**
- Consumes: existing `missingModels(preset)` (same file), `presetCatalog.all()`, `modelCatalog` entries with `gb`, `comfy.systemStats()` (devices[0] `torch_vram_free`).
- Produces: `estimateVramGB(preset) -> number` (sum of requiredModels gb + `VRAM_HEADROOM_GB = 4`); `suggestCoolerPresets(presetId, freeGB, limit=3) -> string[]` (same category+mediaType, fully downloaded per `missingModels().missing.length === 0`, estimate <= freeGB, sorted ascending, excludes self); 409 body `{error: "vram-short", needGB, freeGB, suggest: [...]}` on both `POST /api/generate-image` and `POST /api/generate-edit`, checked AFTER the missing-models 409 and BEFORE `comfy.ensure()`; ComfyUI-down/unknown stats must ALLOW (never 409).

- [ ] **Step 1: Write the failing test** — in `tests/assistant-model-guard.test.js` server section: `POST /api/generate-image` with a preset whose estimate exceeds a stubbed tiny free VRAM returns 409 with `suggest` array; same request with stubbed ComfyUI-down returns the legacy path (202 or 503, never 409). (Stub `comfy.systemStats` via require-cache like `image-gen.test.js` does for `ensure`.)
- [ ] **Step 2: Run test to verify it fails** — Run: `node tests/assistant-model-guard.test.js`. Expected: FAIL (no `suggest` field / wrong status).
- [ ] **Step 3: Implement helpers + gate both routes in `server.js`** — exact names/signatures above; keep the existing missing-models 409 order (missing → vram → ensure).
- [ ] **Step 4: Run test to verify it passes** — Run: `node tests/assistant-model-guard.test.js`. Expected: PASS.
- [ ] **Step 5: Run full suite** — Run: `npm test`. Expected: all PASS (especially `image-gen`, `edit-presets-defaults`).
- [ ] **Step 6: Commit** — `git add server.js tests/assistant-model-guard.test.js && git commit -m "feat: VRAM pre-check with cooler-preset suggestions"`

### Task 4: Job output retention + ComfyUI log rotation

**Files:**
- Modify: `jobs.js` (`pruneOldJobs`), `comfy.js` (`shouldRotateComfyLog` + hook in `ensure`), `server.js` (once at start + 24h unref'd interval)
- Test: `tests/job-retention.test.js` (new)

**Interfaces:**
- Consumes: existing `jobs.listJobs()` records (`{id, status, updatedAt|createdAt}`), existing `ROOT`/`comfy.log` path in `comfy.js`, `JOB_RETENTION_DAYS` env (default `7`), `COMFY_LOG_MAX_BYTES` env (default `20_971_520`).
- Produces: `pruneOldJobs({olderThanMs, keepNewest = 20}) -> {removed: string[]}` — deletes only `done`/`failed` job dirs older than the cutoff, always keeps the newest 20 terminal jobs; `shouldRotateComfyLog(path, maxBytes) -> boolean` (pure); rotation keeps `comfy.log.1` (single backup).

- [ ] **Step 1: Write the failing test** — seed temp `DATA_DIR` with old-done (10d), new-done (1d), old-failed (10d), queued, running jobs; assert prune removes exactly the two 10d terminal jobs and keeps the rest; assert newest-20 guard keeps 25 old-done jobs down to 20; assert `shouldRotateComfyLog` true/false around the byte boundary.
- [ ] **Step 2: Run test to verify it fails** — Run: `node tests/job-retention.test.js`. Expected: FAIL (`pruneOldJobs` not a function).
- [ ] **Step 3: Implement `pruneOldJobs` in `jobs.js`** — read dirs via existing `listJobs()`, `fs.rmSync(..., {recursive: true, force: true})` only after status+age checks pass.
- [ ] **Step 4: Implement rotation + wiring** — pure predicate in `comfy.js`, called at the top of `ensure()` before spawning (rename `comfy.log` → `comfy.log.1`, deleting any older `.1`); `server.start()` runs prune once and sets a 24h `setInterval(...).unref()` guarded try/catch.
- [ ] **Step 5: Run test to verify it passes** — Run: `node tests/job-retention.test.js`. Expected: PASS.
- [ ] **Step 6: Run full suite** — Run: `npm test`. Expected: all PASS.
- [ ] **Step 7: Commit** — `git add jobs.js comfy.js server.js tests/job-retention.test.js && git commit -m "feat: prune old job outputs and rotate ComfyUI log"`

### Task 5: Single-prompt multi-image batch (one server job)

**Files:**
- Modify: `server.js` (new `POST /api/generate-batch`, `runBatchJob`, `GET /api/jobs/:id/image?index=`, `POST /api/jobs/:id/retry {index}`)
- Modify: `public/chat.js` (single submit path for `batchTotal > 1`, strip driven by `units[]`, per-unit retry button)
- Test: `tests/chat-batch-single.test.js` (new; require-cache stub for `comfy.generate` resolving per-call images, following `image-gen.test.js`)

**Interfaces:**
- Consumes: existing `buildWorkflow` equivalent via `comfy.generate(preset, opts)` per unit (unchanged signature); existing batch strip/chip DOM (`data-assistant-id`, `data-unit`).
- Produces: `POST /api/generate-batch` multipart fields `images[]` (ordered) + `params` JSON `{presetId, prompt, resolution, steps?, sessionId}` → `201 {id, status: "queued", units: [{index, status: "queued"}]}`; job record gains `units: [{index, status, imageUrl?, error?}]`; `GET /api/jobs/:id/image?index=N` (no index = legacy single); `POST /api/jobs/:id/retry {index}` re-runs exactly one unit and patches that unit only; client sends ONE request when `unitFiles.length > 1` and keeps the exact legacy per-unit chained sends when it equals 1.

- [ ] **Step 1: Write the failing test** — boot chat VM with 3 attached files, submit, assert exactly one POST to `/api/generate-batch` with 3 files in order (and zero POSTs to `/api/generate-image`); server test with stubbed `comfy.generate` resolving `image-0/1/2.png`: assert job `units` length 3 with per-unit imageUrls, `GET .../image?index=1` returns the middle image, `POST .../retry {index:1}` re-runs only unit 1.
- [ ] **Step 2: Run test to verify it fails** — Run: `node tests/chat-batch-single.test.js`. Expected: FAIL (404 on the new route).
- [ ] **Step 3: Implement the server route + `runBatchJob`** — serial per-unit loop calling the same `comfy.generate` + `buildWorkflow` path as single jobs; per-unit progress via the existing `jobs.setStatus(job.id, "running", "รูปที่ i/N ...")` message channel; failed unit aborts the loop with that unit marked `failed` (later units stay `queued`, resumable via retry).
- [ ] **Step 4: Implement the client single-submit path** — `batchTotal > 1` builds one `FormData` (`images[]` + `params` incl. `batchTotal`); exactly-one-image path untouched.
- [ ] **Step 5: Run test to verify it passes** — Run: `node tests/chat-batch-single.test.js`. Expected: PASS.
- [ ] **Step 6: Run full suite** — Run: `npm test`. Expected: all PASS (especially `chat-flow`, `job-events`, `assistant-model-guard`).
- [ ] **Step 7: Commit** — `git add server.js jobs.js public/chat.js tests/chat-batch-single.test.js && git commit -m "feat: single-prompt multi-image batch with per-unit progress"`

### Task 6: Smart picker defaults (fitsNow + VRAM cost)

**Files:**
- Modify: `server.js` (annotate `GET /api/presets` entries), `public/chat.js` (⚠️ display + default pick)
- Test: extend `tests/chat-ui.test.js` (picker asserts) + `tests/comfy-mode.test.js` (server annotation with stubbed stats)

**Interfaces:**
- Consumes: Task 3's `estimateVramGB`; `comfy.systemStats()` free VRAM; existing `downloaded` flag and `presetStrength`/recent-model default logic.
- Produces: `GET /api/presets` entries gain `fitsNow: true | false | null` (null when ComfyUI stats unavailable) and `vramGB` (the estimate); picker rows with `fitsNow === false` show a `⚠️ แรมอาจไม่พอ` suffix and stay selectable; default pick order: user's recent pick first (unchanged), else smallest `vramGB` among downloaded presets with `fitsNow !== false`, else legacy first-usable fallback.

- [ ] **Step 1: Write the failing test** — server: with stubbed stats (free 3GB), assert a 13GB preset entry has `fitsNow: false` + numeric `vramGB`, a small one has `fitsNow: true`, and with stats unavailable both are `null`; client VM: fake `/api/presets` with sizes, assert the ⚠️ suffix appears only on the too-big row and the auto-selected default is the smallest fitting one.
- [ ] **Step 2: Run test to verify it fails** — Run: `node tests/comfy-mode.test.js` (server part) and the chat-ui picker part. Expected: FAIL (no `fitsNow` field).
- [ ] **Step 3: Implement annotation in `server.js`** — compute per entry in the existing `GET /api/presets` mapper; wrap the stats call so any failure yields `null` (never 500s the catalog).
- [ ] **Step 4: Implement picker display + default pick in `public/chat.js`** — suffix only (no disabling); default-pick comparator change only.
- [ ] **Step 5: Run test to verify it passes** — Run the same two files. Expected: PASS.
- [ ] **Step 6: Run full suite** — Run: `npm test`. Expected: all PASS.
- [ ] **Step 7: Commit** — `git add server.js public/chat.js tests/comfy-mode.test.js tests/chat-ui.test.js && git commit -m "feat: picker shows VRAM fit and defaults to fitting presets"`

## Self-Review

1. **Spec coverage:** item 1 (tunnel bar) → Task 1; item 2 (crash watchdog) → Task 2; item 3 (pre-check + suggestions) → Task 3; item 4 (retention + log rotation) → Task 4; item 5 (single-prompt batch) → Task 5; item 6 (smart defaults) → Task 6. All covered.
2. **Step scan:** each test step names exact assertions/commands; code steps give exact signatures and files, no bodies (batch loop described by behavior + existing interfaces). Fixed inline: none needed beyond draft.
3. **Type consistency:** `units[]` shape (`{index, status, imageUrl?, error?}`) defined once in Task 5 and reused by strip/retry steps; `fitsNow: true|false|null` tri-state consistent between Task 6 server/client assertions; `lowVram`/`restarted` shapes match the already-shipped `/api/comfy/mode` contract from commit `de8b205`.
4. **Review Focus:** all five lines map to owning tasks (annotated per line above).
5. **Proportion:** plan states interfaces + assertions only; no function bodies transcribed.
