# Qwen-Image-2.1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make `qwen-image-21` a real, locally generated 4-step Lightning image preset by upgrading the bundled ComfyUI core and adding its models, workflow, and prompt wiring.

**Architecture:** Upgrade the existing ComfyUI checkout in place (after stashing its dirty tracked files), add four catalog entries that reuse the existing free Hugging Face downloader, store an API-format workflow on the preset, and extend `comfy.buildWorkflow()` to inject prompt text into `TextEncodeQwenImage21`. Generation stays on Intel Arc XPU; no paid API.

**Tech Stack:** Node/CommonJS, Express, ComfyUI v0.37.4 core, `preset-catalog.json`, `model-catalog.json`, `comfy.js`, vanilla JS UI, no new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-05-qwen-image-design.md`

## Global Constraints

- No paid API, no cloud generation, no Playground desktop app change.
- Keep the AI Playground XPU venv, `aipg-variant.json`, `.aipg-comfyui-deps.json`, `extra_model_paths.yaml`, and `hijacks/ipex_to_cuda` intact.
- Back up all 14 dirty tracked files in the ComfyUI checkout before checkout; never `checkout -f`.
- Rollback is `git checkout v0.34.0` in `C:\Users\Public\AI Playground\resources\ComfyUI`.
- The four model files total ~17.35 GB; download only through the existing catalog/`fast_download.py` path.
- Model ids are base64(`<type>::<name>`), as in every existing catalog entry.
- Do not change mobile chat UI/endpoints; catalog changes alone must make the preset selectable in chat and PC.
- No new npm dependency.

## Review Focus

- **ComfyUI still on v0.34** → `TextEncodeQwenImage21` absent; the preset must not be enabled until the node is registered — pinned by Task 1 verification and Task 3 node test.
- **User types a prompt in chat/PC** → `TextEncodeQwenImage21.inputs.prompt` receives it (the old `CLIPTextEncode`-only injection would silently ignore it) — pinned in Task 3 test.
- **Model files land in a directory ComfyUI cannot see** → catalog `type` must map to `unet`/`clip`/`vae`/`lora` folders under `extra_model_paths.yaml`, and loader strings must include `owner---repo\subfolder\` — pinned in Task 2 test.
- **Existing presets break after upgrade** → after checkout, `/object_info` must still register `KSampler`, `VAELoader`, and a node used by an existing preset — pinned in Task 1 verification.
- **Dirty AI Playground test patches lost** → stash SHA recorded and files restorable — pinned in Task 1 verification.

---

### Task 1: Upgrade bundled ComfyUI to v0.37.4 and verify XPU runtime

**Files:** none in this repo (external ComfyUI checkout).

- [ ] **Step 1: Back up dirty state**

Run in `C:\Users\Public\AI Playground\resources\ComfyUI` with `resources\portable-git\bin\git.exe`:
`git stash push -m pre-qwen-upgrade`
Record `git rev-parse refs/stash` and `git status --porcelain` in the ledger. Expected: 14 modified tracked files stashed; the two untracked files `.aipg-comfyui-deps.json` and `aipg-variant.json` remain in the working tree.

- [ ] **Step 2: Checkout the new tag**

Run `git checkout v0.37.4`. Expected: HEAD `8ff6dc38…` (v0.37.4), no checkout error about overwriting untracked files.

- [ ] **Step 3: Verify the node and environment**

Run: `git show HEAD:comfy_extras/nodes_qwen.py | Select-String TextEncodeQwenImage21`, and check both untracked config files still exist. Expected: class present; configs present.

- [ ] **Step 4: Verify ComfyUI starts and registers nodes**

Start ComfyUI via `require("./comfy").ensure()` from the repo, then fetch `/object_info` from the local ComfyUI base. Expected: `TextEncodeQwenImage21`, `KSampler`, `VAELoader`, `UNETLoader`, `LoraLoaderModelOnly`, `SafetyChecker`, `CM_FloatBinaryOperation` are all present. Record the response keys. If startup fails, stop and report — do not patch ComfyUI internals.

- [ ] **Step 5: Ledger the upgrade**

Record the stash SHA, old HEAD, new HEAD, rollback command, and verification result. No repo commit for this task.

---

### Task 2: Add the four Qwen-Image-2.1 model catalog entries

**Files:**
- Modify: `model-catalog.json` (append four entries)
- Test: `tests/qwen-catalog.test.js`

**Interfaces:**
- Consumes: `modelCatalog.list()`, `GET /api/models`, existing `fast_download.py` path convention from `server.js:startDownload`.
- Produces: four entries with ids from base64(`type::name`) and `type` values `unet`, `clip`, `vae`, `lora`.

- [ ] **Step 1: Write the failing test**

```js
const assert = require("node:assert/strict");
const path = require("node:path");
process.env.DATA_DIR = path.join(require("node:os").tmpdir(), "fig-qwen-catalog-" + process.pid);
const modelCatalog = require("../model-catalog");
const byName = (n) => modelCatalog.all().find((m) => m.name === n);
const expected = [
  ["Comfy-Org/Qwen-Image-2.1/diffusion_models/qwen_image_2.1_int8_convrot.safetensors", "unet", "diffusion_models/qwen_image_2.1_int8_convrot.safetensors"],
  ["Comfy-Org/Qwen-Image-2.1/text_encoders/qwen3vl_8b_int8_convrot.safetensors", "clip", "text_encoders/qwen3vl_8b_int8_convrot.safetensors"],
  ["Comfy-Org/Qwen-Image-2.1/vae/qwen_image_2.1_vae_bf16.safetensors", "vae", "vae/qwen_image_2.1_vae_bf16.safetensors"],
  ["lightx2v/Qwen-Image-2.1-Lightning/pytorch_lora_weights.safetensors", "lora", "pytorch_lora_weights.safetensors"],
];
for (const [name, type, filename] of expected) {
  const m = byName(name);
  assert.ok(m, `catalog must contain ${name}`);
  assert.equal(m.type, type);
  assert.equal(m.filename, filename);
  assert.equal(m.id, Buffer.from(`${type}::${name}`).toString("base64"), "id must follow the catalog scheme");
  assert.equal(path.basename(modelCatalog.installedPath(m)), path.basename(filename));
}
```

Also assert `GET /api/models` includes all four ids when running through `server.start(0)` with a temp `DATA_DIR`.

- [ ] **Step 2: Run it and verify it fails**

Run: `node tests/qwen-catalog.test.js`
Expected: FAIL — entries missing.

- [ ] **Step 3: Append the catalog entries**

Use `repoId` `Comfy-Org/Qwen-Image-2.1` for the first three and `lightx2v/Qwen-Image-2.1-Lightning` for the LoRA; `backend: "comfyui"`; `preset: "Qwen-Image-2.1"`; `gb` values `6.76`, `8.71`, `0.63`, `0.06` (GiB, rounded from the HF byte sizes). No other field changes.

- [ ] **Step 4: Run it and verify it passes**

Run: `node tests/qwen-catalog.test.js && node tests/model-catalog.test.js && npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

