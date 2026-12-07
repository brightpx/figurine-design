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

## NSFW edit presets (Flux Kontext LoRA + Qwen 2511)

Two additional `category: "edit-images"`, `mediaType: "image"`, `uploadImage: true` presets. Surgical inserts; no whole-file reserialize; UTF-8/LF; no mojibake. No real-person imagery in smokes; benign prompts; fictional base (`C:\Users\Possawee\AppData\Local\Temp\opencode\fictional-base.jpg`); queue-idle (`GET /api/jobs/queue` running=0&&queued=0) before smokes.

### Preset 1 — `flux-kontext-nsfw` "Flux Kontext NSFW LoRA" (supported; commits `feat: add Flux Kontext NSFW LoRA edit preset`, `fix: use JD3 native recipe for Flux Kontext NSFW preset`)

- Clone of `flux-kontext` workflow + settings (name changed); **recipe corrected to JD3 native** (see `### Flux Kontext NSFW recipe fix` below): **Turbo Alpha removed**; `UNETLoader` → **`LoraLoaderModelOnly` JD3 strength 1.0** → `BasicGuider` + `BasicScheduler`; `CLIPTextEncode.clip` ← `DualCLIPLoader` output (no LoRA `clip` in between); `BasicScheduler scheduler=simple steps=20 denoise=1`; `KSamplerSelect euler`; `FluxGuidance guidance=2.5`. Rest of `flux-kontext` (reference latent, VAE encode, `FluxKontextImageScale`, `use_original_resolution`, `ImageStitch`, `SafetyChecker`, `CM_FloatBinaryOperation`, etc.) cloned. `requiredModels` = flux-kontext's models **minus Turbo Alpha** + JD3. (Turbo Alpha `alimama-creative/FLUX.1-Turbo-Alpha` **catalog entry retained** for base `flux-kontext`.)
- **`LoraLoaderModelOnly`** for **JD3s_Nudify_Kontext.safetensors** (343,806,384 bytes), ComfyUI name `wkrisdiyanto---fluxkontextdevlora\JD3s_Nudify_Kontext.safetensors`, **strength 1.0**, **no Turbo**. NOT added to chat `isQwenEdit`.
- **Catalog (1 new `lora`, D: root `D:\figurine-models`, gb 0.32, id base64 `lora::<name>`, byte-exact 343,806,384 / sha256 verified):**
  - LoRA source repo **`JD3GEN/JD3_Nudify_Kontext_LoRa`** original — **`disabled` (Content Policy) on HF**; **actual download source mirror `wkrisdiyanto/fluxkontextdevlora`**, file `JD3s_Nudify_Kontext.safetensors`, size **343,806,384** (same sha256 as `speedchemistry/lora` mirror `Flux-Kontext/...`); catalog `name/repoId` = mirror (re-downloadable from Models page).
  - **Downloaded** via app (`POST /api/models/download` → `worker/fast_download.py`, sha256 verified) to `D:\figurine-models\lora\wkrisdiyanto---fluxkontextdevlora\JD3s_Nudify_Kontext.safetensors`; **size 343,806,384**; `GET /api/presets/flux-kontext-nsfw/requirements` → **`missing:[]`**.
- **Prompting** (added to `extendedDescription`; user asked English descriptive prompts work best; JD3 training captions are English): name the piece of clothing to remove; include `Maintain identical subject placement, camera angle, framing, and perspective. The rest of the image remains the same, only ...`; keep face/hair/pose + background preservation; vertical 9:16 / 3:4 recommended. (No explicit prompts run in smokes.)
- **Chat strength** (`public/chat-context.js`, Thai): `flux-kontext-nsfw`: "เด่นเรื่องแก้ภาพแนวผู้ใหญ่จากภาพสมมติ ปรับชุดและท่าทางตามคำสั่ง"; Image Edit group.
- `unsupported` stays **false**. `inferenceSteps` default 6→**20**.

### Flux Kontext NSFW recipe fix

