# worker

Local-only mesh pipeline. No network, no GPU, no Blender.

## Setup

```sh
pip install -r worker/requirements.txt
```

Needs `trimesh` + `numpy` only.

## Usage

```sh
python worker/make_figurine.py --mock --height 10 --out data/out.stl
python worker/make_figurine.py --mock --multi-test --height 10 --out data/out.stl
python worker/make_figurine.py --mock --engine cpu-free --height 10 --out data/out.stl
python worker/make_figurine.py --mock --engine online --consent-online --height 10 --out data/out.stl
```

Options: `--input <data/<jobId>/ dir>` (optional for `--mock`),
`--height <cm>` (5‚Äì30, default 10, includes base),
`--engine mock|cpu-free|online` (default mock; `cpu-free` = local
TripoSR/SF3D stub, weights once, timeout 20min; `online` needs
`--consent-online` per job or the run exits 2).

Output is a watertight STL, total height = `--height`, on a round base
min 3 mm thick.

## Known limitation: no auto-runner (queue stays `queued`)

API (`POST /api/jobs`) only creates the job record in `queued` state ‚Äî
there is no background worker yet. You must run the worker manually
per job (P1 follow-up: full auto-runner):

```sh
# <jobId> ‡∏à‡∏≤‡∏Å response ‡∏Ç‡∏≠‡∏á POST /api/jobs (‡∏´‡∏£‡∏∑‡∏≠‡∏î‡∏π‡πÉ‡∏ô data/<jobId>/job.json)
python worker/make_figurine.py --mock --height 10 --input data/<jobId>/ --out data/<jobId>/model.stl
```

‡∏Ç‡πâ‡∏≠‡∏à‡∏≥‡∏Å‡∏±‡∏î‡∏ó‡∏µ‡πà‡∏£‡∏π‡πâ‡πÅ‡∏•‡πâ‡∏ß: ‡∏á‡∏≤‡∏ô‡∏à‡∏∞‡∏Ñ‡πâ‡∏≤‡∏á‡∏™‡∏ñ‡∏≤‡∏ô‡∏∞ `queued` ‡∏à‡∏ô‡∏Å‡∏ß‡πà‡∏≤‡∏à‡∏∞‡∏£‡∏±‡∏ô‡∏Ñ‡∏≥‡∏™‡∏±‡πà‡∏á‡∏Ç‡πâ‡∏≤‡∏á‡∏ï‡πâ‡∏ô‡πÄ‡∏≠‡∏á ‚Äî
‡∏≠‡∏±‡∏õ‡πÇ‡∏´‡∏•‡∏î‡πÅ‡∏•‡πâ‡∏ß‡∏£‡∏±‡∏ô `python worker/make_figurine.py --mock` ‡πÄ‡∏≠‡∏á‡∏ó‡∏∏‡∏Å‡∏Ñ‡∏£‡∏±‡πâ‡∏á
(‡∏´‡∏ô‡πâ‡∏≤‡πÄ‡∏ß‡πá‡∏ö‡∏Å‡πá‡∏°‡∏µ‡∏Ç‡πâ‡∏≠‡∏Ñ‡∏ß‡∏≤‡∏°‡πÄ‡∏ï‡∏∑‡∏≠‡∏ô‡πÑ‡∏ß‡πâ‡πÅ‡∏•‡πâ‡∏ß) ‡∏à‡∏ô‡∏Å‡∏ß‡πà‡∏≤ P1 auto-runner ‡∏à‡∏∞‡∏°‡∏≤‡πÅ‡∏ó‡∏ô.

## Hunyuan3D-2 ∫π Intel Arc („™È torch+XPU ®“° AI Playground)

 machines ∑’Ë¡’ AI Playground µ‘¥µ—Èß·≈È«  “¡“√∂π” venv ¢Õß‡¢“¡“„™È‰¥È‡≈¬‚¥¬‰¡ËµÈÕß√—π·Õª:

```sh
& 'C:\Users\Public\AI Playground\resources\ComfyUI\.venv\Scripts\python.exe' \
  worker/hunyuan_spike.py --input <photo.jpg> --height 10 \
  --steps 20 --octree 256 --cfg 8 --chunks 8000 --voxel 'surface net' \
  --xpu --model-path 'C:\Users\Possawee\figurine-design\data\models\Hunyuan3D-2' \
  --out data/hunyuan-xpu.stl
```

µÈÕß¡’ `data/models/Hunyuan3D-2/hunyuan3d-dit-v2-0/{config.yaml,model.fp16.safetensors}`
(°ÁÕªª’È¡“®“°‚ø≈‡¥Õ√Ï‚¡‡¥≈¢Õß Playground À√◊Õ‚À≈¥®“° HF) ó weights Õ¬ŸË„π `data/` ∑’Ë git ignore ·≈È«.
„™È‡«≈“√“« 6-8 π“∑’µËÕµ—« º≈‡ªÁπ geometry ≈È«π (watertight + ∞“π) ‰¡Ë¡’ texture ó
∂È“µÈÕß°“√≈“¬≈–‡Õ’¬¥·∫∫¡’ ’ „ÀÈ„™Èø—ß°Ï™—π 2D-to-3D „π AI Playground ·≈È« export GLB
‡¢È“¡“∑“ß `worker/import_glb.py` ·∑π (§¡°«Ë“‡æ√“–√Õ∫ texture ¥È«¬).