`git add model-catalog.json tests/qwen-catalog.test.js && git commit -m "feat: add Qwen-Image-2.1 Lightning model catalog entries"`

---

### Task 3: Workflow, preset enablement and prompt injection

**Files:**
- Modify: `comfy.js:108-133` (`buildWorkflow`)
- Modify: `preset-catalog.json` (`qwen-image-21` entry)
- Test: `tests/qwen-image.test.js`
- Modify: `tests/chat-ui.test.js`, `tests/new-image-presets.test.js` (unsupported-preset expectations)

**Interfaces:**
- Consumes: catalog entries from Task 2, `comfy.buildWorkflow(preset, opts)` (already exported).
- Produces: `qwen-image-21.workflow` API-format JSON, `unsupported` removed, prompt injection for `TextEncodeQwenImage21`.

- [ ] **Step 1: Write the failing test**

```js
const assert = require("node:assert/strict");
const preset = require("../preset-catalog.json").find((p) => p.id === "qwen-image-21");
const wf = preset.workflow;
assert.ok(wf, "preset must have an API-format workflow");
assert.equal(wf["5"].class_type, "TextEncodeQwenImage21");
assert.equal(wf["7"].inputs.steps, 4);
assert.equal(wf["7"].inputs.cfg, 1);
assert.equal(wf["7"].inputs.sampler_name, "euler");
assert.equal(wf["7"].inputs.scheduler, "simple");
assert.equal(wf["3"].inputs.type, "qwen_image");
assert.equal(preset.unsupported, false);
assert.equal(preset.requiredModels.length, 4);

const comfy = require("../comfy");
const built = comfy.buildWorkflow(preset, { prompt: "a red cat", negativePrompt: "nsfw", seed: 7, resolution: 768 });
assert.equal(built["5"].inputs.prompt, "a red cat");
assert.equal(built["5"].inputs.negative_prompt, "nsfw");
assert.equal(built["6"].inputs.width, 768);
assert.equal(built["6"].inputs.height, 768);
assert.equal(built["7"].inputs.seed, 7);
```

