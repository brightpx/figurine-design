# Qwen Outfit-Reference Edit Preset Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A new runnable edit preset that takes TWO uploaded images — the person photo to edit (image 1) and an outfit reference, either a garment-only photo or a photo of someone else wearing the outfit (image 2) — and generates the person wearing that outfit.

**Architecture:** New preset `qwen-image-21-outfit-edit` cloned from the proven-working Lightning edit preset (`qwen-image-21-edit`, 4-step, verified good output on this box 2026-12-13), plus a second `LoadImage` node feeding `images.image_2` of the same `TextEncodeQwenImage21` node. Server accepts the second file on a new `refImage` multipart field and forwards it as `opts.refImage`. Chat routes exactly-2 attachments on this preset to one single edit job (not the batch fan-out); assistant gains a second attach slot using the same endpoint.

**Tech Stack:** Node.js + Express (`server.js`), ComfyUI `TextEncodeQwenImage21` (autogrow `images.image_1…image_16`), vanilla-JS chat (`public/chat.js`) and assistant (`public/assistant.js`) pages, `node:assert/strict` VM + endpoint tests.

**Spec:** No separate spec doc — the spec is the user conversation (Thai) on 2026-12-13. Decisions locked below; executors treat this plan + conversation as the spec.

## Decisions (locked, from user + investigation)

- D1: Base = Lightning `qwen-image-21-edit` (4-step distilled, user-verified good output on this box), NOT bf16 (Qwen-Image-2.1 reference path fries output on this box at any denoise — verified across 9 probes) and NOT kontext (washed out under partial denoise; needs its own fix).
- D2: KSampler keeps zeros start (exactly like the working Lightning preset). No VAEEncode start node — the 2026-12-12 VAE-start experiment was inconclusive and reverted; do not reintroduce it here.
- D3: denoise stays workflow default 1.0 for this preset (never force a default; distilled runs its design point).
- D4: image1 = person photo to edit, image2 = outfit reference (garment-only OR worn-by-other — the VLM handles both, no auto-detection; prompt convention below).
- D5: Prompt convention (Thai UI copy): user instruction + reference is described by the model itself; client sends the user text unchanged plus the suffix ` <image1> <image2>`? No — resolved: NO token suffix (buildWorkflow injects plain prompt for TextEncodeQwenImage21, same as the sibling edit presets; see comfy.js `TextEncodeQwenImage21` branch).
- D6: Routing rule (chat): on a dual-reference preset (`consumesTwoImages`, see Task 1), exactly 2 attached images → ONE `POST /api/generate-edit` with `fullBody` + `refImage`. Exactly 1 → legacy single-image path (unchanged). 3+ → first two used as dual + Thai notice naming the cap.
- D7: Assistant gets a second attach slot (Task 4); until then chat-only would strand assistant users, so both pages ship in this plan.

## Global Constraints (amended 2026-12-13 by controller ruling — user: full suite too slow)

- Per-task verification: covering test file(s) only (must be green + pristine output before every commit). The single FULL `npm test` runs once before the final whole-branch review (must be green before merge), not per task.
- [Rest unchanged below.]

- Thai user-facing copy, same tone as existing notices (`สลับเป็น…`, `แนบได้สูงสุด…`).
- No new npm dependencies.
- Windows paths via `path.join` only; never hardcode separators.
- TDD with failing test first; `npm test` green before every commit (note: suite is long — run it in two halves like `npm test` chain order if the 1800s tool timeout hits: head half through `chat-ui.test.js`, tail half from `job-log.test.js`).
- Test servers on random ports (`server.start(0)` + temp `DATA_DIR`); never touch the production :3000 server.
- Reviewer/verifier subagents must use `opencode-go/muse-spark-1.3-contributor`.
- Do NOT merge/push without explicit user approval. Commit per task on the branch.

## Review Focus

