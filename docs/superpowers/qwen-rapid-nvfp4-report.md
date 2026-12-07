# Qwen Rapid NVFP4 + LUSTIFY SDXL Inpaint — implementation report

Date: 2026-12-06 · Base: `fb8d746` (main) · Previous partial work by seaglass (uncommitted) audited, kept where correct, finished here.

## Verdicts (smoke)

| Preset | Verdict | Evidence |
|---|---|---|
| `qwen-image-21-edit-rapid-nvfp4` ("Qwen Edit Rapid NVFP4") | **UNSUPPORTED on Intel Arc XPU** — preset kept with `unsupported:true` + Thai reason | 512×512 edit via `/api/generate-edit` failed in ~10 s: `ComfyUI generation failed: Unexpected text model architecture type in GGUF file: 'qwen2'` (job `fa28ab60-9c76-4a24-be03-5ecb94e6e8a7`, prompt `4d9643f6-e1cf-4acf-b2f8-3c74d4d4d660`) |
| `lustify-sdxl-inpaint` ("LUSTIFY SDXL Inpaint") | **Supported — smoke PASS** | 512×512 source + rectangle mask via `/api/generate-edit` (multipart `fullBody`+`mask`, prompt "a red apple in the masked area", seed 42): job `be6c7b69-d866-4c46-9f90-7d24ac61e61` done in ~1.9 min incl. ComfyUI boot; output 512×512 PNG, 129,304 bytes |

## Feature 1 — Qwen Rapid NVFP4 (why unsupported, in detail)

Workflow as authored (kept in catalog for a future loader): `UnetLoaderGGUF` → `CLIPLoaderGGUF` (type `qwen_image`) → `VAELoader` (repo VAE) → `LoadImage` → `TextEncodeQwenImageEditPlus` (clip+vae+image1) → `ConditioningZeroOut` negative → `KSampler` (steps 4, cfg 1, `euler_ancestral`/`beta`, denoise 1) → `EmptyLatentImage` 1024² → `VAEDecode` → `SafetyChecker` → `SaveImage`. Settings mirror `qwen-image-21-edit`: steps 4 hidden, cfg stringList `1`/`2.5` default `1`, resolution 1024×1024, safety 0.

Blockers found (verbatim/evidence):

1. **Loader rejects the text encoder.** ComfyUI traceback during the smoke:
   `ValueError: Unexpected text model architecture type in GGUF file: 'qwen2'`
   from `ComfyUI-GGUF/loader.py:108` (`gguf_sd_loader`, `is_text_model=True`), called via `CLIPLoaderGGUF.load_clip`. The installed ComfyUI-GGUF `TXT_ARCH_LIST = {t5, t5encoder, llama, qwen2vl, qwen3, qwen3vl, gemma3}` does not include `qwen2`, which is the `general.architecture` stored in `text_encoder-NVFP4.gguf`.
2. **Text encoder has no vision tower.** GGUF inspection (venv `gguf` reader): 338 tensors, architecture `qwen2`, **zero** vision/mmproj tensors. `TextEncodeQwenImageEditPlus` tokenizes reference images through the Qwen2.5-VL vision tower — this text-only export cannot supply it.
3. **No NVFP4 torch dequantizer in the installed ComfyUI-GGUF.** Tensor types are GGML type 40 = NVFP4 (846 tensors in the diffusion GGUF, 196 in the text encoder). `dequant.py` has no NVFP4/MXFP4 block functions; the only path is the slow numpy fallback (`gguf.quants.dequantize` → CPU per forward). NVFP4 officially targets NVIDIA Blackwell/CUDA; XPU support is unproven and, given (1)–(2), not reachable by a one-line preset fix.

Per the feasibility gate ("loader/kernel errors → mark `unsupported:true` + Thai reason, keep files/catalog, never fake a pass"), the preset is marked unsupported. Files and catalog entries stay; if a future ComfyUI-GGUF adds NVFP4 + `qwen2` text-encoder support (and a VL-capable encoder), flipping `unsupported` is the only change needed.

### GGUF object_info findings (live ComfyUI at http://127.0.0.1:49001, started by the app)

