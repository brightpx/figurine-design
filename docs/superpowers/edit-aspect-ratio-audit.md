# Edit-mode aspect-ratio audit

Requirement: in edit mode every model must output the same aspect ratio as
the input image — never a forced square.

## How sizing can go wrong (verified in `comfy.js` at HEAD)

`comfy.buildWorkflow` applies the chat/PC `resolution` param (chat default is
a single square size such as `"1024"`; PC sends e.g. `"1024x1024"`):

- Lines 217–224: numeric `width`/`height` on latent/scheduler classes
  (`EmptyLatentImage`, `EmptyFlux2LatentImage`, `EmptySD3LatentImage`,
  `EmptyHiDreamO1LatentImage`, `Flux2Scheduler`, …) are overwritten with the
  requested resolution. **Linked** dims (`[node, slot]` arrays) are skipped —
  this rule still holds at HEAD.
- Lines 201–203: `TextEncodeQwenImage21.resolution` is a single pixel
  **budget** (rectangular sizes map to `round(sqrt(W*H)/32)*32`); the encode
  node derives the latent from the input image at that budget.
- Lines 204–207 (nuance): `IntMathOperation` nodes titled `width`/`height`
  with a **numeric** `a` also get overridden. In `flux-kontext` /
  `flux2-klein-edit` those IntMath nodes feed only the unused
  `on_false` branch of an `InversionDemoLazySwitch` whose switch is true, so
  the live latent path is the `GetImageSize` branch. The empirical smokes
  below confirm this under a hostile square resolution.

Consequence: any preset whose latent canvas is a literal number is forced
square by the resolution param, regardless of the input.

## Per-preset verdicts (category `edit-images`, `mediaType: image`)

| Preset | Sizing source before | After | Verdict |
|---|---|---|---|
| `flux-kontext` | Linked: `EmptySD3LatentImage[15]` ← `GetImageSize[38]` on `FluxKontextImageScale[26]` (lazy-switch `on_true`); IntMath fallback unused | unchanged | already correct |
| `flux-kontext-nsfw` | Same graph as `flux-kontext` (+ JD3 model-only LoRA) | unchanged | already correct |
| `flux2-klein-edit` | Linked: `EmptyFlux2LatentImage[8]` + `Flux2Scheduler[7]` ← switches ← `GetImageSize[33]` on `ImageScaleToTotalPixels[12]` (1MP, steps 16); IntMath fallback unused | unchanged | already correct |
| `flux2-klein-4b-edit` | **Literal 1024×1024** on `Flux2Scheduler[11]` and `EmptyFlux2LatentImage[13]`; reference went through `ImageScaleToTotalPixels[5]` (~1MP, aspect kept) into `ReferenceLatent`, but the latent canvas was the square literal | Linked: new `GetImageSize[19]` on scaler[5] → scheduler[11] + latent[13] (`width=[19,0]`, `height=[19,1]`); scaler `resolution_steps` 1→16 (mirrors `flux2-klein-edit`, same model family) | **fixed** |
| `qwen-image-21-edit` | Budget: `TextEncodeQwenImage21[5].resolution=1024`; sampler latent = encode node slot 2, input-sized | unchanged | already correct |
| `qwen-image-21-edit-25` | Budget (same encode-node flow) | unchanged | already correct |
| `qwen-image-21-edit-bf16` | Budget (same encode-node flow) | unchanged | already correct |
| `sketchtophoto-hd` | **Literal 896×896** `EmptyLatentImage[5]`; no scaler / `GetImageSize` linkage; Canny read the raw upload | Linked: new `ImageScaleToTotalPixels[30]` (1MP, steps 8 = SDXL multiple) after `LoadImage[15]`; Canny[20] and new `GetImageSize[31]` both read [30]; latent[5] dims link [31] (sampler still 20 steps / cfg 6) | **fixed (structure)** — empirical smoke blocked, see below |
| `upscale` | Scale-by: `ImageScaleBy` factor = `PrimitiveFloat(2)/4` after RealESRGAN ×4 — ratio preserved by construction | unchanged | already correct by construction |