1. User attaches 3+ images on the dual preset → only first two used + Thai notice shown (not silently dropped, not batched).
2. User attaches exactly 1 image on the dual preset → legacy single-image edit still works, no refImage sent, job succeeds.
3. Second file is not an image (or >15MB) → rejected with the same Thai + cap messages as the first slot, no job created.
4. Assistant sends with only the second slot filled (first empty) → treated as no image (plain chat), never a half-wired edit job.
5. Square 1024x1024 person photo on this preset → the 64x64 steering (`qwenSafeResolution`, server.js) still applies using the *person* (first) image dims, never the ref dims.

## Task 1: Preset JSON + catalog entry + audit pins

**Files:**
- Modify: `preset-catalog.json` (clone `qwen-image-21-edit` block → new id; add 2nd LoadImage node id `13`, wire `images.image_2: ["13", 0]`)
- Modify: `tests/edit-presets-defaults.test.js` (SUPPORTED entry + aspect/budget asserts)

**Interfaces:**
- Consumes: nothing (first task).
- Produces: preset id `qwen-image-21-outfit-edit` (`{ id: string, category: "edit-images", mediaType: "image", requiredModels: <same 4 as qwen-image-21-edit>, uploadImage: true, supported: true }`); workflow contains `TextEncodeQwenImage21` with `images.image_1: ["6", 0]`, `images.image_2: ["13", 0]`, KSampler `latent_image: ["5", 2]`, denoise 1, steps 4, cfg 1.

- [ ] **Step 1: Write the failing test.** Extend `SUPPORTED` with the new id: `requiredNodes` `["UNETLoader", "CLIPLoader", "VAELoader", "LoraLoaderModelOnly", "TextEncodeQwenImage21", "QwenImage21Cache", "KSampler", "VAEDecode", "LoadImage", "SaveImage"]`, plus assert `ofType(wf, "LoadImage").length >= 2` and `ofType(wf, "TextEncodeQwenImage21")[0].inputs["images.image_2"]` deep-equals `["13", 0]`.
- [ ] **Step 2: Run test to verify it fails.** Run: `node tests/edit-presets-defaults.test.js`. Expected: FAIL `qwen-image-21-outfit-edit: preset must exist`.
- [ ] **Step 3: Implement.** Clone the `qwen-image-21-edit` JSON block in `preset-catalog.json` to id `qwen-image-21-outfit-edit`, name `"Outfit Edit (Qwen Lightning)"`, add node `"13": { class_type: "LoadImage", inputs: { image: "" }, _meta: { title: "Load Reference Image" } }`, keep every other node byte-identical.
- [ ] **Step 4: Run test to verify it passes.** Run: `node tests/edit-presets-defaults.test.js`. Expected: PASS (full file).
- [ ] **Step 5: Commit.** `git add preset-catalog.json tests/edit-presets-defaults.test.js && git commit -m "feat: qwen outfit-edit preset with dual image inputs"`

## Task 2: Server second-image plumbing

**Files:**
- Modify: `server.js` (`/api/generate-edit` fields, `buildWorkflow` caller `comfy.js` if needed — prefer no comfy.js change, see below)
- Modify: `tests/edit-denoise-default.test.js` (or new `tests/edit-outfit-ref.test.js` — prefer new file, the denoise file owns other behavior)

**Interfaces:**
- Consumes: preset `qwen-image-21-outfit-edit` from Task 1.
- Produces: `POST /api/generate-edit` accepts `refImage` file field; staged as `edit-*-refimage.<ext>` in the ComfyUI input dir; `job.params.refImage` set; `comfy.generate` receives `opts.refImage`; `GET /api/jobs/:id/source` unchanged (serves the *first* source).

