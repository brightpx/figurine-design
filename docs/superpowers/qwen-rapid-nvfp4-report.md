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

### Flux Kontext NSFW steps control

**User-adjustable inference steps in chat** (additive; nothing retuned; no catalog/workflow/recipe change; PC page untouched — PC `Inference Steps` for `flux-kontext-nsfw` already adjustable, key `steps`, sent by `collectParams`, server `editParams` passthrough, `comfy.buildWorkflow` applies `opts.steps` to `BasicScheduler`; confirmed in report for Preset1 + `tests/edit-presets-defaults`).

- **Control** `public/chat.html` `#chatSteps` `<select>`, `Steps`, `class="chatLabel chatSettingRow"`, options **[6, 8, 10, 12, 16, 20, 25, 30]**, placed in chat settings after CFG; `hidden` until shown. `#chatStepsRow`. 
- **Scope**: shown + enabled **only when the selected preset exposes a steps setting** (`presetStepsSetting`): `settingName === "steps"`, `settingName === "inferenceSteps"`, `label` matching `/inference steps/i`, or `label` `/^steps$/i`. `flux-kontext-nsfw` `inferenceSteps` **label "Inference Steps"** `defaultValue=20`. (Any other preset exposing `steps`/`inferenceSteps`, e.g. `sdxl`, `qwen-image-21`, `krea2-*`, `flux*`, also gets the control; generic, additive.) 
- **Default == currently effective steps**: `presetStepsDefault()` reads `setting.defaultValue` (`flux-kontext-nsfw` **20**; hidden/unset→workflow `BasicScheduler.steps`/`KSampler.steps`/`Flux2Scheduler.steps`, else `STEPS_OPTIONS[0]`); nothing changes until user picks. `flux-kontext-nsfw` selected value **20**. 
- **Reset on model change**: `refreshStepsControl()` called from `refreshModelStrength` on picker change; resets `#chatSteps` value to the newly selected preset's default; hidden+disabled + no key when no steps; re-shows + resets on returning. **Session-scoped** (JS var only; nothing persisted to localStorage; not per-model-persisted; reset on model change mirrors existing reset controls e.g. `chatCfg`, chat-session `chatResolution` reading at submit).
- **Send threading**: `submitComposer` snapshots `stepsSnapshot` at **submit time** (`Number(#chatSteps.value)`, fallback `presetStepsDefault`, only `Number.isFinite && >0`, only when `presetStepsSetting`); stores `msg.steps`. Bound to `sessionId` + `file` + `mask` + `creationChain` + `stillBound` checks exactly like other params (mid-flight model switch cannot retarget; retry + post-download reuse `msg.steps`; session persistence keeps it). `postGeneration(message,...)` computes `stepsFields={steps}` iff `msgSteps` finite `>0`; spreads `...stepsFields` into **`/api/generate-image`** body **and** **`/api/generate-edit`** `params` JSON. `steps` omitted entirely when no steps choice (workflow/template default applies). No `steps` on `/api/jobs` 3D.
- **Server verification** (no server change): `imageParams` generic passthrough `body.steps`; `editParams` no stripping for `flux-kontext-nsfw`; `jobs.createJob params` copies; `runImageJob`→`comfy.generate`; `comfy.buildWorkflow` `if (opts.steps!==undefined && Object.hasOwn(node.inputs,"steps")) node.inputs.steps=Number(opts.steps)` on `KSampler`/`BasicScheduler`(+`Flux2Scheduler`/`SamplerCustom`/`CFGGuider`/`Krea2ImageNode`/`Flux2ImageNode` where `steps` exists); `flux-kontext-nsfw` `BasicScheduler.steps`. Confirmed no drop point. Existing `sdxl` chat `steps:20` default ordered before `...stepsFields`, so user `msg.steps` overrides while `msg.steps=sdxl` `inferenceSteps` default 20 unchanged; all other `stepsFields` absent → no change.
- **Tests** (`tests/chat-flow.test.js`): (a) `flux-kontext-nsfw` stub + `inferenceSteps` default 20 → control visible + `value==="20"`, shipped HTML options pinned, pick **8** + send on `/api/generate-edit` → `JSON.parse(body.get("params")).steps===8`; (b) preset without steps → `hidden`+`disabled` + no `steps` key on `/api/generate-image`; (c) model switch reset `20→(user 8)→(qwen-image-21)4→20→(hidden krea2-turbo)→20`; shipped `<select>` `id="chatSteps"`. `tests/chat-ui.test.js` `#chatSteps` in required shell ids. Full `npm test` + `tests/chat-flow.test.js` + `tests/chat-ui.test.js`(PASS then pre-existing hang; killed) green. 
- **Smoke** (queue-idle; fictional base; benign navy-swimsuit; NO recipe retune; shared app restarted not needed — only `public/chat.js` + `public/chat.html` + `public/chat.css` + tests): **job `10d27499-4c1f-4e60-bf57-0a2721c370b5`** `flux-kontext-nsfw`, source `fictional-base.jpg`, `resolution` `512x512`, `steps=8`, `seed` 12345; **`job.params.steps===8` persisted**; ComfyUI progress `value=8 max=8 pct=100`; output PNG **880×1184** ~969,800 bytes; saved `flux-512-steps8-output.png`. **Pixel-diff vs source** `meanAbsDiff=35.09`, `pixels>15=37.0%`. **Duration**: ComfyUI `execution_start→execution_success` ~**383s**; app `startedAt→updatedAt` ~726s + persisted `startedAt→updatedAt`~**726s**; **NOT a clean vs ~576s 20-step baseline** because a concurrent session shares `main` + `:3000` + ComfyUI + GPU + queue, plus my app server + ComfyUI restart + `recovered after restart` re-run, plus concurrent jobs; verdict for THIS scope = **steps override reaches `BasicScheduler`, job completes, `steps=8` persisted; end-to-end `steps` choice verified in VM test + real job; `8`-vs-`20` wall-time claim NOT certifiable in this contended environment (flag honestly; not faked); steps=8 vs steps=20 output content not pixel-compared apples-to-apples.** First attempt smoke `10d27499` initial client `fetch failed` because app server `ECONNREFUSED` (concurrent restart); job itself was `recovered after restart`, re-run, `done`. 

