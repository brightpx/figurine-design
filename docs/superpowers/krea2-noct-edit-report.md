# Krea2 Noct Edit preset — implementation report

## What was implemented

New img2img edit preset **`krea2-noct-edit` ("Krea2 Noct Edit")**, inserted in
`preset-catalog.json` immediately after the `krea2-noct` entry, mirroring the
`flux2-klein-4b-edit` / Qwen-Edit UI pattern. Krea 2 has no reference
conditioning, so this is *traditional* img2img.

### Preset shape (as approved)
- `id: "krea2-noct-edit"`, `name: "Krea2 Noct Edit"`, `category: "edit-images"`,
  `mediaType: "image"`, `unsupported: false`, `unsupportedReason: null`,
  `uploadImage: true`, `variants: []`.
- Description / ExtendedDescription (English, house style): img2img edit with
  Krea Noct V4 on Intel Arc; upload a photo, describe the change in a
  full-sentence caption; traditional img2img (no reference conditioning);
  fixed denoise 0.6 (now user-adjustable, see below); source auto-resized to at
  most ~1 megapixel, aspect preserved; same models as the text-to-image tab; no
  extra download.
- `requiredModels`: identical 3 to `krea2-noct` —
  unet `Noctaluna/Krea2-Noct-Uncensored/KreaNoct_V4_int8_convrot.safetensors`,
  clip `Comfy-Org/Krea-2/text_encoders/qwen3vl_4b_fp8_scaled.safetensors`,
  vae `Comfy-Org/Krea-2/vae/qwen_image_vae.safetensors`.
- `settings` (mirror `flux2-klein-4b-edit` + `krea2-noct`):
  Input Image (`type:"image"`, `nodeTitle:"Load Image"`, `nodeInput:"image"`);
  Prompt; Seed (-1); Inference Steps (8, `displayed:false`); Batch Size (1,
  hidden); Show Preview (true); Safety Check (0, `nodeTitle:"SafetyCheckerStrength"`,
  `nodeInput:"b"`, mirror T2I); **no Resolution setting** (size follows source,
  capped by the scale node); plus **Denoise** (see addendum). 
- `workflow` (11 nodes, exactly as approved):
  1 UNETLoader (Noct DiT `Noctaluna---Krea2-Noct-Uncensored\KreaNoct_V4_int8_convrot.safetensors`, `weight_dtype:"default"`);
  2 CLIPLoader (`Comfy-Org---Krea-2\text_encoders\qwen3vl_4b_fp8_scaled.safetensors`, `type:"krea2"`, `device:"default"`);
  3 VAELoader (`Comfy-Org---Krea-2\vae\qwen_image_vae.safetensors`);
  4 LoadImage (`image:""`);
  5 ImageScaleToTotalPixels (`image:[4,0]`, `upscale_method:"nearest-exact"`, `megapixels:1`, `resolution_steps:1`);
  6 CLIPTextEncode (`text:"change the scene"`, `clip:[2,0]`);
  7 ConditioningZeroOut (`conditioning:[6,0]`);
  8 VAEEncode (`pixels:[5,0]`, `vae:[3,0]`);
  9 KSampler (`seed:0`, `steps:8`, `cfg:1`, `sampler_name:"euler"`, `scheduler:"simple"`, `denoise:0.6`,
    `model:[1,0]`, `positive:[6,0]`, `negative:[7,0]`, `latent_image:[8,0]`);
  10 VAEDecode (`samples:[9,0]`, `vae:[3,0]`);
  11 SaveImage (`images:[10,0]`, `filename_prefix:"AIPG_Image"`).

### Chat picker
`public/chat-context.js` `MODEL_STRENGTHS`: added
`"krea2-noct-edit": "เด่นเรื่องแก้ภาพโฟโต้สมจริงบน Intel Arc 8 สเต็ป"`
next to `krea2-noct`, Thai encoding preserved (UTF-8, no mojibake; verified `git diff`).