- [ ] **Step 1: Write the failing test.** New file `tests/edit-outfit-ref.test.js`: stub catalog (outfit-edit models installed) + stub comfy.generate capturing opts; POST multipart `fullBody` + `refImage` (two distinct PNG bytes) + `params.presetId`; assert 202; `waitForDone` → done; assert `genCalls[0].opts.refImage` is a string ending `.png` and differs from `opts.inputImage`; GET the staged file? assert `opts.refImage !== opts.inputImage`. Missing refImage → 202 and `opts.refImage` undefined (single-image path unchanged).
- [ ] **Step 2: Run test to verify it fails.** Run: `node tests/edit-outfit-ref.test.js`. Expected: FAIL (no `refImage` field accepted / `opts.refImage` undefined).
- [ ] **Step 3: Implement.** In `server.js` `/api/generate-edit`: accept `req.files.refImage[0]` alongside `fullBody` (extend the `upload.fields` list); stage it next to `inputName` as `safeName("edit", "refimage" + ext)`; pass `refImage: refName` through `params` into `jobs.createJob` (only when present); `runImageJob` already spreads `...params` into `comfy.generate`, so `opts.refImage` flows with zero `comfy.js` changes; in `comfy.buildWorkflow`, map `opts.refImage` onto the second non-mask `LoadImage` node (the one whose `_meta.title` matches /reference/i, else the second LoadImage overall) `inputs.image = String(opts.refImage)` — this one `comfy.js` hunk is allowed and must be covered by a `workflow.test.js` case (build a 2-LoadImage fixture workflow in-test, assert both image slots filled independently).
- [ ] **Step 4: Run tests to verify they pass.** Run: `node tests/edit-outfit-ref.test.js && node tests/workflow.test.js`. Expected: PASS.
- [ ] **Step 5: Commit.** `git add server.js comfy.js tests/edit-outfit-ref.test.js tests/workflow.test.js && git commit -m "feat: second reference image through generate-edit"`

## Task 3: Chat dual-reference routing

**Files:**
- Modify: `public/chat.js` (`postGeneration`/`submitComposer` + preset flag check)
- Modify: `tests/chat-flow.test.js` (VM harness)

