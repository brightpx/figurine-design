# Qwen-Image-2.1 on the Local ComfyUI — Design

## Intent / why

The PB chat/PC picker shows `qwen-image-21` as an unsupported placeholder. The user wants it to actually generate images locally on the same Intel Arc XPU setup, with no paid API and no cloud model hosting.

## Goals

- Upgrade the bundled ComfyUI in place from v0.34.0 to a tag that contains `TextEncodeQwenImage21` (v0.37.4, whose git objects are already on disk).
- Preserve the AI Playground XPU environment: `aipg-variant.json`, `.aipg-comfyui-deps.json`, `extra_model_paths.yaml`, `hijacks/ipex_to_cuda`, `comfyui-deps`, and the existing venv.
- Add the four required model files to `model-catalog.json` so the existing on-demand download popup can fetch them from Hugging Face into the Playground model tree.
- Give `qwen-image-21` a real API-format workflow (4-step Lightning, cfg 1) and remove its `unsupported` flag so both the PC tab and mobile chat can select it.
- Verify after the upgrade that the new node is registered and that existing presets still work.

## Non-goals

- No paid API, no cloud generation, no Playground desktop app changes.
- No change to mobile chat UI/endpoints beyond the preset catalog taking effect.
- No rewriting of the bundled ComfyUI's own source or custom nodes.
- No deletion of existing models/images/STLs/logs.

## Anti-goals

- Silently discarding the 14 tracked test-file modifications or the two untracked AI Playground metadata files in the ComfyUI checkout.
- Leaving the app pointing at a model file ComfyUI cannot find (wrong `type` directory).
- Claiming Qwen works if the local runtime cannot actually register the node.

## Constraints / evidence

- Bundled ComfyUI: `C:\Users\Public\AI Playground\resources\ComfyUI`, HEAD `12d52794` (v0.34.0), tags through v0.37.4 present in the local git pack.
- `TextEncodeQwenImage21` is a **core** node in v0.37.x, not a custom node; v0.34.0's `comfy_extras/nodes_qwen.py` does not have it.
- Current working tree has 14 modified tracked test files and 2 untracked config files (`.aipg-comfyui-deps.json`, `aipg-variant.json`) — must be backed up, not discarded.
- ComfyUI XPU variant uses `.venv\Scripts\python.exe` (CPython 3.12.13, torch 2.14.0+xpu, triton_xpu 3.8.0) and `resources\hijacks\ipex_to_cuda`.
- Free disk: ~30 GB; the four Lightning weights total ~17.35 GB.
- Model files (verified via HuggingFace API):
  - `Comfy-Org/Qwen-Image-2.1` → `diffusion_models/qwen_image_2.1_int8_convrot.safetensors` (7,256,783,064 B)
  - `Comfy-Org/Qwen-Image-2.1` → `text_encoders/qwen3vl_8b_int8_convrot.safetensors` (9,350,798,360 B)
  - `Comfy-Org/Qwen-Image-2.1` → `vae/qwen_image_2.1_vae_bf16.safetensors` (675,509,688 B)
  - `lightx2v/Qwen-Image-2.1-Lightning` → `pytorch_lora_weights.safetensors` (67,144,280 B)

## Decisions made by the human partner

- Upgrade the **existing** bundled ComfyUI in place (rather than a side-by-side checkout).
- Downloading ~17 GB with the existing free Hugging Face downloader is acceptable.

## Builder calls (recorded explicitly)

- Back up the dirty tracked files with `git stash push -m pre-qwen-upgrade` (tracked only, so the untracked AI Playground config stays in place), then `git checkout v0.37.4`. Record the stash SHA and the rollback command `git checkout v0.34.0` in the ledger.
- Verify after checkout that `comfy_extras/nodes_qwen.py` contains `TextEncodeQwenImage21`, that the two untracked config files still exist, and that `comfy.ensure()` starts ComfyUI.
- Model catalog entries use `id` = base64(`<type>::<name>`) exactly as the existing entries do; `name`, `type`, `repoId`, `filename`, `preset`, `gb` follow the current schema. Loader node `type` values must match the directories ComfyUI scans under `extra_model_paths.yaml`.
- The preset workflow is API-format JSON (numeric node ids, `class_type`, `inputs`) posted by `comfy.js`, not UI-format graph JSON; wire node outputs with `["<id>", <slot>]` links.
- `unsupported` and `unsupportedReason` are removed from `qwen-image-21`; `requiredModels` lists all four new entries; workflow is stored on the preset.
- Tests pin the catalog entries, workflow node classes/settings, preset flags, and the ComfyUI node registration check via `/object_info`.
- If the v0.37.4 runtime fails to start with the XPU venv, stop and report rather than silently editing ComfyUI internals.

## Left to the human partner

Nothing blocking after the in-place upgrade choice.

## Left to the builder

Exact workflow node ids, loader input keys, sampler/scheduler values, and CSS/copy details are builder decisions, settled from the v0.37.4 source and the official template.