### Flux Kontext NSFW chat dropdown layout (commit `fix: show full model names in chat dropdown`)

**Problem:** per-item name truncated (`Edit By Pr…`, `Qwen-Ima…`, `FLUX.2 Kle…`); name + `.chatModelStrengthTag` + `.chatModelRealTag` `สมจริง` competed on one line. 

**Fix (CSS-only restructure; no DOM change; no render JS change; no wrapper added; existing classes + check span kept):** `.chatModelItem` `flex-wrap: wrap`. 
- **Line 1**: `.chatModelCheck`(✓ `order1`, `flex:none`) + **`.chatModelName` `order2` `flex:1` full name `white-space:normal` `overflow:visible` `text-overflow:clip` `overflow-wrap:anywhere`, NO ellipsis, wraps (to ~2 lines when long), `font-size:0.8125rem`(~13px) `font-weight:600`** + **`.chatModelRealTag` `order3` `margin-left:auto` `flex:none`, `สมจริง` pill `order:3`, unchanged which ids** (`REALISTIC_MODEL_IDS`, `isRealisticModel`, pill render, `::before` dot; unchanged styles besides `order`+`margin-left`) **at right end**. 
- **Line 2**: **`.chatModelStrengthTag`(actual per-item class; scope called it `.chatModelStrength` — `.chatModelStrength` in repo is the panel-bottom strength line; NOT renamed)** `order4` **`flex-basis:100%`** `min-width:0` `max-width:100%`, `font-size:0.6875rem`(~11px) `color:var(--muted)`, `white-space:nowrap` `overflow:hidden` `text-overflow:ellipsis`, `margin-top`. `.chatModelItem.isRealistic .chatModelStrengthTag` `flex-basis:100%`. (`.chatModelStrengthTag:empty` currently no `display:none`; existing `.chatModelStrength:empty`(panel-bottom) unaffected; empty per-item line2 simply blank — harmless.) Hover / `.isActive` / `.isSelected`(+✓) unchanged; `min-height:44px`, two-line items taller; `.chatModelItem.isSelected{font-weight}` + `.chatModelName{font-weight:600}` name stays semibold on selected +✓. 
- **Panel width** `.chatModelPanel` `min(380px,...)→min(420px, calc(100vw-16px))`; JS `positionModelPanel` `Math.min(380,...)→Math.min(420, Math.max(0, innerWidth-16))`. Still `min(420, innerWidth-16)` + `left`/`viewportLeft` clamp `innerWidth-8-width`. `max-height`/scroll unchanged. 
- **Phone 390px**: `min(420px, calc(100vw - 16px))` / JS `innerWidth-16` → **~374px panel, fits viewport**; `left` clamp; names **wrap not clip**; no horizontal overflow; touch targets `min-height:44px`, taller two-line ok; **390px not pixel-screenshot-tested in VM** (CSS + existing clamps reviewed; chat-flow VM + pins; scope VM tests keep working because class names + DOM order + `textContent` full name preserved; `trigger` label already full `button.textContent=name`, and item `nameEl.textContent=name`, neither ever truncated in JS). 
- **Tests** (`tests/chat-ui.test.js`): pin no `nowrap`/no `ellipsis`/no `overflow:hidden` + `white-space:normal` + `overflow:visible` + `text-overflow:clip` + `~13px` + `font-weight:600` on `.chatModelName`; `.chatModelItem flex-wrap`; `.chatModelStrengthTag flex-basis:100%` + `~11px` + `muted` + `nowrap`+`overflow:hidden`+`ellipsis`; `Math.min(420...)`; panel `min(420px`; existing `380px` pin updated to `420px`. `tests/chat-flow` full-name pins retained + all dropdown scenarios green. `npm test` green. 
- **Report append** this section.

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

## Arc support attempts (2511 + NVFP4)

Date: 2026-12-07 · Evidence-first, time-boxed direct ComfyUI probes (token auth, queue idle before each), fictional base only, benign prompts.

