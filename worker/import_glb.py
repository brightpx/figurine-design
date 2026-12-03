"""Import an external mesh (e.g. AI Playground GLB export) -> print-ready STL.

Usage:
  python worker/import_glb.py --input <model.glb> --height 10 --out <model.stl>
"""
import argparse
import os
import sys

_HERE = os.path.dirname(os.path.abspath(__file__))
if _HERE not in sys.path:
    sys.path.insert(0, _HERE)

import numpy as np
import trimesh
import trimesh.transformations as tra
from skimage.measure import marching_cubes

from clean_mesh import make_print_ready
from repair_mesh import repair_deep


def voxel_watertight(mesh, pitch=0.4):
    """Repair holes by voxel remeshing; guarantees a closed manifold."""
    m = repair_deep(mesh)
    vox = m.voxelized(pitch).fill()
    mat = np.pad(np.asarray(vox.matrix).astype(np.uint8), 1)
    verts, faces, _, _ = marching_cubes(mat, level=0.5, spacing=(pitch, pitch, pitch))
    verts = verts - pitch
    hom = np.column_stack([verts, np.ones(len(verts))])
    world = (np.asarray(vox.transform) @ hom.T).T[:, :3]
    return trimesh.Trimesh(vertices=world, faces=faces, process=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--input", required=True)
    ap.add_argument("--height", type=float, default=10.0)
    ap.add_argument("--out", required=True)
    args = ap.parse_args()

    loaded = trimesh.load(args.input, force="mesh")
    if isinstance(loaded, trimesh.Scene):
        loaded = trimesh.util.concatenate(tuple(loaded.dump()))
    mesh = loaded
    print("loaded: faces=%d watertight=%s bounds=%s"
          % (len(mesh.faces), mesh.is_watertight, mesh.bounds.tolist()), flush=True)

    spans = mesh.bounds[1] - mesh.bounds[0]
    order = np.argsort(spans)
    if order[2] != 2:
        # tallest axis is not Z: rotate it to vertical
        if order[2] == 0:
            mesh.apply_transform(tra.rotation_matrix(-np.pi / 2, [0, 1, 0]))
        else:
            mesh.apply_transform(tra.rotation_matrix(np.pi / 2, [1, 0, 0]))
        print("rotated upright: bounds=%s" % (mesh.bounds.tolist(),), flush=True)

    mesh.apply_translation([0, 0, -mesh.bounds[0][2]])
    pitch = max(float(np.max(mesh.extents)) / 250.0, 1e-5)
    closed = voxel_watertight(mesh, pitch=pitch)
    print("repaired: faces=%d watertight=%s" % (len(closed.faces), closed.is_watertight), flush=True)
    printable = make_print_ready(closed, height_cm=args.height)
    out_dir = os.path.dirname(os.path.abspath(args.out))
    os.makedirs(out_dir, exist_ok=True)
    printable.export(args.out)
    print("wrote %s height=%.1fcm watertight=%s faces=%d"
          % (args.out, args.height, printable.is_watertight, len(printable.faces)), flush=True)


if __name__ == "__main__":
    main()
