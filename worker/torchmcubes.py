"""CPU fallback for ``torchmcubes.marching_cubes``.

TripoSR imports ``from torchmcubes import marching_cubes`` — a CUDA/C++
extension that cannot be compiled on machines without a C++ toolchain.
This shim provides the same call signature backed by
``skimage.measure.marching_cubes`` (already a project dependency via rembg).

Place this module earlier on ``sys.path`` than ``vendor/TripoSR`` so the
shim wins the import. Slower than the CUDA extension, but correct.
"""

import numpy as np
import torch
from skimage.measure import marching_cubes as _skimage_mc


def marching_cubes(volume, level=0.0):
    if isinstance(volume, torch.Tensor):
        v = volume.detach().cpu().numpy()
    else:
        v = np.asarray(volume)
    verts, faces, _, _ = _skimage_mc(v, level=level)
    return torch.from_numpy(np.ascontiguousarray(verts)), torch.from_numpy(
        np.ascontiguousarray(faces).astype(np.int64)
    )