**XPU-only constraint (hard, human):** the diffusion/UNET model must execute on `xpu:0`. No `--cpu` launch, no `device='cpu'` diffusion loader settings, no CPU-only GGUF paths, no dtype/device workarounds whose effect is "run on CPU". Standard ComfyUI weight offloading between steps is fine, as is the pre-existing house pattern of keeping the text encoder effectively CPU-resident for Qwen-family presets. Acceptance = ComfyUI log lines showing diffusion load/run on `xpu:0` + completed smoke; a CPU-executed completion does **not** count as supported. (This reframes probe B3 below: its completion leaned on CPU dequant and therefore is recorded as a precise negative finding, not a pass.)

### A. `qwen-image-2511-edit-nsfw` — verdict: still UNSUPPORTED on XPU (load crash, both diffusion variants)

Environment at probes: total RAM 32,250 MB; free RAM 17,865 MB (A1), 17,086 MB post-kill (A2), 23,550 MB after A2 crash / 24,250 MB after A3 — i.e. **not** the ~1 GB pressure of the original smoke. App queue idle (`/api/jobs/queue` queued=0 running=0) and Comfy queue idle before each probe. ComfyUI 0.37.4, torch 2.14.0+xpu, python 3.12.

Probe sequence (each = preset's exact loader chain via `comfy.buildWorkflow`, steps forced to 1 to isolate load vs sampling; fictional base staged as `probe-fictional.jpg` in Comfy input dir):

1. **A1 — int8_convrot retry** (`qwen_image_edit_2511_int8_convrot.safetensors`, 20,499,083,824 B, `weight_dtype=default`, steps=1, cfg=4): prompt `6cd9f342-ffa3-4d6b-b37f-0ae22a9adf0b`. VAE loaded (`loaded completely; 13148.00 MB usable, 242.03 MB loaded`), text encoder loaded (`loaded completely; 15067.14 MB usable, 7910.28 MB loaded, full load: True`), then ComfyUI died ~25 s in with the **identical** stack as the original smoke:

   ```
   Windows fatal exception: access violation
     File "...torch\storage.py", line 480 in __getitem__
     File "...ComfyUI\comfy\utils.py", line 173 in load_torch_file
     File "...ComfyUI\comfy\sd.py", line 2400 in load_diffusion_model
     File "...ComfyUI\nodes.py", line 1005 in load_unet
   ```

   Connection reset (`ECONNRESET`), `:49001` listener gone. **Not a sampling crash, not RAM pressure** — it dies reading the diffusion file's storage during `load_torch_file`, after CLIP/VAE loaded fine.

2. **A2 — fp8mixed variant** (per dispatch): HF API (`Comfy-Org/Qwen-Image-Edit?blobs=true`) lists `split_files/diffusion_models/qwen_image_edit_2511_fp8mixed.safetensors` at **20,533,762,817 B** (brief's 20,533,579,421 B was stale; HF-exact used). New model-catalog entry added (base64 `unet::` id, `root: D:\figurine-models`, gb 19.12 = 20,533,762,817/2³⁰), downloaded via app (`POST /api/models/download`, 16 parts + assembly; final size verified **20,533,762,817 B** exactly — D: free was 71.25 GB before). Preset swapped to fp8mixed (workflow `UNETLoader.unet_name` + `requiredModels[0]`; int8 catalog entry kept, now unused by this preset). Probe (steps=1, prompt `fa07656f-7734-4804-b4b1-2e1a33a5e823`): **identical crash** after the same `loaded completely; 15067.54 MB usable, 7910.28 MB loaded` text-encoder line — same `storage.py:480 → load_torch_file:173 → load_diffusion_model:2400 → load_unet:1005` access violation, ~50 s in. So the blocker is **not** convrot kernels (fp8mixed avoids them) and not file corruption (two independent downloads, byte-exact sizes).

3. **A3 — weight_dtype mitigation** (one allowed try, direct probe only): fp8mixed with `UNETLoader.weight_dtype=fp8_e4m3fn` (object_info enum: `default|fp8_e4m3fn|fp8_e4m3fn_fast|fp8_e5m2`), steps=1 (prompt `72f2fbdf-a124-4f1c-9f06-175fc3e10c4a`): **identical crash** again (~45 s, same 4 stack frames). As predicted, dtype casting happens after the storage read that faults. No global launch-arg changes made.

**Precise blocker:** `load_torch_file` reading the ~20.5 GB diffusion safetensors faults (`torch.storage.__getitem__`, access violation) on this ComfyUI 0.37.4 / torch 2.14.0+xpu build — both 20.5 GB variants, healthy RAM (18–24 GB free), other presets' ~13 GB diffusion files (Qwen-Image-2.1 BF16 13.25 GB, Krea2 int8 13.49 GB) load and run on XPU normally. File-size/storage-load threshold in this build is the differentiator; no XPU diffusion-load log line is ever reached, so per the XPU-only bar this cannot be counted (and no CPU-load fallback was attempted).

**What would unblock:** a ComfyUI/torch-XPU fix for `load_torch_file` storage reads on >~16 GB files (or a smaller-than-~16 GB 2511 export, e.g. a more aggressive quant that keeps EditPlus conditioning intact), then re-run A1-style load probe and look for `xpu:0` diffusion load lines. Until then: preset stays `unsupported:true` (updated Thai reason names both variants + the weight_dtype probe), fp8mixed is the preset's diffusion file, int8 entry kept unused, all files remain on D:. `GET /api/presets/qwen-image-2511-edit-nsfw/requirements` → `missing: []`.

### B. `qwen-image-21-edit-rapid-nvfp4` — verdict: still UNSUPPORTED on XPU (encoder gate + no XPU NVFP4 dequant)

1. **B1/B1b — text-encoder probes** (`CLIPLoaderGGUF` → `CLIPTextEncode` → `PreviewAny`, prompts `83087390…` type `qwen_image`, `cb5abed4…` type `hunyuan_image`): both fail in ~4 s, verbatim:

   ```
   ValueError: Unexpected text model architecture type in GGUF file: 'qwen2'
   ...ComfyUI-GGUF\nodes.py:251 load_clip → loader.py:471 gguf_clip_loader → loader.py:108 gguf_sd_loader
   ```

   The CLIP `type` param is irrelevant: `loader.py:94-108` reads `general.architecture` from the file header and raises before any type dispatch (`type_str` only exempts `{clip-vision, mmproj}`). GGUF header re-verified this session: text encoder `general.architecture=qwen2`, 338 tensors (196× NVFP4 type 40, 141× F16, 1× Q6_K), **0 vision/mmproj tensors** — even if the gate were lifted, the file cannot feed `TextEncodeQwenImageEditPlus.image1`. Object_info: `CLIPLoaderGGUF.type` enum (29 values incl. `qwen_image`) and `UnetLoaderGGUF` present with the NVFP4 diffusion enumerated.

2. **B2 — loader update check:** installed `ComfyUI-GGUF` is already at upstream HEAD — `git ls-remote origin HEAD` = `6ea2651e7df66d7585f6ffee804b20e92fb38b8a` = local `HEAD` (clean tree), so `git pull` is a no-op and no restart-for-update was needed. Latest city96 still has `TXT_ARCH_LIST = {t5, t5encoder, llama, qwen2vl, qwen3, qwen3vl, gemma3}` (no `qwen2`) at `loader.py:13`. No third-party loader fork was installed (provenance/risk not justified: the encoder file lacks a vision tower regardless of loader).

3. **B3 — diffusion-side isolation** (`UnetLoaderGGUF` NVFP4 + safetensors `qwen_2.5_vl_7b_fp8_scaled` encoder + `TextEncodeQwenImageEditPlus` + VAEEncode latent, steps=1, prompt `c84ccfda-bbaa-4165-94d6-4abbf98478ed`): the graph **completed** (`execution_success`, 627 s end-to-end incl. loads) and wrote `probe-nvfp4_00001_.png`. But the verbatim mechanism matters: 844 log lines `Falling back to numpy dequant for qtype: NVFP4` — city96 `dequant.py` has **no NVFP4 torch dequantizer** (no SYCL/XPU kernel; type 40 falls through `dequantize_functions` to `dequant.py:24-28` CPU `gguf.quants.dequantize` per forward). Mid-step free RAM fell to 5,588 MB (4,088 MB right after). Per the XPU-only constraint, a completion that depends on the CPU numpy dequant path does **not** count as "runs on Arc" — there is no XPU NVFP4 dequant kernel in this stack, and no `xpu:0` NVFP4 compute evidence of the required kind. (Diffusion header itself is fine: `general.architecture=qwen_image` ∈ `IMG_ARCH_LIST`, 846× type-40 tensors.)

**Precise blockers:** (i) encoder: `qwen2` arch rejected by latest city96 + vision-less export — unfixable by preset edits; (ii) diffusion: NVFP4 (GGML type 40) has no torch/SYCL dequantizer in ComfyUI-GGUF — CPU-numpy fallback only, which the XPU-only rule excludes. Preset stays `unsupported:true` with updated Thai reason; files/catalog unchanged (requirements `missing: []`).

**What would unblock:** a city96 (or successor) release adding `qwen2` (+ VL vision) text-encoder support **and** an XPU/SYCL NVFP4 dequant path, or a re-export of the Rapid text encoder as a VL-capable GGUF; then re-run B1/B3 probes looking for `xpu:0` lines. An app-level smoke was not run for either preset this session because no probe reached XPU diffusion execution (A-crashes at load; B-encoder gated, B-diffusion CPU-dequant only).

### Files changed (this section)

- `model-catalog.json` — new fp8mixed `unet` entry (D: root, gb 19.12, base64 id); int8 entry kept.
- `preset-catalog.json` — 2511: diffusion → fp8mixed (workflow + requiredModels), description/extendedDescription + Thai unsupportedReason updated (both variants, XPU load blocker); Rapid: Thai unsupportedReason updated (encoder gate + vision-less + no XPU NVFP4 dequant). Both remain `unsupported:true`.
- `tests/nsfw-edit-presets.test.js` — 2511 pins → fp8mixed (requiredModels/workflow/catalog gb 19.12), int8-kept assertion; `tests/qwen-rapid-nvfp4.test.js` — verdict comment refreshed (assertions unchanged: unsupported, Thai reason naming NVFP4/qwen2). `tests/edit-presets-defaults.test.js` pins unchanged (Rapid already in UNSUPPORTED table; 2511 remains covered by nsfw suite).
- `docs/superpowers/qwen-rapid-nvfp4-report.md` — this section.
- No `comfy.js`/`server.js` changes; no global ComfyUI launch-arg changes; ComfyUI-GGUF untouched (already upstream HEAD). Model files on D: unchanged except the new fp8mixed download (20,533,762,817 B). ComfyUI was restarted clean between probes (queue-idle kills of the `:49001` listener only); app server on `:3000` re-reads catalogs per request, no restart needed — verified via requirements endpoints.

## 2511 GGUF Q4_K_M Arc attempt

Date: 2026-12-07 (follow-up, human-approved scope: switch `qwen-image-2511-edit-nsfw` diffusion to GGUF Q4_K_M; XPU-only bar unchanged; delete unusable files instead of keeping dead weight). Verdict: **PASS — preset now `unsupported:false`, running on Intel Arc XPU via `UnetLoaderGGUF`.**

### Download

- HF API (`unsloth/Qwen-Image-Edit-2511-GGUF?blobs=true`): `qwen-image-edit-2511-Q4_K_M.gguf` = **12,842,830,432 B** (11.9608 GiB → catalog gb 11.96).
- New model-catalog entry (NVFP4 precedent): type `unet`, root `D:\figurine-models`, name `unsloth/Qwen-Image-Edit-2511-GGUF/qwen-image-edit-2511-Q4_K_M.gguf`, repoId `unsloth/Qwen-Image-Edit-2511-GGUF`, filename `qwen-image-edit-2511-Q4_K_M.gguf`, id base64 `unet::<name>`.
- Downloaded via app (`POST /api/models/download`, parts+assembly ~8.5 min wall while user jobs ran; queue-idle gated before probes) to `D:\figurine-models\unet\unsloth---Qwen-Image-Edit-2511-GGUF\qwen-image-edit-2511-Q4_K_M.gguf`; **disk size verified exactly 12,842,830,432 B**.

### Rewire + probe

- Preset node `1`: `UNETLoader` → **`UnetLoaderGGUF`** (verified via `object_info/UnetLoaderGGUF` on :49001; enum contains `unsloth---Qwen-Image-Edit-2511-GGUF\qwen-image-edit-2511-Q4_K_M.gguf` after download, same folder-prefix pattern as the NVFP4 preset), `weight_dtype` input dropped (GGUF loader has none). MCNL `LoraLoaderModelOnly` now chained after the GGUF node; encoder (`qwen_2.5_vl_7b_fp8_scaled`, `CLIPLoader qwen_image`), VAE, EditPlus, ConditioningZeroOut, KSampler (40/4/euler/simple), settings unchanged. `requiredModels[0]` → GGUF path. No ComfyUI restart needed for the enum (live re-scan); ComfyUI was restarted clean at idle anyway before the probe (22,825 MB free after kill).
- **Direct probe** (steps=1, cfg=4, euler/simple, 256×256 source `probe-256.jpg`, preset loader chain incl. MCNL; prompt `37b9ee14-6f22-495b-98d7-6b5d7ab155a6`): **SUCCESS in 153 s**, output `probe-gguf2511_00001_.png`. Verbatim XPU evidence from ComfyUI log:

  ```
  [INFO] Device: xpu:0 Intel(R) Arc(TM) 130T GPU (16GB)
  [INFO] Requested to load QwenImage
  [INFO] Unloaded partially: 7910.28 MB freed, 0.00 MB remains loaded, 3118.50 MB buffer reserved, lowvram patches: 0
  [INFO] loaded completely; 15310.15 MB usable, 12355.67 MB loaded, full load: True
  [INFO] Prompt executed in 150.92 seconds
  ```

  Q4_K uses city96's torch dequantizer (`dequantize_blocks_Q4_K`) — **zero** `Falling back to numpy dequant` lines (contrast NVFP4 B3), so diffusion dequant+compute ran on XPU, satisfying the XPU-only bar. Free RAM after probe: 6,564 MB (models resident; normal ComfyUI offload behavior).

### App smoke

- App `:3000` restarted per protocol (`node --check server.js` OK; killed only listener pid from netstat; `Start-Process` detached; `/api/jobs/queue` verified) after flipping `unsupported:false` (required: `/api/generate-edit` rejects unsupported presets) — a resumed user job completed first (queue-idle gate, 722 s wait).
- `POST /api/generate-edit`: fictional base, benign swimsuit-change prompt (same as prior smokes), `resolution 512x512`, seed 42, **`steps=1, cfg=1` override** for time-boxing (preset defaults remain template 40/4; note the preset's `FluxKontextImageScale` makes output ~1MP from the source — `resolution` does not shrink it). Job `e163866a-aebf-40e0-ab04-265797d0c48a` (ComfyUI prompt `2b50c281-7469-4848-8e8a-a0a37a6f5680`): **done in 161 s**, requirements `missing=[]`. Output 880×1184 PNG; vs source (venv PIL): **meanAbsDiff 26.41, 42.2% pixels >15** — a real re-render, not a no-op (1-step quality is not a quality claim; template 40/4 is the production recipe).

### Safetensors deletion (amendment, after verdict recorded)

Both proven-crashing ~20.5GB safetensors deleted via catalog `installedPath()` (asserted under `D:\figurine-models\` before each rm), sequence after GGUF PASS:

| File | Bytes freed | Path after |
|---|---|---|
| `qwen_image_edit_2511_int8_convrot.safetensors` (+`.lock` 1B) | 20,499,083,824 | `Test-Path` = **False** |
| `qwen_image_edit_2511_fp8mixed.safetensors` (+`.lock` 1B) | 20,533,762,817 | `Test-Path` = **False** |

Total freed **41,032,846,643 B** (~38.2 GiB). **Catalog entries for both kept** (Models page can re-download if an XPU `load_torch_file` fix arrives). Encoder (`qwen_2.5_vl_7b_fp8_scaled`), VAE, MCNL LoRA, and the new GGUF file untouched. Final requirements: `missing=[]` for `qwen-image-2511-edit-nsfw` (GGUF present; deletions irrelevant — safetensors no longer required).

### Tests / files

- `tests/nsfw-edit-presets.test.js`: (B) pins → `UnetLoaderGGUF` class + exact `unet_name`, no `weight_dtype`, no `UNETLoader`, MCNL chained after GGUF, catalog row gb 11.96/repo/filename, `unsupported:false` + reason null, int8+fp8 entries kept (gb 19.09/19.12, not required), requirements `missing=[]`, supported preset in chat Image Edit group. `tests/edit-presets-defaults.test.js` has no 2511 pins (unchanged). Targeted suites + full `npm test` green.
- `preset-catalog.json`: GGUF loader node + requiredModels swap, description/extendedDescription rewritten (GGUF + Arc-verified; safetensors crash/removal noted), `unsupported:false`, reason null. `model-catalog.json`: +1 GGUF entry (safetensors entries kept). No `comfy.js`/`server.js` changes.

## Windows folder lock (pivot)

Date: 2026-12-08 · Human pivot: "หมายถึงบน windows ไม่ใช่แอพ" — a **Windows folder lock, not an app PIN lock**. The app-level image-lock work was cancelled before implementation: the only artifact created was an untracked `tests/image-lock-api.test.js` (red-phase test), deleted without committing; no `server.js`/`public/` edits were made, no lock commit landed on main, and `git status` was verified clean of lock work afterward. No all-API gate was built.

### What was locked

`C:\Users\Possawee\figurine-design\data\` — all generated/private app data: per-job folders (`data\<jobId>\image.png`, `model.stl`, uploads), `data\comfy\output\`, staged inputs, chat histories (`data\chats\`), and logs. Repo root and `D:\figurine-models` were **not** ACL'd (model admin/delete features legitimately access those).

Command (PS5.1, run at queue-idle — `GET /api/jobs/queue` → `{"queued":0,"running":0}`):

```
icacls "C:\Users\Possawee\figurine-design\data" /inheritance:r /grant:r "${env:USERNAME}:(OI)(CI)F" "SYSTEM:(OI)(CI)F"
```

(`$env:USERNAME` = `Possawee`; `whoami` = `tbn\possawee`. Owner of `data\` remains `TBN\Possawee`.)

### Before → after ACL

Before (recorded with `icacls data`, all inherited from the profile folder; no `Everyone`/`Users`/`Authenticated Users` ACEs even before):

```
NT AUTHORITY\SYSTEM:(I)(OI)(CI)(F)
BUILTIN\Administrators:(I)(OI)(CI)(F)
TBN\Possawee:(I)(OI)(CI)(F)
```

After (inheritance removed; only the current user + SYSTEM remain, with `(OI)(CI)` so children inherit the lock):

```
NT AUTHORITY\SYSTEM:(OI)(CI)(F)
TBN\Possawee:(OI)(CI)(F)
```

The `BUILTIN\Administrators` ACE that arrived via inheritance is gone from `data\` itself and from children (inherited ACEs propagated the change). Verification beyond spot-checks (`data\comfy\output`, one job folder — both now only `SYSTEM` + `TBN\Possawee`, inherited): a recursive `Get-Acl` scan of **all 1,558 items** under `data\` found exactly two distinct ACEs — `NT AUTHORITY\SYSTEM|Allow|Inherited=True` and `TBN\Possawee|Allow|Inherited=True` — with **0** deny entries, **0** other principals (no Users/Everyone/Authenticated Users/other SIDs), and 0 ACL read errors. A newly created test file under `data\` correctly inherited only those two ACEs.

### Verification (as the current user, server still running — no restart needed)

- `GET /api/jobs/queue` → 200 `{"queued":0,"running":0,"ids":[]}` before and after the ACL change.
- Throwaway file `data\.acl-test.tmp`: created, read back, `icacls` showed only SYSTEM + `TBN\Possawee`, then deleted.
- App write path (not a generation job): `POST /api/chats` → 201, `DELETE /api/chats/<id>` → 200, chat JSON file confirmed removed; queue still 200 after. **No generation jobs were submitted.**
- Server logs (`%TEMP%\opencode\figurine-server.err.log`): 0 bytes — no permission errors; `.out.log` only the listening line.

### Stray generated images outside data\ (cleaned)

Untracked repo-root copies `edit-compare-suit.png` and `edit-compare-swimsuit.png` would have sat outside the locked folder. Temp copies did **not** exist, so both files were first copied to `C:\Users\Possawee\AppData\Local\Temp\opencode\` (SHA-256 verified identical to the root files), then the root files were deleted. Repo root now contains no stray generated images.

### Limitations the owner must know (honest scope)

- **What this blocks:** other **Windows user accounts** (standard users) on this machine opening `data\` in Explorer or via other local apps. That is the shared-machine case the lock was requested for.
- **What it cannot block:** if everyone shares **one Windows account/session**, ACLs cannot distinguish people — anyone at the logged-in desktop can still open the folder. The real fix for that case is **separate Windows accounts per person** and/or **locking the screen (Win+L)** behind a Windows password. Folder owner/admins can always take ownership and change ACLs regardless of these entries.
- **Tunnel/remote access is unaffected by ACL:** the app server runs as the owner and, by design, serves generated images over HTTP to anyone holding the tunnel link. This ACL lock governs local Windows access only; it does not make the tunnel private.

### Files changed

- `docs/superpowers/qwen-rapid-nvfp4-report.md` — this section (the ACL itself is machine state, not repo content; nothing under `data/` is git-tracked — `data/` is gitignored).
- Deleted (untracked, no commit): repo-root `edit-compare-suit.png`, `edit-compare-swimsuit.png` (copies preserved in Temp\opencode, hash-verified); discarded `tests/image-lock-api.test.js` from the cancelled app-lock task.

## Explorer Recent cleanup

Date: 2026-12-08 · Follow-up to the folder lock above (`9bfd4ef`): Windows 11 Explorer **Home → Recent** still listed `AIPG_Image_*.png` thumbnails from `data\comfy\output\` in the owner's own session (history/thumbnail cache, not an ACL failure). Windows/OS-level cleanup only — no app code changes, no ACL changes this run, no generated images deleted, HKCU (current user) only.

### Inventory (before deleting anything)

- `%APPDATA%\Microsoft\Windows\Recent\` (`C:\Users\Possawee\AppData\Roaming\Microsoft\Windows\Recent\`): **16** shortcuts matching `*AIPG_Image_*`, e.g. `AIPG_Image_00010_.png.lnk`, `…_00058_`, `…_00130_`, `…_00209_`, `…_00211_.png.lnk` (full set 00010/00058/00062/00065/00130/00155/00156/00157/00158/00163/00173/00200/00203/00206/00209/00211). Total `.lnk` files in Recent: 319.
- `%APPDATA%\Microsoft\Windows\Recent\AutomaticDestinations\` exists (**62** `.automaticDestinations-ms` jumplist files) — noted, **not modified** (out of scope; Recent-folder shortcuts are the Home Recent source checked here).

### Recent entries deleted

Removed only the 16 `AIPG_Image_*.lnk` files. After: AIPG matches = **0**, total Recent `.lnk` = **303** (319 − 16; every other shortcut untouched).

### Registry: requested policy values vs values actually set

Requested enterprise-policy values under `HKCU\Software\Microsoft\Windows\CurrentVersion\Policies\Explorer` could **not** be set from this unelevated shell — recorded verbatim, not claimed as set:

- `reg add … /v NoRecentDocsHistory /t REG_DWORD /d 1 /f` → `ERROR: Access is denied.` (same for `NoRecentDocsMenu`).
- `Set-ItemProperty … NoRecentDocsHistory` → `Requested registry access is not allowed.`
- `reg query …\Policies\Explorer /v NoRecentDocsHistory` → value not found.
- Reason (evidence): that key is owned by `NT AUTHORITY\SYSTEM` and grants `TBN\Possawee` only `ReadKey`; this shell's token is unelevated (`BUILTIN\Administrators` = deny-only). To set the policy values the owner can run, from an **elevated** prompt: `reg add "HKCU\Software\Microsoft\Windows\CurrentVersion\Policies\Explorer" /v NoRecentDocsHistory /t REG_DWORD /d 1 /f` (and `NoRecentDocsMenu` likewise).

Values actually set and verified with `reg query` (the user-level Win11 equivalents of the "Show recently used files/folders in Home" privacy toggles):

```
HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced
    Start_TrackDocs    REG_DWORD    0x0
HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer
    ShowRecent         REG_DWORD    0x0
```

Also queried on this build: `Start_TrackRecentApps` and `Start_TrackProgs` under `Explorer\Advanced` are **absent** (the recent-documents tracking value here is `Start_TrackDocs`). `ClearRecentDocsOnExit` was **not** used (absent; it is a last-resort wipe-every-logoff setting and proved unnecessary). No HKLM values were touched.

### Thumbnail/icon cache purge

`%LOCALAPPDATA%\Microsoft\Windows\Explorer\`: graceful deletion of all `thumbcache_*.db` + `iconcache_*.db` succeeded (**30 files deleted, 0 failures** — none were locked this run; largest before: `thumbcache_256.db` 28,311,552 B, `thumbcache_1280.db` 23,068,672 B, `thumbcache_768.db` 10,485,760 B). Explorer was then restarted (PID 13896 → 30476, and again 35716 for the final test round below) so the new tracking values are picked up by the shell session; it recreated fresh cache DBs. Desktop/taskbar healthy, `Get-Process explorer` confirms running. Visual confirmation of Explorer Home itself is the controller's step; filesystem state is the evidence here.

### Test-open verification (opening a data file must not record history)

Requirement: after cleanup, opening a file under `data\comfy\output\` via the shell must create **no** Recent entry.

- **Round 1:** with the values above set and Explorer restarted, `Start-Process` on the newest file `data\comfy\output\AIPG_Image_00221_.png` opened Photos (PID 6248, window title `AIPG_Image_00221_.png`); wait 10 s → AIPG shortcut count **0**; viewer closed (only that PID); final count 0.
- **Round 2 (final):** Explorer restarted again (PID 35716 @10:20:04); AIPG count before = **0**; `Start-Process` on `AIPG_Image_00221_.png` (newest, modified 12/08 08:00:34) spawned Photos PID **33196 @10:20:15** (this round Photos exposed no `MainWindowTitle`/handle 0 — spawn timestamp ties it to the launch; Round 1 proved the same method displays the file); wait 15 s → count **0**; recheck after +10 s → **0**, total Recent `.lnk` unchanged at 303; closed only PID 33196; final count **0**, Explorer (35716) running normally.
- **Frequent side:** no new Recent shortcut was created and the Recent total never changed during either test open, with both tracking values at 0 — no evidence of promotion via the Recent mechanism (evidence bar per dispatch: zero new `.lnk` + registry values). A purely visual Home check remains the controller's.
- **Thumbnail distinction:** opening the actual folder in Explorer will still generate thumbnails in the (now-purged, rebuilt-stub) cache — unavoidable and owner-only. The requirement met here is narrower: Explorer Home/Recent history does not record or display the file.

### Search-exclusion (anti-scan)

Human intent (verbatim): "ไม่ให้แสกนเจอ" — `data\` must not be found by Windows Search scanning. Machine state only.

- **Attribute:** syntax verified via `attrib /?` (`+I` = Not content indexed; `/S` = subfolders; `/D` = folders too). First form `attrib +I "…\data" /S /D` (exit 0) set the attribute on the root only — children were not processed without a wildcard (anticipated quirk), so the recursive form `attrib +I "C:\Users\Possawee\figurine-design\data\*" /S /D` was applied (exit 0). Evidence after:
  ```
          I            C:\Users\Possawee\figurine-design\data
          I            C:\Users\Possawee\figurine-design\data\comfy\output
  A       I            C:\Users\Possawee\figurine-design\data\00693af6-5f9e-432b-9116-e5ed92fe4904\image.png
  A       I            C:\Users\Possawee\figurine-design\data\comfy\output\AIPG_Image_00221_.png
  ```
- **Recursive verification:** 1,552 items under `data\`; initially 1 without `I` (a 260-char-path `fullbody-…-wed.jpg`, where `attrib` failed with `Parameter format not correct -`); set via PowerShell `[IO.File]::SetAttributes("\\?\…", … -bor NotContentIndexed)` → `Archive, NotContentIndexed`. Final scan: **WITHOUT_I = 0**. A fresh throwaway file created under `data\` afterwards also showed `A I` (observed once), then was deleted.
- **Indexed-locations findings:** `HKCU\Software\Microsoft\Windows\CurrentVersion\Search\IndexedLocations` does **not** exist, and the HKCU Search tree contains no `figurine` entry. Machine crawl scopes (`HKLM\…\Windows Search\CrawlScopeManager\Windows\SystemIndex\WorkingSetRules\95`) list `file:///C:\[…]​\Users\Possawee\figurine-design\` with **`Include=0x0`** — the folder is already carved out (excluded) from the broad `Users\` include (`DefaultRules\12` / `WorkingSetRules\104`, Include=1, with per-folder carve-outs). That entry was deliberately **left in place**: deleting the Include=0 carve-out would make `figurine-design\` fall back to the broad `Users\` include and become scannable. `WSearch` service (Running/Automatic) was not touched or disabled.
- **Residuals (honest):** `+I` stops the search service from content-indexing/discovering these existing files and the scope carve-out keeps the subtree out of crawl scopes; neither purges anything already inside an existing index DB (the Include=0 scope means this subtree was excluded from crawl scopes already). The owner manually browsing `data\` still sees everything — this stops search/index discovery (and, per the earlier ACL, other Windows accounts); it does not hide files from the owner.

### App health note

The `:3000` listener was **already absent at inventory, before any change this run** (`GET /api/jobs/queue` → `Unable to connect to the remote server`; no listener in netstat; prior server PID gone). Per "app server untouched" it was not restarted by this run; the post-check shows the same connection error. `figurine-server.err.log` is 0 bytes (no permission errors), and a filesystem write test under `data\` as the current user still works (create/read/delete throwaway). Nothing in this cleanup touches server code; the controller can restart the app when wanted.

### Files changed

- `docs/superpowers/qwen-rapid-nvfp4-report.md` — this section only. No app code, no ACLs, no generated images, no other profiles, no AutomaticDestinations files touched.