- [ ] **Step 2: Run it and verify it fails**

Run: `node tests/qwen-image.test.js`
Expected: FAIL — no workflow/unsupported preset.

- [ ] **Step 3: Implement the workflow and prompt injection**

Replace the `qwen-image-21` entry's `description`/`extendedDescription` with text that no longer says “needs newer ComfyUI”; set `unsupported: false`, remove `unsupportedReason`, fill `requiredModels` with the four catalog entries (`{type, model: <catalog name>}`), and set `workflow` to the JSON below.

```json
{
  "1": { "inputs": { "unet_name": "Comfy-Org---Qwen-Image-2.1\\diffusion_models\\qwen_image_2.1_int8_convrot.safetensors", "weight_dtype": "default" }, "class_type": "UNETLoader" },
  "2": { "inputs": { "model": ["1", 0], "lora_name": "lightx2v---Qwen-Image-2.1-Lightning\\pytorch_lora_weights.safetensors", "strength_model": 1.0 }, "class_type": "LoraLoaderModelOnly" },
  "3": { "inputs": { "clip_name": "Comfy-Org---Qwen-Image-2.1\\text_encoders\\qwen3vl_8b_int8_convrot.safetensors", "type": "qwen_image", "device": "default" }, "class_type": "CLIPLoader" },
  "4": { "inputs": { "vae_name": "Comfy-Org---Qwen-Image-2.1\\vae\\qwen_image_2.1_vae_bf16.safetensors" }, "class_type": "VAELoader" },
  "5": { "inputs": { "clip": ["3", 0], "prompt": "", "negative_prompt": "", "resolution": 1024 }, "class_type": "TextEncodeQwenImage21" },
  "6": { "inputs": { "width": 1024, "height": 1024, "batch_size": 1 }, "class_type": "EmptyLatentImage" },
  "7": { "inputs": { "seed": 0, "steps": 4, "cfg": 1.0, "sampler_name": "euler", "scheduler": "simple", "denoise": 1.0, "model": ["2", 0], "positive": ["5", 0], "negative": ["5", 1], "latent_image": ["6", 0] }, "class_type": "KSampler" },
  "8": { "inputs": { "samples": ["7", 0], "vae": ["4", 0] }, "class_type": "VAEDecode" },
  "10": { "inputs": { "op": "Sub", "a": 1, "b": 0.5 }, "class_type": "CM_FloatBinaryOperation" },
  "9": { "inputs": { "threshold": ["10", 0], "cuda": false, "image": ["8", 0] }, "class_type": "SafetyChecker" },
  "11": { "inputs": { "filename_prefix": "AIPG_Image", "images": ["9", 0] }, "class_type": "SaveImage" }
}
```

In `comfy.buildWorkflow()`, beside the existing `CLIPTextEncode` branch, add a `TextEncodeQwenImage21` branch that sets `inputs.prompt` to `prompt` and `inputs.negative_prompt` to `negative` when those fields are strings. Do not change injection for any other preset. Update `tests/chat-ui.test.js` and `tests/new-image-presets.test.js` to expect the preset enabled instead of unsupported.

- [ ] **Step 4: Run it and verify it passes**

Run: `node tests/qwen-image.test.js && node tests/new-image-presets.test.js && node tests/chat-ui.test.js && node tests/workflow.test.js && npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

`git add comfy.js preset-catalog.json tests/qwen-image.test.js tests/chat-ui.test.js tests/new-image-presets.test.js && git commit -m "feat: enable Qwen-Image-2.1 with 4-step Lightning workflow"`

---

### Task 4: Download models and end-to-end smoke test

**Files:** none (runtime operation).

- [ ] **Step 1: Download the four models through the app**

Start the server with the real `PLAYGROUND_MODELS` root, POST `/api/models/download` for each of the four new ids, and poll `GET /api/models/<id>/status` until all are `done`. Check free disk before each download. Do not use a paid API.

- [ ] **Step 2: Verify ComfyUI sees the files**

Fetch `/object_info` and check each loader's enum contains the exact nested filename used in the workflow. Expected: all four present.

- [ ] **Step 3: Generate one test image**

POST `/api/generate-image` with `presetId: "qwen-image-21"`, a short prompt, `steps: 4`, `resolution: 768`; poll its job until done or 15 minutes. Expected: `image.png` exists in the job directory and the job log contains no ComfyUI history error. If it fails, capture `/api/logs/<id>` into the ledger and stop — do not silently degrade to another preset.

- [ ] **Step 4: Final verification**

Run `npm test` and record exit 0. Note the actual generation time and image dimensions in the ledger.
