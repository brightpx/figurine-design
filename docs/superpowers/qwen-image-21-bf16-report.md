# Qwen-Image-2.1 BF16 — Gen + Edit presets report

Date: 2026-12-07. Branch `main`. TDD: `tests/qwen-image-21-bf16.test.js` (RED first, then GREEN; full `npm test` green).

## Official ComfyUI template parameters (extracted before writing presets)

Fetched live 2026-12-07 from Comfy-Org `workflow_templates`, `main`, saved under `Temp\opencode\qwen21-templates\`:

- **Gen**: `https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_image_2_1_t2i.json`
- **Edit**: `https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_qwen_image_2_1_image_edit.json`

Extracted values (inside the template subgraphs; outer widgets match inner):

| Parameter | Gen (t2i) | Edit (image_edit) |
|---|---|---|
| KSampler steps | **25** | **25** |
| KSampler cfg | **1** | **1** |
| sampler_name | **euler** | **euler** |
| scheduler | **simple** | **simple** |
| denoise | 1 | 1 |
| seed | 0 (`control_after_generate` fixed / randomize) | 0 (`randomize`) → app default **-1** |
| UNETLoader | `qwen_image_2.1_int8_convrot.safetensors`, `weight_dtype: default` | same |
| CLIPLoader | `qwen3vl_8b_int8_convrot.safetensors`, **type `qwen_image`**, device `default` | same |
| VAELoader | `qwen_image_2.1_vae_bf16.safetensors` | same |
| TextEncodeQwenImage21 | `prompt`, `negative_prompt:""`, `resolution:1024`; **no `images.*`** on Gen | `prompt`, `negative_prompt:""`, `resolution` (template outer **0** = keep source size; clone target edit-25 uses 1024; app default `1024x1024`), `images.image_1`, `vae` |
| negative conditioning | `negative` output of `TextEncodeQwenImage21` → KSampler.negative; `negative_prompt` empty; **unused while cfg=1** (template note) | same |
| latent | Gen `EmptyLatentImage` 1024×1024 batch 1 + `TextEncodeQwenImage21` resolution 1024 | **no `EmptyLatentImage`** — KSampler `latent_image` = `TextEncodeQwenImage21` latent output; `images.image_1` source; `custom_size` off (canvas from source; template `resolution` 0) |
| QwenImage21Cache | present (`device auto`, `dtype default`) | present (`device auto`, `dtype default`; app edit-25 clone used int8 → **we use `default` for BF16**, `default` is lossless per node schema) |
| Resolution | `ResolutionSelector` 1:1 Square, 1 MP, multiple 8 → 1024×1024; native 2K (2048×2048); multiples of 32; `resolution` total pixel budget ~1024, aspect preserved | edit output **follows image_1**; `resolution` budget default 1024 (0 = no resize); custom_size off; app default 1024×1024; aspect preserved |
| prompt enhancer | `refine_prompt`/`thinking` optional **`TextGenerateV2` + `pe_t2i`** enhancer; **off** in template; **this app has no such node** | `pe_i2i` enhancer; off; no such node in app |
| LoRA | **none in official template** | **none** |

### Template-vs-task conflict (honest note)

Task context says "official repo Qwen/Qwen-Image-2.1 (diffusers BF16) example uses **40 inference steps**", and the template's own `Note: Usage` says "official pipeline uses about 40-50 with euler; this template starts at 25." **Authoritative ComfyUI KSampler = steps 25 / cfg 1 / euler / simple** (explicitly required: template values; `settings==workflow`; `steps setting default = template steps`). We wired **25**. The appended Thai chat-strength strings still use the task-required phrasing "เทียบเท่า 40 สเต็ป" (quality ~40-step, runs at 25 default) per instruction; flagged as wording-only.

### Encoder choice (justification)

Template's main encoder is `qwen3vl_8b_int8_convrot`. But this app's catalog + **existing** Qwen-Image-2.1 presets (`qwen-image-21`, `qwen-image-21-edit-25`, …) use **`qwen3vl_8b_w4a8.safetensors`** (installed, 5.88 GB; context verified installed under `C:\Users\Public\AI Playground\resources\models\ComfyUI\...`, int8 variant also present). Per instruction: *keep encoder = template's main text encoder if it matches existing `qwen3vl_8b_w4a8` entry, else use matching existing catalog encoder and justify*. `qwen3vl_8b_int8_convrot` ≠ `qwen3vl_8b_w4a8`, so we **reuse existing `qwen3vl_8b_w4a8` catalog entry** (CLIPLoader type `qwen_image`, `device cpu`, existing app convention "encoder off XPU"), **not** duplicate. The `pe_t2i`/`pe_i2i` 9.5B enhancer encoders are for the optional `TextGenerateV2` prompt-enhancer node this app does not have → **not** included. Required model = existing catalog entry; nothing new downloaded for encoder.

### VAE
`Comfy-Org/Qwen-Image-2.1/vae/qwen_image_2.1_vae_bf16.safetensors` — reuse **existing** catalog entry; nothing duplicated.

## Already-have-int8 finding (do not touch)

We **already** have Qwen-Image-2.1 in Comfy-Org int8_convrot form (installed under `C:\Users\Public\AI Playground\resources\models\ComfyUI\...`): diffusion `qwen_image_2.1_int8_convrot.safetensors` (7.26 GB), encoders `qwen3vl_8b_w4a8.safetensors` (6.31 GB) + int8 variant, vae bf16 `qwen_image_2.1_vae_bf16`. Existing presets **untouched**: `qwen-image-21` (Gen Lightning 4-step cfg1), `qwen-image-21-edit` (Lightning 4-step), `qwen-image-21-edit-25` (base int8, 25 steps, no LoRA), `qwen-image-21-edit-rapid-nvfp4`. This work **adds** BF16 alongside; nothing renamed/removed.

## Model catalog entry (surgical)

`model-catalog.json` +1 `unet`:
- `name`: `Comfy-Org/Qwen-Image-2.1/diffusion_models/qwen_image_2.1_bf16.safetensors`
- `repoId` `Comfy-Org/Qwen-Image-2.1`, `filename` `diffusion_models/qwen_image_2.1_bf16.safetensors`, `backend comfyui`, `preset "Qwen-Image-2.1 BF16"`, `gb` **13.25**, `root` `D:\figurine-models`
- `id`: `dW5ldDo6Q29tZnktT3JnL1F3ZW4tSW1hZ2UtMi4xL2RpZmZ1c2lvbl9tb2RlbHMvcXdlbl9pbWFnZV8yLjFfYmYxNi5zYWZldGVuc29ycw==` = base64(`unet::<name>`) — **id derivation verified** from neighboring entries + `tests/krea2-noct.test.js` pattern + `qwen-catalog` scheme.
- `installedPath()` = `D:\figurine-models\unet\Comfy-Org---Qwen-Image-2.1\diffusion_models\qwen_image_2.1_bf16.safetensors`. ComfyUI sees it as `Comfy-Org---Qwen-Image-2.1\diffusion_models\qwen_image_2.1_bf16.safetensors` via `extra_model_paths.yaml` `figurine_d` (`base_path D:\figurine-models`, `diffusion_models` + `unet`) — **mirrors NVFP4 D: precedent**; Lightning-LoRA NOT added.

## Download evidence

App's own mechanism (`POST /api/models/download {id}` → `startDownload` → `worker/fast_download.py`, 16 parallel range chunks, HF LFS sha256 verify; same path as Models page):
- target `D:\figurine-models\unet\Comfy-Org---Qwen-Image-2.1\diffusion_models\qwen_image_2.1_bf16.safetensors`
- status `done`, percent 100; log line: `installed D:\...\qwen_image_2.1_bf16.safetensors (14230280616 bytes, sha256 verified: True)`
- **final byte size on disk = 14,230,280,616** (matches context; `Get-Item .Length`), partials `.partN`/`.lock`/`.assembling.*` cleaned by downloader.
- `GET /api/presets/qwen-image-21-bf16/requirements` → **`{"presetId":"qwen-image-21-bf16","missing":[],"totalGB":0}`** (diffusion entry satisfied on D:; w4a8 + vae already installed). Also `GET /api/presets/qwen-image-21-edit-bf16/requirements` → missing=[].

## Presets (surgical, 2 inserts; ~45→46 presets)

### `qwen-image-21-bf16` — "Qwen-Image-2.1 BF16" (`create-images`, image)
Clone `qwen-image-21` structure, **no Lightning LoRA node**, KSampler `model←UNETLoader`, **no `QwenImage21Cache`** (matching `qwen-image-21`; official cache is present in template but gen int8 clone doesn't need it — see concerns), UNET→bf16, KSampler **25/1/euler/simple/denoise1**, `TextEncodeQwenImage21` neg `""` resolution 1024 + empty latent 1024²b1, safety 0. `requiredModels` exactly 3: bf16 unet (D:) + w4a8 clip + vae. Settings: prompt/seed **-1**/steps **25** (hidden)/resolution **1024x1024**/batch **1**/preview **true**/Safety Check **0**; `unsupported:false`.

### `qwen-image-21-edit-bf16` — "Qwen-Image-2.1 BF16 Edit" (`edit-images`, image, `uploadImage:true`)
Clone `qwen-image-21-edit-25` structure: `LoadImage`→`TextEncodeQwenImage21` (`images.image_1` autogrow + `vae` + `negative_prompt:""` + resolution 1024 + default `<image1>`)→KSampler→VAEDecode→SaveImage, `QwenImage21Cache(dtype default, device auto)`, **no LoRA**, UNET→bf16, KSampler **25/1/euler/simple/denoise1**. `requiredModels` exactly 3. Settings mirror edit-25 + **Batch Size 1**: Input Image / prompt / Vividness 1 / seed **-1** / steps **25** (hidden) / **CFG `stringList` ["1","2.5"] default "1"** (default == template cfg **1**) / resolution 1024x1024 / preview / Safety Check 0. `unsupported:false`.

## Server wiring (surgical)

- `server.js` **`imageParams`**: `qwen-image-21-bf16` **NOT** added to Lightning force case (`qwen-image-21`→4/1 stays only for `qwen-image-21`); **not forced**; `body.steps`/`body.cfg` pass through as generic; **workflow/template defaults rule when absent**; comment documents. `comfy.buildWorkflow` already injects prompt/seed/steps/cfg/resolution for `TextEncodeQwenImage21` + `KSampler` unchanged.
- `server.js` **`editParams`**: new `if (presetId==="qwen-image-21-edit-bf16") return {...params, prompt: withRef(params.prompt)}`. **No `pickCfg(1|2.5)`, no steps pin, no cfg forcing** (template cfg **1**, not 4-ish); `withRef` `<image1>` handling **copied from `qwen-image-21-edit-25`** (empty→`<image1>`, append if missing, no doubling) because same `TextEncodeQwenImage21` edit flow; body steps/cfg pass through. Generic denoise clamp unaffected (no mask node).
- **Chat `isQwenEdit()` (public/chat.js)**: `qwen-image-21-edit-bf16` **intentionally excluded** (not added). `isQwenEdit` sends `cfg: cfgValue()` = **1|2.5** + resets `chatCfg`→1; server has **no cfg forcing** for this preset, so a chat `cfg:2.5` would silently override **template cfg 1**. Excluding it ⇒ chat sends **no cfg** ⇒ **template cfg 1 in chat too**. (chat still injects prompt; `<image1>` added server-side; vividness not sent for this id.) Documented in-code.
- **PC `settingKey` (public/index.html)**: added `"CFG": "cfg"`. PC `collectParams` keys by **label**, not `settingName`. Before, `settingKey("CFG")`→`cFG` (not read by server). `qwen-image-21-edit-25` `CFG` only worked because default is 1 + server `pickCfg` fallback 1. Now **`CFG`→`cfg` actually carries**; label-keyed PC `CFG`→`cfg`→`editParams`→`comfy`. **CFG default `"1"` == template cfg 1**; PC `CFG` `stringList` `["1","2.5"]` → sends `"1"`/`"2.5"`; `comfy` `Number()`. Verified edit-25 path unaffected; test pins `"CFG":"cfg"`. (Separate from the `chat.js` `isQwenEdit` path which excludes bf16.)
- **`unsupported`**: NOT set — **both smokes passed on Intel Arc XPU** (see below). No Thai `unsupportedReason` needed.

## Chat picker (public/chat-context.js)

`MODEL_STRENGTHS` (Thai, matching neighbors; **not** touched existing int8 entries; no unsupported leak since `unsupported:false`):
- `qwen-image-21-bf16`: "เด่นเรื่องสร้างภาพจากข้อความ BF16 คุณภาพสูงเทียบเท่า 40 สเต็ป ไม่มี Lightning เริ่มต้น 25 ตามเทมเพลตบน Intel Arc"
- `qwen-image-21-edit-bf16`: "เด่นเรื่องแก้ภาพ BF16 คุณภาพสูงเทียบเท่า 40 สเต็ป ไม่มี Lightning เริ่มต้น 25 ตามเทมเพลตบน Intel Arc"
Grouping via existing `groupPresets`: **Gen → "Image Gen"** (`create-images`), **Edit → "Image Edit"** (`edit-images`); verified by test. (Wording says "เทียบเท่า 40 สเต็ป" per instruction; actual KSampler default = template 25.)

## Smoke gates (queue-idle only)

`GET /api/jobs/queue` checked **before each smoke**; required `running=0 && queued=0`. A pre-existing **user job** (`qwen-image-21-edit-25`, then `lustify-sdxl-inpaint`) was active; we **polled up to ~10 min**, waited for `running:0 queued:0` + ComfyUI `/queue` empty, and did smokes **at the very end after other work**. Restart requirement honored: `node --check server.js`, app server restarted (fresh `node server.js`, ComfyUI respawned `--input-directory <repo>/data/comfy/input`), **restart only when idle**. Stall-timeout (comfy.js) **not shortened**; slow-but-advancing runs continued. (Long smokes ran as background jobs while independent work continued; verdicts read after completion.)

### Gen BF16 smoke — **PASS**
- preset `qwen-image-21-bf16`, prompt "a small red cube on a white table, studio light" (benign), `resolution 512x512`, `seed 12345`, **steps 25 (template)**, safetyCheck 0.
- queue idle before; status `queued→running→done`; **progress completion** (ComfyUI 25/25); **duration ~246s**; output **PNG 512×512** (valid PNG, ~212 KB); `GET /api/jobs/<id>/image` 200. (This model does not support image input here, so output verified by PNG structure/dimensions, not visual readback.) **No OOM. No errors.**

### Edit BF16 smoke — **PASS**
- preset `qwen-image-21-edit-bf16`, **small repo PNG source** `edit-compare-suit.png`, prompt **"change background to a sunset beach"** (official example, benign), `resolution 1024x1024`, `seed 12345`, **steps 25 (template)**.
- queue idle before; `queued→running→done`; **duration ~820s** (~13.7 min; BF16 7B + reference on 16 GB XPU, heavy offload — slow but advancing, not aborted); output **PNG 1056×992** (edit output follows source aspect; `resolution`=1024 budget, not forced square), ~1.88 MB. **No OOM. No errors.**
- (An initial failed attempt was **not** a preset defect: my isolated smoke instance used a separate `DATA_DIR`, staging the source to a dir ComfyUI wasn't reading → `Invalid image file`. Re-run on the real app `DATA_DIR=repo/data` (`server` `inputDir` == comfy `--input-directory`) passed. Recorded honestly.)
- prompt sent to `TextEncodeQwenImage21` = `"change background to a sunset beach <image1>"` (server `withRef`); template `<image1>` reference preserved.

## Tests

`tests/qwen-image-21-bf16.test.js` (wired into `npm test`, package.json), krea2-noct pattern:
- catalog: id derivation `base64(unet::name)`, type/name/repo/filename, **gb 13.25**, **root `D:\figurine-models`**, **installedPath under D:...\unet\Comfy-Org---Qwen-Image-2.1\diffusion_models\qwen_image_2.1_bf16.safetensors**; existing w4a8+vae reused, no duplicate.
- both presets: name/category/mediaType/**uploadImage for edit**, `unsupported:false`, no variants, **requiredModels exact** (3); UNET bf16 + ComfyUI name; CLIPLoader `qwen_image`+w4a8; VAE bf16; `TextEncodeQwenImage21`; `images.image_1` autogrow; KSampler wiring.
- **workflow sampler == template values hardcoded with citation comments to `image_qwen_image_2_1_t2i.json` + `image_qwen_image_2_1_image_edit.json`** (25/1/euler/simple/denoise1); **settings == workflow defaults**; **no LoRA node in either**.
- **requirements endpoint missing iff bf16 file absent** (`/api/presets/qwen-image-21-bf16/requirements`, `/api/presets/qwen-image-21-edit-bf16/requirements`); `/api/models` exposes it.
- **buildWorkflow prompt injection unchanged**; `<image1>` preserved; LoadImage wired; steps/cfg untouched when not passed.
- server `imageParams`/`editParams` (not Lightning-forced; no pickCfg; withRef; passthrough; no `<image1>` doubling); **PC `"CFG"→cfg`** mapping; **chat grouping** Image Gen/Image Edit + MODEL_STRENGTHS + BF16.
- `tests/edit-presets-defaults.test.js`: added `qwen-image-21-edit-bf16` (enumeration + supported pins; UTF-8 unchanged).

**Run**: targeted `node tests/qwen-image-21-bf16.test.js` + `node tests/edit-presets-defaults.test.js` + **full `npm test`** — **all green**. glb-import RAM flake: not hit this run (re-run-once policy applies). chat-ui standalone hang-after-PASS is pre-existing; chat-ui not in `npm test`.

## Files changed

- `model-catalog.json` (+1 unet, D:, gb13.25, id base64 unet::)
- `preset-catalog.json` (+2 presets, surgical anchors; no reserialize)
- `server.js` (`imageParams` comment; `editParams` bf16 case + comment)
- `public/chat.js` (`isQwenEdit` comment; id NOT added)
- `public/chat-context.js` (+2 `MODEL_STRENGTHS`, Thai)
- `public/index.html` (`settingKey` `"CFG":"cfg"`)
- `tests/qwen-image-21-bf16.test.js` (new)
- `tests/edit-presets-defaults.test.js` (+supported +enumeration)
- `package.json` (`npm test` +new test)
- `docs/superpowers/qwen-image-21-bf16-report.md` (this)
Encoding **UTF-8 / LF**; `git diff` checked — **no Thai mojibake**. No new npm deps. No new downloads besides the one BF16 file (~14 GB; ~116 GB free on D:). **No Playground/C: model touched; no int8 touched.**

## Concerns

- **Speed / OOM honesty**: BF16 7B on **Intel Arc 16 GB XPU** works but is slow: Gen ~246s @512²; Edit ~820s @~1MP + reference; ComfyUI reports ~19–21 s/it + heavy RAM pressure/offload on edit. Not OOM. `unsupported` stays **false**. Stall-timeout intact. (Not faked.)
- **Template steps=25 vs context "official 40"**: followed authoritative ComfyUI template (25). Note `qwen-image-21-edit-25` precedent (25) consistent. Official template's own note says ~40-50 possible. **User can raise steps** (setting exposed). Chat-strength wording "เทียบเท่า 40 สเต็ป" is task-mandated phrasing, actual default 25. Honest discrepancy; recommend confirming intended default if 40 is strictly required.
- **Edit output not forced square**: template `resolution`=budget + `custom_size` off ⇒ output follows source aspect (smoke 1056×992 @1024 budget). Gen forces latent 1024². Expected per template; not a bug. (`resolution` setting maps to app-allowed 512/768/1024/1536.)
- **QwenImage21Cache**: gen preset omits it (clone `qwen-image-21`); edit includes it `dtype default`. Both smokes passed. If stricter "match template" is wanted, add cache node to gen too — no behavior issue seen.
- **QwenImage21Cache dtype for BF16 = `default`** (lossless; node schema options default/int8/int4; template `default`; edit-25 int8 NOT carried over). 
- **CLIPLoader `device:cpu`** (app convention "encoder off XPU while DiT loads"; template `default`). w4a8 chosen over template `qwen3vl_8b_int8_convrot` per instruction + existing catalog.
- **PC `cFG` bug fixed**: `settingKey("CFG")`→`cFG`; added `"CFG":"cfg"`. Verified edit-25 path still green. (`settingName` itself is NOT consumed at runtime; PC keys are labels → `settingKey`.)
- **`batchSize` on edit**: included (mirrors deliverable list; **nothing in server/comfy reads `batchSize`** — inert, same as existing presets; workflow `batch_size` for gen =1; edit has no latent batch). Default 1. Honest gap, pre-existing.
- **`<image1>`**: server `withRef` adds it; template also says use `<image1>`. Chat excludes bf16 from `isQwenEdit` (no cfg override), NOT from `<image1>`. 
- **Vividness**: edit has it (mirror edit-25); `comfy` appends `vividnessSuffix` to `TextEncodeQwenImage21.prompt`; PC sends `vividness`; chat sends `vividness` **only** for `qwen-image-21-edit`, so PC-only for this preset. (Pre-existing chat limitation.)
- **Restart note**: I restarted the app server (mine). I did **not** assume hidden env; relied on repo `.env` `COMFY_TOKEN` + defaults (`PORT 3000`, `DATA_DIR repo/data`, `COMFY_*` defaults, `PLAYGROUND_MODELS` Playground); verified `missing=[]`. (Secrets in `.env` **not** read/printed/committed.) A pre-existing user session was on `:3000`; restart done only when idle; nothing of the user's was disturbed; my edits loaded. If your app server has custom env (`MODEL_PYTHON`, `DOWNLOAD_PARTS`, `COMFY_LOWVRAM`, `COMFY_URL`, `PLAYGROUND_MODELS`, `DATA_DIR`, `PORT`…), re-apply it on restart.
- **SafetyChecker**: kept (safety 0 → bypassed by `comfy.buildWorkflow`, reconnects to image); negative `""`; cfg1. NSFW not relevant here.
- **`unsupportedReason`**: left absent/`false`; nothing needed.

## LUSTIFY removal

Human decision (2026-12-07, after this task): **delete LUSTIFY entirely — preset, catalog entry, strength entry, tests, and model files on D:.** Reason: user judged results poor (inpaint left gray shirt on shoulders/sleeves outside mask; not good enough to keep).

- **Freed bytes**: model file `lustifySDXLNSFW_v20-inpainting.safetensors` = **6,938,078,610 bytes** (6.94 GB); plus a 1-byte `.lock` sibling; **total freed 6,938,078,611**. Resolved `installedPath()` **before** catalog removal; **asserted resolved path under `D:\figurine-models`** (abort if not); nothing outside it touched; no other D: files touched; nothing under HF cache touched.
- **Deleted paths** (exact):
  - `D:\figurine-models\checkpoint\andro-flock---LUSTIFY-SDXL-NSFW-checkpoint-v2-0-INPAINTING\lustifySDXLNSFW_v20-inpainting.safetensors`
  - `D:\figurine-models\checkpoint\andro-flock---LUSTIFY-SDXL-NSFW-checkpoint-v2-0-INPAINTING\lustifySDXLNSFW_v20-inpainting.safetensors.lock`
  - `D:\figurine-models\checkpoint\andro-flock---LUSTIFY-SDXL-NSFW-checkpoint-v2-0-INPAINTING` (empty dir removed; `Test-Path` False)
- **preset-catalog.json**: spliced out entire `lustify-sdxl-inpaint` object (line-splice; no whole-file reserialize; JSON parses; presets 45→44).
- **model-catalog.json**: removed lustify checkpoint entry (type `checkpoint`, id base64 `checkpoint::andro-flock/LUSTIFY-SDXL-NSFW-checkpoint-v2-0-INPAINTING/lustifySDXLNSFW_v20-inpainting.safetensors`, root `D:\figurine-models`, gb 6.94); models 83.
- **public/chat-context.js**: removed `lustify-sdxl-inpaint` MODEL_STRENGTHS entry.
- **server.js**: generate-edit comment naming lustify as mask example reworded generic ("mask-consuming presets"). **Generic infra retained**: inpaint mask painter (chat), `mask` upload field, no-mask safe default (full-BLACK + denoise 0.6), `editParams` denoise clamp, `comfy.buildWorkflow` mask-LoadImage wiring — all dormant for future mask presets. NOT ripped out. (No krea2-noct-edit note here; that preset removal is separate.)
- **Tests**: deleted `tests/lustify-sdxl-inpaint.test.js`; removed from `npm test` chain; `tests/edit-presets-defaults.test.js` removed lustify supported + enumeration + lustify pins; **chat painter Part-2 VM fixtures keep a LOCAL stub** `lustify-sdxl-inpaint` (mask-LoadImage workflow; no real catalog entry / no strength assertion on it); krea2/chat-flow example ids → `flux2-klein-4b-edit`; any presetStrength checks use real strength-map id `flux2-klein-4b-edit`.
- **Verify**: `GET /api/presets/lustify-sdxl-inpaint/requirements` → **404**; `GET /api/models` no lustify; `Test-Path` file+dir = False; catalogs parse; `npm test` green (chat-ui standalone hang-after-PASS pre-existing; not in npm test); `tests/chat-flow.test.js` + `tests/chat-ui.test.js` targeted green. Encoding UTF-8/LF; no mojibake; surgical edits (no whole-file reserialize). Model files/catalog on C:/Playground + other D: entries untouched.
- **Krea2-Noct-Edit removal** (separate prior commit `chore: remove Krea2 Noct Edit preset`): preset removed; `krea2-noct` T2I + shared models untouched; no model files deleted; one-line note appended to `docs/superpowers/edit-model-defaults-audit.md`.

## Realistic model highlight

Chat custom model dropdown only (PC page native `<select>` unchanged — option coloring is unreliable cross-browser, out of scope): the three models proven most realistic in outfit-edit tests (suit-test images 156/157/158) — `qwen-image-21-edit-25`, `flux2-klein-4b-edit`, `flux-kontext` — get a soft-green tinted row (`.chatModelItem.isRealistic`, hover/active variants keep the selected ✓ visible) plus a small green pill tag with dot `สมจริง` (`.chatModelRealTag`, textContent only). Single source of truth in `public/chat-context.js`: exported `REALISTIC_MODEL_IDS` + `isRealisticModel(id)` (exactly these three ids; BF16/Krea/etc. out of scope). `public/chat.js` `appendModelItem` feature-checks `ChatContext.isRealisticModel` — Recent-section items use the same render path and are highlighted too. Tag is `flex:none`; strength tag on realistic rows shrinks (`flex:1 1 auto; min-width:0`) so name/strength ellipsis and the 390px panel clamp are preserved. Tests: `tests/chat-ui.test.js` pins (exact ids/helper + CSS classes) and `tests/chat-flow.test.js` scenario D7 (three ids tagged, `krea2-noct` control untagged); `chat-context` standalone keeps only its pre-existing `realvisxl-v5` failure.

## Timeout extension

Human request 2026-12-07 after a BF16 edit job (`qwen-image-21-edit-bf16`, 1024, 25 steps) hit the first-step timeout at 1680s (old budget: 180s load + 25×60s×1.0). Stall-based logic unchanged — only the numbers grow (BF16 14GB model under RAM pressure legitimately takes >9min for early steps).

| Value | Old | New |
|---|---|---|
| `generationTimeoutMs` load/base term | 180000 (180s) | 600000 (10 min) |
| `generationTimeoutMs` upper clamp | 45 min | 90 min |
| `generationTimeoutMs` floor | 10 min | 10 min (unchanged) |
| `HARD_CAP_MS` (comfy.js) | 2700000 (45 min) | 5400000 (90 min) |
| `STALL_MAX_MS` | 600000 (10 min) | 900000 (15 min) |
| `STALL_MIN_MS` | 180000 (3 min) | 180000 (unchanged) |
| jobs.js `timeoutFor` preset branch | 45 min | 90 min (aligned with comfy hard cap) |

BF16 edit case (25 steps, cfg1, 1024²): budget 1680s → **2100s** (600s + 25×60s×1.0); stall = clamp(2100/3 = 700s, 180s, 900s) = **700s**. hunyuan-xpu branch and `RUN_TIMEOUT_MS` default in jobs.js unchanged. No generation smokes submitted for this change (unit-verified; user retries their job).