Node-input linkability was verified against ComfyUI `object_info`
(http://127.0.0.1:49001): `EmptyFlux2LatentImage`, `Flux2Scheduler`,
`EmptyLatentImage`, `GetImageSize`, `ImageScaleToTotalPixels` all exist;
links into latent/scheduler INT inputs are the pattern already used by
`flux-kontext` / `flux2-klein-edit`. No sampler, steps, cfg, denoise or model
changes. No `comfy.js` change was needed.

## Empirical verification (hostile square resolution)

Serial smokes via `POST /api/generate-edit` of
`fictional-base.jpg` (768×1024, ratio 0.75) with `resolution: "1024x1024"`,
prompt “Change the background to a soft white studio backdrop”, seed
1234567. Each submission was gated on both the app queue and the ComfyUI
queue being idle (never concurrent with user jobs). Output dims measured
from the saved `data/<jobId>/image.png` with the venv PIL. PASS = output
ratio within ±3% of 0.75.

| Preset | Job id | Output dims | Ratio (Δ vs 0.75) | Duration | Verdict |
|---|---|---|---|---|---|
| `flux2-klein-4b-edit` (fixed) | `7f022ec6-da43-4ada-a2ed-ccb1a0ef902b` | 880×1184 | 0.743 (−0.9%) | 105 s (incl. ComfyUI cold boot) | PASS |
| `flux-kontext` | `7701f9a8-4572-4d6d-bea5-adfc081d05b4` | 880×1184 | 0.743 (−0.9%) | 251 s | PASS |
| `flux-kontext-nsfw` | `1cfb3d62-7c9e-4b04-9103-6089dbcd4496` | 880×1184 | 0.743 (−0.9%) | 331 s | PASS |
| `flux2-klein-edit` | `b502c3aa-e48d-494a-93e2-f42b1186b78d` | 880×1184 | 0.743 (−0.9%) | 281 s | PASS |
| `qwen-image-21-edit` | `0c6743f3-2fee-4f04-abfb-a69d84094d72` | 896×1184 | 0.757 (+0.9%) | 402 s | PASS |
| `qwen-image-21-edit-25` | `b582b7ef-519b-437b-9f10-66aee926096e` | 896×1184 | 0.757 (+0.9%) | 663 s | PASS |
| `qwen-image-21-edit-bf16` | `52ebeb43-fa5b-4d15-9762-501bee0f81e6` | 896×1184 | 0.757 (+0.9%) | 733 s | PASS |
| `sketchtophoto-hd` (fixed) | — (HTTP 409) | — | — | — | BLOCKED: missing ControlNet model file |
| `upscale` | — (HTTP 409) | — | — | — | BLOCKED: missing RealESRGAN model file |

Every runnable preset preserved the input ratio under the worst-case square
resolution. The two formerly-literal presets behave as intended:
`flux2-klein-4b-edit` is proven empirically; `sketchtophoto-hd` is proven
structurally (links pinned + `buildWorkflow`/`object_info` validated) and
needs one empirical re-run once its ControlNet file is installed.

Blocked smokes: `sketchtophoto-hd` and `upscale` cannot run on this machine
— their model files are absent (no downloads were made, per constraints):

- `GET /api/presets/sketchtophoto-hd/requirements` → missing
  `stabilityai/control-lora/control-LoRAs-rank128/control-lora-canny-rank128.safetensors`;
  ComfyUI `object_info` shows `ControlNetLoader` with an empty option list;
  no canny file under any model root (`AI Playground …/ComfyUI/models`,
  `…/resources/models`, `D:\figurine-models`).
- `GET /api/presets/upscale/requirements` → missing
  `Comfy-Org/Real-ESRGAN_repackaged/RealESRGAN_x4plus.safetensors`;
  `UpscaleModelLoader` options are likewise empty.

For those two presets the linked-dims structure is proven by
`buildWorkflow` + `object_info` validation (no missing classes, no dangling
links) and pinned in tests; the empirical aspect check must be re-run once
the files are present. `upscale` additionally preserves ratio by
construction (scale-by factor).

## Unsupported presets (exempt)

| Preset | Reason | Aspect note |
|---|---|---|
| `inpaint` | unsupported: broken graph (missing nodes/loaders) | n/a |
| `outpaint` | unsupported: empty workflow | n/a |
| `colorize` | unsupported: `DDColor_Colorize` not installed | n/a |
| `copyface` | unsupported: `ReActorFaceSwap` not installed | n/a |
| `qwen-image-21-edit-rapid-nvfp4` | unsupported: NVFP4 GGUF rejected on XPU | literal 1024² latent noted; exempt while unsupported (would need the same linking if ever enabled) |
| `qwen-image-2511-edit-nsfw` | unsupported: XPU access violation loading the ~19GB model | **already aspect-correct by construction**: sampler latent comes from `VAEEncode[7]` ← `FluxKontextImageScale[6]` ← `LoadImage[5]`; there is no literal latent canvas, so no edit was needed |

## Category-tagged 3D presets (out of scope)

`3d-image-to-model`, `pixel3d-trellis` and `hunyuan3d-21` also carry
`category: "edit-images"` in the catalog, but their `mediaType` is
`model3d` and they output 3D meshes, not images (the chat picker already
groups them under “3D” by mediaType, `public/chat-context.js`). The
image-aspect requirement does not apply; they were excluded from the image
smokes. (`hunyuan3d-21`’s catalog workflow is empty; it runs via its own
engine.)

## Tests

`tests/edit-presets-defaults.test.js` now pins, per supported image-edit
preset (including the previously unpinned `flux-kontext-nsfw` clone):

- the aspect sizing source (`linked` / `budget` / `scale-by`);
- no literal latent/scheduler dims anywhere in a supported preset;
- the exact link chains for the two fixed presets
  (scaler → `GetImageSize` → latent/scheduler; sketch Canny fed by the same
  scaler output);
- hostile-resolution builds: with `resolution: "1024x1024"` linked presets
  keep their exact input links; Qwen budget presets map 1024×1024 → budget
  1024 and 512×768 → budget 640 with no literal canvas appearing;
- `tests/new-image-presets.test.js` node-count pin for
  `flux2-klein-4b-edit` updated 18 → 19 (the added `GetImageSize` node).

Full `npm test` passes (all suites, including `glb-import` on first run).

## Files changed

- `preset-catalog.json` — `flux2-klein-4b-edit` (link scheduler + latent to
  a new `GetImageSize[19]`; scaler steps 1→16) and `sketchtophoto-hd`
  (new scaler[30] + `GetImageSize[31]`; Canny + latent rewired). Surgical
  line edits only; no reserialization.
- `tests/edit-presets-defaults.test.js` — aspect pins above.
- `tests/new-image-presets.test.js` — node-count pin 18→19.

Commit: `fix: preserve input aspect ratio in all edit presets`.