### No integration gap
PC edit tab and chat picker are category-driven (`edit-images`); `comfy.js`
`buildWorkflow` already injects `prompt` into `CLIPTextEncode`, sets `LoadImage`
from `inputImage`, and its resolution wiring only touches literal-width/height
`EmptyLatent*`/`Flux2Scheduler` nodes — this preset has none, so linked latents
can't be corrupted. Chat edit gating (`preset.category === "edit-images"` →
`/api/generate-edit`) already covers `krea2-noct-edit`. No server.js change was
needed for the base preset. Confirmed `comfy.js` requires no new node type:
`ImageScaleToTotalPixels`, `VAEEncode`, `ConditioningZeroOut`, `KSampler` are
stock.

## Denoise setting (scope addition, approved)

User-adjustable img2img strength for **krea2-noct-edit only**.

1. **preset-catalog.json** — added to `krea2-noct-edit` settings:
   `{type:"number", label:"Denoise", nodeTitle:"KSampler", nodeInput:"denoise",
   min:0.1, max:1, step:0.01, defaultValue:0.6, displayed:true, modifiable:true}`
   (exact outpaint `Denoise` shape; workflow KSampler `denoise` stays `0.6`,
   the default when no override is sent). `krea2-noct` (T2I) unaffected.
2. **comfy.js `buildWorkflow`** — if `opts.denoise !== undefined`, on
   KSampler-class nodes that already have a `denoise` input, set it to
   `clamp(Number(opts.denoise), 0.1, 1)`; non-finite values are ignored; when
   `opts.denoise` is absent, workflow value (0.6) is untouched. Added right
   after the existing `steps`/`cfg` application; identical behavior otherwise.
3. **server.js** — this repo has no `buildPresetParams`; the split is
   `imageParams` (T2I `/api/generate-image`, `body`) + `editParams`
   (`/api/generate-edit`, `params`). Added shared `clampDenoise`:
   only a finite number passes through, clamped 0.1–1, otherwise dropped.
   Applied in `imageParams` (`body.denoise`) and in `editParams`
   (`params.denoise`, non-Qwen branch). Qwen-Image-2.1 special cases
   (`qwen-image-21`, `qwen-image-21-edit`, `qwen-image-21-edit-25`) untouched.
   `/api/generate-edit` also accepts a top-level `body.denoise` (merged when
   not already in `params`). 