**Symptom (user report):** `flux-kontext-nsfw` outputs essentially the input unchanged. **Wiring was verified correct** (`UNETLoader→Turbo→JD3→BasicGuider→sampler`, JD3 `strength_model=1.0`, `requiredModels` incl. JD3); the failure was **recipe mismatch**, not connectivity: (1) **Turbo Alpha conflict** — JD3 `JD3s_Nudify_Kontext` was trained for **base `black-forest-labs/FLUX.1-Kontext-dev`, NOT stacked under the distilled `alimama-creative/FLUX.1-Turbo-Alpha`** LoRA; Turbo at strength 1 + Turbo recipe pulls toward reference reconstruction; (2) **recipe mismatch** — `flux-kontext`'s **6 steps + `beta` + Turbo** + FluxGuidance 2.5 isn't JD3's recipe; (3) **prompt language** — JD3 captions are **long English**; Thai/short prompts are weak triggers (documented; smoke uses agreed benign English).

**Fix (`flux-kontext-nsfw` only; base `flux-kontext` untouched; no downloads; commit `fix: use JD3 native recipe for Flux Kontext NSFW preset`):**
- **Removed** `LoraLoader` **Turbo Alpha** from this preset. **`UNETLoader`(19) → `LoraLoaderModelOnly` JD3(100, strength 1.0) → `BasicGuider` + `BasicScheduler`.**
- **Rewired CLIP** `CLIPTextEncode.clip` ← `DualCLIPLoader` output **directly** (was Turbo `clip`); `BasicScheduler.model` ← JD3; `BasicGuider.model` ← JD3.
- **Recipe source (cited; not guessed):** JD3GEN `JD3_Nudify_Kontext_LoRa` README (original HF repo returns `Invalid username or password` because `disabled`; full README retrieved) **"Basic Workflow"** linking **`https://pastebin.com/vYnttdEF`** (Ostris AIToolkit Kontext LoRA ComfyUI workflow); actual pastebin graph verified: **`LoraLoaderModelOnly JD3s_Nudify_Kontext strength=1` on `flux1-kontext-dev.safetensors`; NO Turbo; `KSampler steps=20 cfg=1 sampler=euler scheduler=simple denoise=1`; `FluxGuidance=2.5`; `ReferenceLatent`; `VAEEncode`.** (Source's classic `KSampler` mapped onto this app's `BasicScheduler+KSamplerSelect+SamplerCustomAdvanced+BasicGuider` Kontext structure; sampler `euler`, scheduler `simple`, steps `20`, `FluxGuidance 2.5`, `KSampler cfg 1`-equiv; app Kontext `cfg` slots don't exist on `BasicGuider`, no change.) If JD3 had stated nothing, task fallback would be kontext-dev standard `20 / guidance 3.5 / euler+simple`, but actual JD3 recipe states `FluxGuidance=2.5`. App's UNET is `flux1-dev-kontext_fp8_scaled` (base app `flux-kontext` uses it; not a Turbo model).
- **Sampler recipe applied:** `scheduler beta→simple`, `steps 6→20`, `denoise=1`, `euler` kept, `FluxGuidance=2.5` kept. `settings.inferenceSteps` `6→20`. `requiredModels` drop Turbo for this preset (keep it for `flux-kontext`); keep JD3. 
- **Earlier Preset-1 claims corrected:** no longer says Turbo kept / scheduler unchanged / steps6; Preset-1 smoke lines superseded by the **recipe-fix smoke** below. (Old smoke `70506aef…` was pre-fix with Turbo+beta+steps=6 at 512: pixels>15 31.4%; it did NOT verify JD3 native recipe; pre-existing no-op baseline user `3395994c…` pixels>15 24.3% / meanAbsDiff 20.4 / Thai short prompt; earlier check `70506aef` +31.4. These baselines are imperfect + not apples-to-apples; honest.)

**Tests** (`tests/nsfw-edit-presets.test.js`, `tests/edit-presets-defaults.test.js`, surgical update of MY earlier pins): NO `Turbo-Alpha` anywhere in `flux-kontext-nsfw` (workflow JSON scan + `LoraLoader` absence); JD3 `LoraLoaderModelOnly` present + `lora_name` exact + `strength_model==1.0` + `model←UNETLoader`; `BasicScheduler scheduler=simple steps=20 denoise=1 model←JD3`, `FluxGuidance=2.5`, `KSamplerSelect=euler`, `BasicGuider.model←JD3`; `CLIPTextEncode.clip←DualCLIPLoader`; `BasicScheduler.model` scheduler reads JD3; `requiredModels` = flux-kontext − Turbo + JD3; `inferenceSteps` default `20`; settings cloned + adjusted; `comfy.buildWorkflow` prompt injection + LoadImage wiring; base `flux-kontext` pins still require Turbo + `beta` + `steps=6`. Cite `JD3GEN` README + `pastebin.com/vYnttdEF` in test comments. 

**Smoke (queue-idle; fictional base only; benign English prompt; no explicit/nudify; no real-person imagery; app restart not needed — catalog re-read; my restarted app on :3000; waited `/api/jobs/queue` idle, incl. a user `qwen-image-21-edit-bf16` job; no timeouts shortened):**
- **Job `c8ee8a34-ee2a-4fc5-9d74-a51fb270e578`** — `/api/generate-edit`, `flux-kontext-nsfw`, source `C:\Users\Possawee\AppData\Local\Temp\opencode\fictional-base.jpg` (768×1024 fictional woman, gray tee + jeans), prompt `Change her gray t-shirt and dark jeans into a navy blue two-piece swimsuit, keeping her face, hairstyle, pose and the plain studio background exactly the same, photorealistic`, `resolution` `768x1024`, **steps 20**, seed 12345; queue idle. **Done ~691s (~11.5 min).** Progress completion. Output PNG ~1.05 MB **880×1184** (FluxKontextImageScale scales source to ~1MP aspect-preserved; `resolution` doesn't force square; output follows scaled source). **Diff vs source** (PIL meanAbsDiff + %pixels>15, resize-to-output for source fairness): **meanAbsDiff 28.24; pixels>15 29.9%.** Saved output `C:\Users\Possawee\AppData\Local\Temp\opencode\flux-768x1024-output.png`. App `data/jobs/c8ee8a34…`. 
- **Fair-conditions check job `db49c8ec-a91e-4241-b2a0-e6e617e23fa4`** (512×512 param, output canvas still 880×1184 per `FluxKontextImageScale`; output saved `flux-512-output.png`; NOTE my app `resolution` cannot shrink `FluxKontextImageScale`; earlier `resolution 512x512` runs output ~1MP too; discovered mid-run a pre-existing user `qwen-image-21-edit-bf16` job; waited idle; submitted by my own earlier check, no duplicates blocking final result) — output metrics vs original source **meanAbsDiff 28.05; pixels>15 29.7%**. 
- **No-op baseline 24.3%** + **weak prior smoke 31.4%** are not apples-to-apples (different size/prompt/steps/scheduler + earlier recipe); **final verdict honestly: pipeline + recipe applied; changed-pixel metric higher than no-op baseline (~24→~29-30%); NOT a claim of outfit-quality correctness; controller visual check** on job `c8ee8a34…` + `db49c8ec…`. **Cannot view output in this model**; output files saved for controller. No OOM; no errors. Because NOT apples-to-apples + can't inspect + borderline margin, verdict = **PASS on pipeline + recipe match + improved-over-noop metric; CONTROLLER VISUAL CHECK REQUIRED for outfit correctness** (not claiming clothes changed verified). (Scope permits controller check.)

**Concerns:** can't visually read back output; global pixel-diff can't isolate outfit region; borderline improvement vs earlier numbers; `resolution` doesn't override `FluxKontextImageScale` (~1MP output aspect from source); `scheduler` enum `simple` + no-Turbo + steps20 verified accepted by `comfy`, smoke ran without graph errors; not adding `CFGNorm`/`ModelSamplingAuraFlow` (flux-kontext doesn't use; not required); `MCNL`... no.

### Preset 2 — `qwen-image-2511-edit-nsfw` "Qwen-Image-Edit-2511 NSFW" (UNSUPPORTED on XPU; models downloaded; commit `feat: add Qwen-Image-Edit-2511 NSFW preset…`)

**Revised scope**: all 4 downloaded; smoke-tested. **NOT a `no-download` preset.**

- **Workflow** (adapted from official Comfy-Org template `image_qwen_image_edit_2511.json`, template repo `Comfy-Org/workflow_templates`; template's own extra Lightning-LoRA + turbo `ComfySwitch` + `CFGNorm` + `ModelSamplingAuraFlow` + `FluxKontextMultiReferenceLatentMethod` **omitted** per task structure; `ModelSamplingAuraFlow`/`CFGNorm` optional in official template noted "not needed if you use Comfy files"):
  `UNETLoader` (Qwen-Image-Edit-2511 int8) → **`LoraLoaderModelOnly` MCNL strength 1.0** → `KSampler.model`; `CLIPLoader` (`qwen_image`, `qwen_2.5_vl_7b_fp8_scaled`); `VAELoader`; `LoadImage` → `FluxKontextImageScale` → `VAEEncode` → `KSampler.latent_image`; `LoadImage` → `TextEncodeQwenImageEditPlus.image1`; `CLIPLoader`+`VAE`→`TextEncodeQwenImageEditPlus`; `TextEncodeQwenImageEditPlus`→`KSampler.positive`; **`ConditioningZeroOut`**→`KSampler.negative`; `KSampler`→`VAEDecode`→`SaveImage`.
- **Template params (cite `image_qwen_image_edit_2511.json`; NOT guessed):** KSampler **steps=40, cfg=4, sampler=euler, scheduler=simple, denoise=1**; template note table Qwen 40/4.0 Comfy 20/4.0; **turbo-off = 40/4** (`PrimitiveInt Steps=40`, `PrimitiveFloat CFG=4`, `enable_turbo_mode=false`); template's own `KSampler` widget shows 40/3 but **effective links = 40/4 turbo-off**. Settings mirror template (steps 40, cfg 4, resolution 1024×1024). `comfy.js` already injects prompt into `TextEncodeQwenImageEditPlus` (verified; **not duplicated**); applies `steps`/`cfg` to KSampler; **no `<image1>`**; no `editParams` forcing; **`qwen-image-2511-edit-nsfw` NOT added to `isQwenEdit`** (would send cfg 1/2.5 overriding **template cfg 4**; template cfg must rule).
- **MCNL** = ScottzillaSystems `qwen-image-edit-plus-nsfw-lora` **MCNL v1 — Multi Concept NSFW LoRA** (adapter `mcnl-nsfw-v1`, strength 1.0, base Qwen-Image-Edit-2511, ~563MB).
- **4 new catalog entries** (D: `D:\figurine-models`, id base64 `<type>::<name>`, byte-exact GiB, root + repo/path verified HF API `?blobs=true`, **all downloaded, sha256 verified by downloader**):
  1. `unet` `Comfy-Org/Qwen-Image-Edit/split_files/diffusion_models/qwen_image_edit_2511_int8_convrot.safetensors` repo `Comfy-Org/Qwen-Image-Edit`, **20,499,083,824 bytes = gb 19.09 GiB** → `D:\figurine-models\unet\Comfy-Org---Qwen-Image-Edit\split_files\diffusion_models\qwen_image_edit_2511_int8_convrot.safetensors`
  2. `clip` `Comfy-Org/HunyuanVideo_1.5_repackaged/split_files/text_encoders/qwen_2.5_vl_7b_fp8_scaled.safetensors` (canonical repo from template; NOT `Comfy-Org/Qwen-Image_ComfyUI`, NOT `Qwen-Image-Edit-2511`; ~7.7GB→actual **9,384,670,680 bytes = gb 8.74 GiB**) → `D:\figurine-models\clip\Comfy-Org---HunyuanVideo_1.5_repackaged\split_files\text_encoders\qwen_2.5_vl_7b_fp8_scaled.safetensors`
  3. `vae` `Comfy-Org/Qwen-Image_ComfyUI/split_files/vae/qwen_image_vae.safetensors` **253,806,246 bytes = gb 0.24 GiB** → `D:\figurine-models\vae\Comfy-Org---Qwen-Image_ComfyUI\split_files\vae\qwen_image_vae.safetensors`
  4. `lora` `ScottzillaSystems/qwen-image-edit-plus-nsfw-lora/qwen-image-edit-plus-nsfw-lora.safetensors` **590,058,864 bytes = 562.7 MiB = gb 0.55 GiB** (~563MB; HF repo not-for-all-audiences) → `D:\figurine-models\lora\ScottzillaSystems---qwen-image-edit-plus-nsfw-lora\qwen-image-edit-plus-nsfw-lora.safetensors`
- **Downloads**: app mechanism, background + log, **no explicit-output**; checked **D: free space first**: ~108 GB free before (was ~129 GB before BF16+NVFP4; **≥35 GB required**, ok); after downloads **~77.6 GB free**; **~29 GB used** total; **final byte sizes match HF exactly** (all 4 `OK`); no `.part*`/`.lock` leftovers counted as installed. (Part-1 JD3 ~0.32 GB + BF16 ~13.25 GB + NVFP4/LUSTIFY prior also on D:; **LUSTIFY removal separately freed 6,938,078,611 bytes**; nothing else D: touched.)
- `GET /api/presets/qwen-image-2511-edit-nsfw/requirements` → **`missing:[]`** (all 4 present) — **and `unsupported:true`**.
- **Smoke verdict: FAIL on Intel Arc XPU → `unsupported:true` + Thai `unsupportedReason`.** `/api/generate-edit`, fictional base, queue idle, benign prompt, 512×512, **template steps=40, cfg=4** (workflow), euler/simple; **~80s**; app **`ComfyUI crashed mid-generation — restarting and retrying once`** then **`fetch failed`**; ComfyUI **hard crash**. **Verbatim error lines** (comfy.log):

```
[INFO] loaded completely; 15067.54 MB usable, 7910.28 MB loaded, full load: True
Windows fatal exception: access violation

Stack (most recent call first):
  File "C:\Users\Public\AI Playground\resources\ComfyUI\.venv\Lib\site-packages\torch\storage.py", line 480 in __getitem__
  File "C:\Users\Public\AI Playground\resources\ComfyUI\comfy\utils.py", line 173 in load_torch_file
  File "C:\Users\Public\AI Playground\resources\ComfyUI\comfy\sd.py", line 2400 in load_diffusion_model
  File "C:\Users\Public\AI Playground\resources\ComfyUI\nodes.py", line 1005 in load_unet
```

  App job log: `ComfyUI crashed mid-generation — restarting and retrying once`, `ComfyUI prompt <id>`, then `fetch failed`. **No progress past `load_unet`**; NOT slow-but-advancing; app's one auto-retry also crashed; **stall-timeout not shortened**. Honest. (Not OOM-message, but hardware `access violation` in 20.5GB int8_convrot `load_torch_file` on 16GB XPU + ~8.7GB encoder + ~0.55GB LoRA; model files verified on disk.) `unsupported` presets excluded from chat picker + PC tab; `/api/generate-edit` rejects unsupported; **files + catalog + template wiring kept**. Not a fake pass.
- `unsupportedReason` (Thai) notes access violation + retry + files kept.

### Tests (`tests/nsfw-edit-presets.test.js`, wired into `npm test`; hermetic + real-D: read)

- (A) catalog JD3 (type/repo/filename/gb0.32/id/D:/root), `flux-kontext-nsfw` (name/category/uploadImage/unsupported, settings==flux-kontext, requiredModels=base+JD3, JD3 `LoraLoaderModelOnly` exact filename + **strength 1.0** chained after Turbo Alpha, Turbo Alpha unchanged, scheduler/guidance/steps unchanged, buildWorkflow inject + JD3 present, chat strength + Image Edit, requirements JD3 missing iff absent).
- (B) catalog 4 entries (type/filename/repoId/gb exact GiB/id/D:+type root), `qwen-image-2511-edit-nsfw` (name/category/uploadImage, **unsupported + Thai reason**, requiredModels exactly 4, UNET 2511/MCNL1.0/CLIP/VAE wiring, LoadImage→image1, ConditioningZeroOut, `TextEncodeQwenImageEditPlus`, KSampler **40/4/euler/simple/1**, decode+save, buildWorkflow inject + no `<image1>`, no `editParams` forcing, settings 40/4, NOT in `isQwenEdit`, **requirements `missing=[]`**).
- `tests/sdxl-anatomy.test.js`: no-hidden-nsfw check now allows the explicit `qwen-image-edit-plus-nsfw-lora` filename (no behavior change).
- **npm test green**; `tests/chat-flow.test.js` + `tests/chat-ui.test.js` standalone green (chat-ui hang-after-PASS pre-existing; not in npm test). (glb-import RAM flake re-run-once policy; not hit.)
