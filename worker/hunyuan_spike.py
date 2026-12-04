"""Spike: Hunyuan3D-2 shape-only on CPU -> print-ready STL.

Run with the hy3d venv python:
  .venv-hy3d/Scripts/python worker/hunyuan_spike.py --input <photo> --height 10 --out <stl>

Shape-only (no texture stage): geometry for STL printing.
CPU knobs: --steps (default 12, fewer = faster), --octree (default 256).
"""
import argparse
import os
import sys
import time

_HERE = os.path.dirname(os.path.abspath(__file__))
for _p in (_HERE, os.path.join(os.path.dirname(_HERE), "vendor", "Hunyuan3D-2")):
    if _p not in sys.path:
        sys.path.insert(0, _p)

import numpy as np
import torch
import trimesh.transformations as tra
from PIL import Image


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--input", required=True)
    ap.add_argument("--height", type=float, default=10.0)
    ap.add_argument("--out", required=True)
    ap.add_argument("--steps", type=int, default=12)
    ap.add_argument("--octree", type=int, default=256)
    ap.add_argument("--xpu", action="store_true", help="use Intel Arc via Playground's torch+xpu")
    ap.add_argument("--chunks", type=int, default=8000)
    ap.add_argument("--cfg", type=float, default=8.0)
    ap.add_argument("--voxel", default="surface net", choices=["surface net", "basic"])
    ap.add_argument("--model-path", default=None,
                    help="override model path (Playground ComfyUI checkpoint dir)")
    ap.add_argument("--subfolder", default=None,
                    help="HF subfolder for Hunyuan3D 2.1 (hunyuan3d-dit-v2-1)")
    ap.add_argument("--no-safetensors", action="store_true",
                    help="load .ckpt weights (Hunyuan3D 2.1 ships model.fp16.ckpt)")
    args = ap.parse_args()

    from clean_mesh import make_print_ready
    from hy3dgen.rembg import BackgroundRemover
    from hy3dgen.shapegen import Hunyuan3DDiTFlowMatchingPipeline

    t0 = time.time()
    if args.xpu:
        import torch

        assert torch.xpu.is_available(), "torch+xpu (Playground venv) required for --xpu"
        dev = "xpu"
    else:
        dev = "cpu"
    model_path = args.model_path or "tencent/Hunyuan3D-2"
    kwargs = {"device": dev, "dtype": torch.float16}
    if args.subfolder:
        kwargs["subfolder"] = args.subfolder
    if args.no_safetensors:
        kwargs["use_safetensors"] = False
    print(f"loading Hunyuan3D DiT ({dev}) from {model_path} "
          f"(subfolder={args.subfolder or 'hunyuan3d-dit-v2-0'})...", flush=True)
    pipe = Hunyuan3DDiTFlowMatchingPipeline.from_pretrained(model_path, **kwargs)
    print("model loaded in %.1fs" % (time.time() - t0), flush=True)

    image = Image.open(args.input).convert("RGB")
    print("input size:", image.size, flush=True)
    rembg = BackgroundRemover()
    image = rembg(image)

    print(f"generating (steps={args.steps}, octree={args.octree})...", flush=True)
    with torch.no_grad():
        kwargs = dict(image=image, num_inference_steps=args.steps,
                      octree_resolution=args.octree, num_chunks=args.chunks,
                      guidance_scale=args.cfg,
                      mc_algo="mc" if args.voxel == "surface net" else "dmc")
        if args.xpu:
            kwargs["generator"] = torch.Generator(device="xpu")
        meshes = pipe(**kwargs)[0]
    mesh = meshes[0] if isinstance(meshes, list) else meshes
    print("raw mesh: faces=%d watertight=%s bounds=%s"
          % (len(mesh.faces), mesh.is_watertight, mesh.bounds.tolist()), flush=True)

    spans = mesh.bounds[1] - mesh.bounds[0]
    tallest = int(np.argmax(spans))
    if tallest == 0:
        mesh.apply_transform(tra.rotation_matrix(-np.pi / 2, [0, 1, 0]))
    elif tallest == 1:
        mesh.apply_transform(tra.rotation_matrix(np.pi / 2, [1, 0, 0]))
    if tallest != 2:
        print("rotated upright: bounds=%s" % (mesh.bounds.tolist(),), flush=True)

    printable = make_print_ready(mesh, height_cm=args.height)
    printable.export(args.out)
    print("wrote %s height=%.1fcm watertight=%s total=%.1fs"
          % (args.out, args.height, printable.is_watertight, time.time() - t0), flush=True)


if __name__ == "__main__":
    main()
