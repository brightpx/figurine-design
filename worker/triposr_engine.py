"""Local TripoSR image-to-3D engine (CPU).

run_triposr(photo_path) -> trimesh.Trimesh (upright, z-up, meters-ish units).
Weights (~500MB) download once to the HF cache; rembg u2net (~170MB) once
to ~/.u2net. Typical CPU run: 30-60s after first download.

Requires: torch (CPU), transformers==4.35.*, rembg, einops, scikit-image,
repo checkout at vendor/TripoSR, plus worker/torchmcubes.py shim.
"""
import os
import sys

_HERE = os.path.dirname(os.path.abspath(__file__))
_REPO = os.path.dirname(_HERE)
for _p in (_HERE, os.path.join(_REPO, "vendor", "TripoSR")):
    if _p not in sys.path:
        sys.path.insert(0, _p)

import numpy as np
import torch
import trimesh.transformations as tra
from PIL import Image


def run_triposr(photo_path, foreground_ratio=0.9):
    from tsr.system import TSR
    from tsr.utils import remove_background, resize_foreground

    model = TSR.from_pretrained(
        "stabilityai/TripoSR", config_name="config.yaml", weight_name="model.ckpt"
    )
    try:
        model.renderer.set_chunk_size(8192)
    except Exception:
        pass
    model.to("cpu")

    image = Image.open(photo_path).convert("RGB")
    image = remove_background(image)
    image = resize_foreground(image, foreground_ratio)
    image = np.array(image).astype(np.float32) / 255.0
    image = image[:, :, :3] * image[:, :, 3:4] + (1 - image[:, :, 3:4]) * 0.5
    image = Image.fromarray((image * 255.0).astype(np.uint8))

    with torch.no_grad():
        scene_codes = model([image], device="cpu")
    meshes = model.extract_mesh(scene_codes, has_vertex_color=False)
    mesh = meshes[0]

    # TripoSR output lies along X in trimesh's Z-up world: rotate the
    # longest horizontal extent to vertical (standing figure).
    spans = mesh.bounds[1] - mesh.bounds[0]
    if spans[0] >= spans[2]:
        mesh.apply_transform(tra.rotation_matrix(-np.pi / 2, [0, 1, 0]))
    return mesh