### PC submission path (traced)
public/index.html `renderSettings` renders `Denoise` (number with min+max →
range slider, `data-setting-label="Denoise"`); `collectParams` reads all
`#dynamicSettings [data-setting-label]`; key = `settingKey("Denoise")` →
`denoise` (label-based convention, not `settingName`/`nodeInput`; values sent
as strings); for `uploadImage` presets submit → `fd.append("params",
JSON.stringify(params))` → `POST /api/generate-edit` → server
`JSON.parse(req.body.params)` → `editParams` → `comfy.buildWorkflow`. **No PC
change needed** — `params.denoise` already reaches the server; server clamps
numeric-string "0.6" → 0.6. (`displayed` isn't used to hide rows in this app.)
**Chat**: chat sends only `{prompt, resolution, ...}` for edit presets; it
does not render this setting, so no Denoise value is sent and the workflow
default **0.6** applies. No new chat UI was built (allowed); noted limitation.

### Finding on outpaint (for context)
outpaint's `Denoise` setting has the right shape but currently does **not**
reach any KSampler: comfy.js ignored `opts.denoise`, and outpaint's own
`workflow` is `{}`. The new plumbing (comfy applies `opts.denoise` +
server clamps) is what makes denoise actually work; outpaint itself is
unchanged.

## TDD evidence (RED → GREEN)

**Base preset RED**: `node tests/krea2-noct.test.js` →
`AssertionError: Krea2 Noct Edit preset must exist`.
**GREEN**: `figurine-krea2-noct tests PASS`.
**Chat strength RED**: `AssertionError ... actual: '', expected:
'เด่นเรื่องแก้ภาพโฟโต้สมจริงบน Intel Arc 8 สเต็ป'`. **GREEN** after edit.
**Denoise RED**: `AssertionError ... actual: undefined, expected: true`
(Denoise setting missing). **GREEN** after adding preset + plumbing.

### Tests pinned in tests/krea2-noct.test.js (was already in `npm test`)
Preset: exists / name / category / mediaType / uploadImage / unsupported /
unsupportedReason / variants empty / requiredModels deep-equal T2I 3 /
no `resolution` setting / Input Image + Prompt + Seed(-1) + Inference Steps(8,
hidden) + Batch Size(1) + Show Preview(true) + Safety Check(0,SafetyCheckerStrength,b).
Workflow: LoadImage; ImageScaleToTotalPixels `megapixels:1`,
`upscale_method:"nearest-exact"`, `resolution_steps:1`, fed from LoadImage;
VAEEncode `pixels`←scale, `vae`←VAELoader; no EmptyLatentImage; KSampler
`latent_image==[vaeEncodeId,0]`, `denoise:0.6`, `steps:8`, `cfg:1`, `euler`,
`simple`, `model`←UNETLoader; `negative==[ConditioningZeroOutId,0]`;
ConditioningZeroOut fed from CLIPTextEncode; positive==CLIPTextEncode;
CLIPLoader `clip_name`~qwen3vl_4b_fp8_scaled + `type:"krea2"` + `device:"default"`;
UNETLoader `unet_name`==T2I; VAEDecode←KSampler+VAELoader; SaveImage;
UNET/CLIP/VAE names == T2I entry.
`buildWorkflow`: `{prompt, inputImage}` → LoadImage.image set + CLIPTextEncode
text==prompt; `resolution` passed → latent links intact, `denoise` 0.6 kept,
no `width`/`height` injected, no EmptyLatent; **denoise**: `{denoise:0.45}`→0.45,
numeric-string `"0.45"`→0.45, absent→0.6 kept, `5`→clamp 1, `0.01`→clamp 0.1,
`"abc"`→ignored→0.6.
`GET /api/presets/krea2-noct-edit/requirements`: `presetId`, `missing` reports
Noct DiT iff absent on disk (same pattern as T2I).
Denoise setting pins (default 0.6 / min 0.1 / max 1 / step 0.01 / nodeTitle
KSampler / nodeInput denoise / displayed / modifiable / krea2-noct-edit only).
Chat strength pin.

### Tests run
- `node tests/krea2-noct.test.js` → `figurine-krea2-noct tests PASS`
- `node tests/chat-ui.test.js` → `figurine-chat-ui tests PASS`
- `npm test` → full suite PASS (44/44 incl. krea2-noct, workflow, new-image-presets,
  qwen-image, figurine-ui, pc-log-ui, chat-ui…). Exit 0.
- (`node tests/chat-context.test.js` run manually: **pre-existing failure on
  `main`** `realvisxl-v5 must have a standout strength`; it is NOT part of
  `npm test`, and it fails identically on a clean checkout. Unrelated; not fixed.)

## Smoke test (real generation, end-to-end, app normal job path)

ComfyUI not running initially; app launched it on demand (`comfy.ensure()`),
used real installed Noct stack on `D:\figurine-models` + `C:\Users\Public\AI
Playground\resources\models\ComfyUI`. `/api/presets/krea2-noct-edit/requirements`
→ `missing: []`.

**Command** (`node <tmp>/krea2-noct-edit-smoke.js`, boots `server.start(0)`):
- `POST /api/generate-edit` multipart `presetId=krea2-noct-edit`,
  `fullBody` = existing repo PNG
  `vendor\ai-playground\WebUI\src\assets\image\AcerPhoneWebcam.png` (256×162,
  small, **non-square**; no non-square ≤512px photo exists in repo/data, this
  is "any small image"; a 512×512 photo-ish PNG in data exists for square),
  `params` = `{prompt:"change the lighting to warm golden-hour sunlight and add
  a soft sunset sky in the background", seed:12345, steps:8, cfg:1, batchSize:1}`
  (no `denoise` → workflow default **0.6**).
- poll `GET /api/jobs/<id>` every 3s; output `data/<jobId>/image.png`.
- **Default-denoise run** (after plumbing added): job `80cc5e55-...`, `done`.
  **duration ≈ 615.4 s (~10.3 min)** incl. first ComfyUI boot + model load +
  8-step run. Output `data/80cc5e55-faca-48b7-bf1d-62e3fe937128/image.png`.
  ComfyUI log `8/8 [03:18...]`, `Prompt executed in 293.34 seconds`, no history
  error. Output dims **1280×808 (~1.03 MP)**, aspect **1.584** vs source
  **1.58** — not forced square, ≤ ~1 MP, aspect preserved. (An earlier identical
  run before the Denoise plumbing: job `a8d101a2-...`, done, ~593.8 s.)

## Files changed
- `preset-catalog.json` — inserted `krea2-noct-edit` (+11-node workflow) after
  `krea2-noct`; + `Denoise` setting. Surgical, no reformatting, UTF-8/LF, no
  PowerShell whole-file rewrite; `git diff` checked: no mojibake/`????`.
- `public/chat-context.js` — +1 `MODEL_STRENGTHS` entry. Thai preserved.
- `comfy.js` — `buildWorkflow` applies `opts.denoise` (clamp 0.1–1, `Number`,
  ignore non-finite) on KSampler nodes with a `denoise` input. 
- `server.js` — `clampDenoise`; pass-through in `imageParams` + `editParams`
  (Qwen untouched); `/api/generate-edit` accepts `body.denoise`. (Scope-approved;
  not needed for the base preset.)
- `tests/krea2-noct.test.js` — edit-preset pins + Denoise pins + buildWorkflow
  pins + requirements-endpoint pin + chat-strength pin.
- `docs/superpowers/krea2-noct-edit-report.md` — this report.
No new dependencies, no model downloads, no server.js changes beyond Denoise.

## Commit
`feat: add Krea2 Noct img2img edit preset` (all changes above).

## Self-review
- Workflow matches approved 11-node graph exactly; `denoise:0.6`; no
  width/height; `ImageScaleToTotalPixels megapixels:1`; `ConditioningZeroOut`
  negative; fp8_scaled `krea2` CLIPLoader; same Noct models.
- `buildWorkflow` unaffected when `denoise` absent; resolution can't corrupt
  linked latent (no `EmptyLatent*`/`Flux2Scheduler` nodes; resolution wiring is
  literal-dims-only). Verified `JSON` has no `width`/`height`.
- `editParams` non-Qwen rebuilds `{...params}` and clamps `denoise`; Qwen
  returns byte-identical to before. `imageParams` Qwen early-return untouched.
- `settingKey` label convention confirmed, not `settingName`/`nodeInput`; PC
  range slider emits string `"0.6"`; server `Number()` + clamp; comfy `Number()`.
- Surgical insertion; no whole-file rewrite; no Thai corruption; no new deps.

## Concerns / notes
- Pre-existing `tests/chat-context.test.js` failure on `main`
  (`realvisxl-v5 must have a standout strength`); not in `npm test`; unrelated.
- Requirement named `server.js buildPresetParams`; this repo splits
  `imageParams`/`editParams`. Implemented `clampDenoise` in both rather than
  inventing a `buildPresetParams`. `body.denoise` (top-level) + `params.denoise`
  (nested) both accepted. `clampDenoise` coerces numeric strings (PC sends
  strings) but rejects non-finite.
- Chat does not present/forward `denoise`; workflow default 0.6 applies
  (allowed). No new chat UI.
- Smoke source 256×162 gets **upscaled** to ~1 MP by `ImageScaleToTotalPixels`
  (`megapixels:1`); output ≤ ~1 MP, aspect preserved. "at most ~1 megapixel"
  holds (1280×808 ≈ 1.03 MP after VAE-/8 rounding).
- outpaint's existing `Denoise` setting still isn't wired to a workflow
  (`workflow:{}`, and previously comfy ignored `opts.denoise`); now comfy would
  apply it if a workflow existed. Left outpaint otherwise untouched.
- Smoke is slow (~10 min first boot + 8 steps on Arc 130T); generationTimeoutMs
  floor 10 min applies; observed ~293 s ComfyUI execute + boot.