**Interfaces:**
- Consumes: `POST /api/generate-edit` + `refImage` from Task 2; preset flag `consumesTwoImages: true` on the catalog entry (add in Task 1's JSON block — preset payload already flows to the client via `/api/presets`).
- Produces: no new exports; behavior only.

- [ ] **Step 1: Write the failing test.** In `tests/chat-flow.test.js`: preset stub `{ id: "outfit-edit", category: "edit-images", consumesTwoImages: true, workflow: {...}, requiredModels: [] }`; attach 2 blobs; submit; assert exactly ONE POST to `/api/generate-edit` whose FormData has both `fullBody` and `refImage`; attach 3 blobs; assert one POST + Thai notice containing `2`; attach 1 blob → legacy single-image POST (no `refImage` field); attach a non-image second file → same Thai type error as the first slot, zero POSTs.
- [ ] **Step 2: Run test to verify it fails.** Run: `node tests/chat-flow.test.js`. Expected: FAIL (batch POST of 2 units, no `refImage`).
- [ ] **Step 3: Implement.** In `submitComposer`, BEFORE the `useBatch` branch: when `files.length === 2` and the selected preset has `consumesTwoImages === true`, build ONE user/assistant pair and call the single-send path with `file = files[0]` + `maskBlobs`-style second-file slot (new `Map` parallel to `sourceFiles`, e.g. `sourceRefFiles: Map<messageId, File>`); `postGeneration` appends it as `refImage` in the multipart body (same `addUpload` helper). 3+ files: use first two + `showNotice("แนบได้สูงสุด 2 รูปสำหรับโมเดลนี้ ใช้ 2 รูปแรก")`. Validate the second file with the same type/size rules as the first (reuse the attach-change checks). Persist both via existing `persist()` (files themselves stay in-memory, same as today — refresh rule from the retry work still applies).
- [ ] **Step 4: Run test to verify it passes.** Run: `node tests/chat-flow.test.js`. Expected: PASS.
- [ ] **Step 5: Commit.** `git add public/chat.js tests/chat-flow.test.js && git commit -m "feat: chat dual-reference outfit edit routing"`

## Task 4: Assistant second attach slot

**Files:**
- Modify: `public/assistant.html` (second attach button + input, Thai labels `แนบรูปหลัก` / `แนบรูปชุดอ้างอิง`)
- Modify: `public/assistant.js` (`pendingFile` + new `pendingRefFile`, `createJob` second FormData part, `generateFromDraft`/`send` plumbing)
- Modify: `tests/assistant-chat.test.js` (VM harness: second attach element + fetch capture)

**Interfaces:**
- Consumes: Task 2 endpoint (`refImage` field).
- Produces: assistant Gen with both slots filled → one `/api/generate-edit` with `fullBody` + `refImage`; either slot alone → legacy behavior (image-only = today's single-image edit; ref-only = notice `กรุณาแนบรูปหลักก่อน` + no job).

- [ ] **Step 1: Write the failing test.** Extend `retryImageTests`-style boot: seed draft + attach file1 + file2; click Gen; assert one POST to `/api/generate-edit` with both parts; attach file2-only + Gen → assert zero POSTs + notice contains `รูปหลัก`.
- [ ] **Step 2: Run test to verify it fails.** Run: `node tests/assistant-chat.test.js`. Expected: FAIL (no second slot).
- [ ] **Step 3: Implement.** Mirror the existing single-attach machinery (`pendingFile`, `attachFresh`, `showAttachPreview`-equivalent minimal chip): `pendingRefFile`, `attachRefFresh`; `createJob(prompt, file, forceImage, replyToId)` gains optional 5th param `refFile` (default null) appended as `refImage` when present; `send()`/`generateFromDraft()` thread the ref file only when a main image is also present.
- [ ] **Step 4: Run test to verify it passes.** Run: `node tests/assistant-chat.test.js`. Expected: PASS.
- [ ] **Step 5: Commit.** `git add public/assistant.html public/assistant.js tests/assistant-chat.test.js && git commit -m "feat: assistant outfit reference second attach slot"`

## Task 5: Steering + docs + final verification

**Files:**
- Modify: `server.js` (steering uses the *person* image only — verify: `qwenSafeResolution` is already fed `sourcePath` (single) / unit `sourcePath`; add an assertion to the existing steering unit tests that a 1024x1024 *ref* image does NOT move the budget), `README`? (no README update needed — no README in repo; skip)
- Test: existing suites.

**Interfaces:**
- Consumes: Tasks 1–4.
- Produces: green suite, pushed branch, user-verified edit.

- [ ] **Step 1: Write the failing test.** In `tests/edit-denoise-default.test.js` unit block: `qwenSafeResolution({w:1024,h:1024}, 1024) === 768` do not exist yet; add: steering input is the person image even when a ref image exists (simulate by calling the internal helper path? simpler: integration — POST dual edit with square person + square ref → assert `opts.resolution === 768` and `opts.refImage` set). If the internal helper isn't exported, export `qwenSafeResolution` (already exported) — no new exports needed.
- [ ] **Step 2: Run test to verify it fails.** Run: `node tests/edit-denoise-default.test.js`. Expected: FAIL (no dual path yet / resolution untouched).
- [ ] **Step 3: Implement.** No new code expected beyond wiring the ref dims *out* of the steering decision (steering reads only the primary source); if the test passes without changes, keep the tree untouched and note why in the commit message.
- [ ] **Step 4: Run FULL verification.** Run: `npm test` (split in two halves around the timeout as in Global Constraints). Expected: all PASS (the known `job-queue-api` pid-flake is fixed via mkdtemp; `chat-ui.test.js` is now in the suite).
- [ ] **Step 5: Commit + push (no merge).** `git add -A && git commit -m "feat: outfit-reference dual-image edit end to end"` then `git push origin main`. Then restart production :3000 (queue must be idle — check `/api/jobs/queue` first) so the new preset + endpoint go live, and hand the user the tunnel link + ask them to retry the green outfit with person photo + outfit ref.