- `UnetLoaderGGUF`: required `[unet_name]`; enum contains `FreedomAISVR---Qwen-Image-Edit-Rapid-AIO-NSFW-v23-NVFP4-GGUF\qwen-v23-diffusion-NVFP4.gguf` (exact preset string).
- `CLIPLoaderGGUF`: required `[clip_name, type]`; enum contains `...---Qwen-Image-Edit-Rapid-AIO-NSFW-v23-NVFP4-GGUF\text_encoder\text_encoder-NVFP4.gguf`; type enum includes `qwen_image`.
- `TextEncodeQwenImageEditPlus`: required `[clip, prompt]`, optional `[vae, image1, image2, image3]` (matches workflow wiring; source: `comfy_extras/nodes_qwen.py:54`).
- `CheckpointLoaderSimple` enum contains the LUSTIFY file; `VAEEncodeForInpaint` inputs `[pixels, vae, mask, grow_mask_by]`; `SafetyChecker` (installed custom node) inputs `[image, threshold]` — the new presets omit the legacy `cuda:false` extra input found in older presets, matching the installed node's `INPUT_TYPES`.

### Prompt/ref decisions

- **No `<image1>` suffix** for EditPlus: the node builds `Picture 1: <|vision_start|>…` itself from separate `image1` inputs and takes a plain instruction prompt (`nodes_qwen.py:79-104`). `server.js editParams` forces `steps:4, cfg:pickCfg(1)` (1 or 2.5 selectable, default 1) and adds no suffix/vividness.
- **Chat `isQwenEdit()` includes the Rapid preset** (`public/chat.js`): justified — the preset exposes the same cfg choice (1/2.5, default 1) as the other Qwen edits, and the chat CFG control + `pickCfg` already bound values to {1, 2.5}. Harmless while unsupported (excluded from the picker); correct if re-enabled.
- `comfy.js buildWorkflow` gained `TextEncodeQwenImageEditPlus` prompt injection (plain prompt, no suffix).

## Feature 2 — LUSTIFY SDXL inpaint

