# figurine-design worker

Engine scripts for turning an old photo into a watertight, printable STL.

## Auto-runner

`node server.js` starts a serial runner. A new job is picked up within ~2s and
its status goes `queued -> running -> done/failed`. The STL is written to
`data/<jobId>/model.stl`. No manual command is needed.

Engines selectable in the web UI:

- `mock` — capsule placeholder (fast, for pipeline tests)
- `cpu-free` — TripoSR on CPU (~40s)
- `hunyuan-xpu` — Hunyuan3D-2 on Intel Arc via the AI Playground venv (~6-25 min)
- `online` — Tripo API (requires per-job consent and API credits)

If a front-face photo is uploaded, `worker/face_refine.py` feather-blends it
onto the full-body photo before generation so the face is closer to the source.

## Hunyuan3D-2 on Intel Arc

Uses the venv shipped with AI Playground (torch+xpu) and the weights already
downloaded there:

```sh
& 'C:\Users\Public\AI Playground\resources\ComfyUI\.venv\Scripts\python.exe' `
  worker/hunyuan_spike.py --input <photo.jpg> --height 10 `
  --steps 20 --octree 256 --cfg 8 --chunks 8000 --voxel 'surface net' `
  --xpu --model-path 'C:\Users\Possawee\figurine-design\data\models\Hunyuan3D-2' `
  --out data/hunyuan-xpu.stl
```

Need `data/models/Hunyuan3D-2/hunyuan3d-dit-v2-0/{config.yaml,model.fp16.safetensors}`.

## Textured detail

Hunyuan shape-only produces monochrome geometry. For color/pattern detail,
export the 3D model from AI Playground as GLB, then:

```sh
python worker/import_glb.py --input <model.glb> --height 10 --out <model.stl>
```

`import_glb.py` drops backdrop fragments, voxel-repairs holes, adds a round
base and scales to the requested height.

## Manual worker (debug only)

```sh
python worker/make_figurine.py --mock --height 10 --input data/<jobId>/ --out data/<jobId>/model.stl
python worker/make_figurine.py --engine cpu-free --input data/<jobId>/ --height 10 --out data/<jobId>/model.stl
```