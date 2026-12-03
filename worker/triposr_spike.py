"""Spike: TripoSR single-image to 3D on CPU, then print-ready STL via clean_mesh.

Usage:
  python worker/triposr_spike.py --input <photo.jpg> --height 10 --out <model.stl>

Notes: CPU-only, expect 5-20 min. Downloads stabilityai/TripoSR weights
(~500MB) from HuggingFace on first run.
"""
import argparse
import sys
import time

import numpy as np
import torch
from PIL import Image

sys.path.insert(0, "worker")
sys.path.insert(0, "vendor/TripoSR")

from clean_mesh import make_print_ready


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--input", required=True)
    ap.add_argument("--height", type=float, default=10.0)
    ap.add_argument("--out", required=True)
    ap.add_argument("--foreground-ratio", type=float, default=0.9)
    ap.add_argument("--vertex-color", action="store_true")
    args = ap.parse_args()

    from tsr.system import TSR
    from tsr.utils import remove_background, resize_foreground

    t0 = time.time()
    print("loading TripoSR (cpu)...", flush=True)
    model = TSR.from_pretrained(
        "stabilityai/TripoSR", config_name="config.yaml", weight_name="model.ckpt"
    )
    try:
        model.renderer.set_chunk_size(8192)
    except Exception as e:  # older / newer API drift
        print("chunk-size skip:", e, flush=True)
    model.to("cpu")
    print("model loaded in %.1fs" % (time.time() - t0), flush=True)

    image = Image.open(args.input).convert("RGB")
    print("input size:", image.size, flush=True)
    image = remove_background(image)
    image = resize_foreground(image, args.foreground_ratio)
    # composite alpha onto mid-gray (TripoSR run.py does the same)
    image = np.array(image).astype(np.float32) / 255.0
    image = image[:, :, :3] * image[:, :, 3:4] + (1 - image[:, :, 3:4]) * 0.5
    image = Image.fromarray((image * 255.0).astype(np.uint8))

    with torch.no_grad():
        scene_codes = model([image], device="cpu")
    print("encoded in %.1fs" % (time.time() - t0), flush=True)

    meshes = model.extract_mesh(
        scene_codes, has_vertex_color=args.vertex_color
    )
    mesh = meshes[0]
    # TripoSR mesh lies along X in trimesh's Z-up world: rotate so the
    # longest horizontal extent becomes vertical (standing figure).
    import trimesh.transformations as tra

    spans = mesh.bounds[1] - mesh.bounds[0]
    if spans[0] >= spans[2]:
        mesh.apply_transform(tra.rotation_matrix(-np.pi / 2, [0, 1, 0]))
    print(
        "mesh upright: bounds=%s" % (mesh.bounds.tolist(),),
        flush=True,
    )
    print(
        "raw mesh: faces=%d watertight=%s bounds=%s"
        % (len(mesh.faces), mesh.is_watertight, mesh.bounds.tolist()),
        flush=True,
    )

    printable = make_print_ready(mesh, height_cm=args.height)
    printable.export(args.out)
    if args.vertex_color:
        obj_out = args.out.rsplit(".", 1)[0] + ".obj"
        mesh.export(obj_out)
        print("colored preview mesh:", obj_out, flush=True)
    print(
        "wrote %s height=%.1fcm watertight=%s total=%.1fs"
        % (args.out, args.height, printable.is_watertight, time.time() - t0),
        flush=True,
    )


if __name__ == "__main__":
    main()