Workflow: `CheckpointLoaderSimple` (lustify ckpt) + source `LoadImage` + mask `LoadImage` (title "Inpaint Mask") + `ImageScale`×2 (source & mask, dims linked from `PrimitiveInt` width/height — never force-squared; `comfy.js` resolution override only touches literal `PrimitiveInt` values) + `ImageToMask` → `VAEEncodeForInpaint` (`grow_mask_by` 6) + checkpoint CLIP positive / fixed-empty negative → `KSampler` (steps 25, cfg 7, `dpmpp_2m`/`karras`, denoise 1) → `VAEDecode` → `SafetyChecker` → `SaveImage`. Negative uses an empty fixed `CLIPTextEncode` (mirrors `sketchtophoto-hd`/legacy inpaint and the app's `fixedNegative` convention) rather than `ConditioningZeroOut`; functionally an empty unconditional for SDXL inpaint.

Settings mirror legacy inpaint: Input Image, Inpaint Mask, steps 25, resolution 1024×1024, batch, preview, safety 0.

Path note: the catalog stores the checkpoint at `D:\figurine-models\checkpoint\<flat>\…` (singular, catalog convention) while ComfyUI's D: checkpoints root is `D:\figurine-models\checkpoints\`. The previous agent created the directory junction `D:\figurine-models\checkpoints\checkpoint → D:\figurine-models\checkpoint`, and the workflow's `ckpt_name` (`checkpoint\<flat>\<file>`) resolves through it — verified by the passing smoke and by live `object_info`. **Concern:** this junction is out-of-repo machine state; if it is ever removed, LUSTIFY loading breaks. It should be recreated (`mklink /J`) on a fresh machine.

### Mask plumbing decision (verified end-to-end)

- Server: `/api/generate-edit` now accepts optional `mask` file field (`upload.fields` fullBody+mask). Source and mask are staged separately (`edit-*-source.*`, `edit-*-mask.*`) and recorded as `inputImage`/`maskImage` job params. Existing single-image requests are unchanged.
- PC: second image setting (`inpaintMask` type → file input named `extra`) is forwarded as the `mask` field (`public/index.html runImageGeneration`).
- Chat (single image): when a mask-consuming preset gets no mask upload, the server generates a **full-black mask at source dimensions** via venv Pillow (`ensureBlackMask` in `server.js`, renamed from `ensureWhiteMask`) and defaults `denoise` to `0.6` → source-anchored img2img, not a full repaint. (Historical note: originally full-white → whole image repainted; superseded by the LUSTIFY chat mask follow-up.)
- `comfy.js buildWorkflow`: a `LoadImage` whose title contains "mask" receives `opts.maskImage`, never the source.
- Legacy broken `inpaint` preset remains `unsupported` — not revived.

## Downloads completeness

HF API (`?blobs=true`) sizes match disk exactly for all four files; stale 1-byte `.lock` files from the interrupted downloads remain beside them but contents are complete (no resume needed):

| File | HF size (bytes) | Disk (bytes) | Path |
|---|---|---|---|
| `qwen-v23-diffusion-NVFP4.gguf` | 11,511,438,117 | 11,511,438,117 | `D:\figurine-models\unet\FreedomAISVR---…\` |
| `text_encoder/text_encoder-NVFP4.gguf` | 4,118,229,760 | 4,118,229,760 | `D:\figurine-models\clip\FreedomAISVR---…\text_encoder\` |
| `vae/vae.safetensors` | 253,806,246 | 253,806,246 | `D:\figurine-models\vae\FreedomAISVR---…\vae\` |
| `lustifySDXLNSFW_v20-inpainting.safetensors` | 6,938,078,610 | 6,938,078,610 | `D:\figurine-models\checkpoint\andro-flock---…\` |

`/api/presets/<id>/requirements` returns `missing: []` for both presets on the restarted server.

## Tests

- New: `tests/qwen-rapid-nvfp4.test.js`, `tests/lustify-sdxl-inpaint.test.js` (catalog D: entries, `edit-images` category, uploadImage, workflow wiring, sampler defaults, requirements endpoint, `buildWorkflow` injection incl. mask). Updated for the unsupported verdict (Rapid excluded from picker/PC tab) and extended `tests/edit-presets-defaults.test.js` (LUSTIFY in SUPPORTED table with mask-LoadImage-aware source check; Rapid in UNSUPPORTED table + server-guard list).
- Targeted suites pass; full `npm test` PASS (all suites incl. both new files and `glb-import` — no `_ArrayMemoryError` flake observed this run).
- `tests/chat-ui.test.js` standalone: known pre-existing hang after PASS (3 s queue-poll timer, also at `9cde7b9`, not in `npm test`) — not chased.

## Files changed

- `preset-catalog.json` — two new presets (Rapid now `unsupported:true` + Thai reason; LUSTIFY supported)
- `model-catalog.json` — 4 new D: entries (base64 `<type>::<name>` ids)
- `comfy.js` — EditPlus prompt injection; mask-aware `LoadImage` injection; `PrimitiveInt` resolution override
- `server.js` — optional `mask` upload on `/api/generate-edit`, separate staging, full-black default mask + denoise 0.6, Rapid `editParams` (steps 4 / cfg pick, no `<image1>`)
- `public/index.html` — PC forwards `extra` input as `mask`
- `public/chat.js` — `isQwenEdit()` includes Rapid (cfg choice)
- `public/chat-context.js` — LUSTIFY picker strength line
- `package.json` — both new tests in `npm test`
- `tests/qwen-rapid-nvfp4.test.js`, `tests/lustify-sdxl-inpaint.test.js` (new), `tests/edit-presets-defaults.test.js` (extended)
- `docs/superpowers/qwen-rapid-nvfp4-report.md` (this file)

Out-of-repo state relied upon: ComfyUI-GGUF clone under `custom_nodes\` (pre-existing), model files under `D:\figurine-models`, and the `checkpoints\checkpoint` junction noted above.

## Concerns

1. Rapid NVFP4 will not run until ComfyUI-GGUF supports NVFP4 dequant + `qwen2` (VL) text encoders, and an XPU-viable dequant path exists — retest then; preset + files are ready.
2. The D: `checkpoints\checkpoint` junction is machine-local state not captured in git.
3. `tests/chat-ui.test.js` standalone hang is pre-existing and unrelated.
