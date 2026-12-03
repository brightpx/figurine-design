"""Voxel remesh -> guaranteed watertight (detail ~= pitch, use 0.4mm)."""
import sys

import numpy as np
import trimesh
from skimage.measure import marching_cubes

src, pitch, out = sys.argv[1], float(sys.argv[2]), sys.argv[3]
m = trimesh.load(src)
v = m.voxelized(pitch)
print("grid", tuple(int(x) for x in v.shape), flush=True)
filled = v.fill()
mat = np.pad(np.asarray(filled.matrix).astype(np.uint8), 1)
verts, faces, _, _ = marching_cubes(mat, level=0.5,
                                    spacing=(pitch, pitch, pitch))
verts = verts - pitch  # undo the 1-voxel pad offset in index space
hom = np.column_stack([verts, np.ones(len(verts))])
world = (np.asarray(filled.transform) @ hom.T).T[:, :3]
mesh = trimesh.Trimesh(vertices=world, faces=faces, process=True)
print("remesh faces", len(mesh.faces), "watertight", mesh.is_watertight, flush=True)
mesh.export(out)
print("saved", out, flush=True)
