"""Mesh cleanup for print-ready figurines.

Units are millimetres. Only trimesh (+numpy) is used — no Blender,
no network, local CPU only.

Pipeline: ensure_watertight -> scale body -> add_base -> watertight again,
so the final mesh includes a round base (>= 3 mm thick) and its total
height equals the requested height in cm (base included).
"""

import numpy as np
import trimesh

MIN_BASE_THICKNESS_MM = 3.0
MIN_WALL_MM = 2.0
MIN_HEIGHT_CM = 5
MAX_HEIGHT_CM = 30
# How far the figure sinks into the base so the two solids touch.
EMBED_MM = 1.0


def ensure_watertight(mesh):
    """Close holes and drop tiny detached fragments. Returns a mesh."""
    m = mesh.copy()
    m.merge_vertices()
    m.update_faces(m.unique_faces())
    m.remove_infinite_values()
    if not m.is_watertight:
        m.fill_holes()
        m.merge_vertices()
    parts = m.split(only_watertight=False)
    if len(parts) > 1:
        areas = np.array([p.area for p in parts], dtype=float)
        keep = areas >= (areas.max() * 0.01)
        if not keep.any():
            keep[np.argmax(areas)] = True
        m = trimesh.util.concatenate([p for p, k in zip(parts, keep) if k])
        m.merge_vertices()
        if not m.is_watertight:
            m.fill_holes()
            m.merge_vertices()
    m.process(validate=True)
    return m


def add_base(mesh, thickness_mm=MIN_BASE_THICKNESS_MM, pad_mm=5.0):
    """Add a round (cylinder) base under the mesh. Returns combined mesh."""
    thickness = max(float(thickness_mm), MIN_BASE_THICKNESS_MM)
    m = mesh.copy()
    bounds = m.bounds
    footprint = bounds[1][:2] - bounds[0][:2]
    center = (bounds[0][:2] + bounds[1][:2]) / 2.0
    radius = float(np.max(footprint) / 2.0 + pad_mm)
    radius = max(radius, MIN_WALL_MM)
    base = trimesh.creation.cylinder(radius=radius, height=thickness, sections=64)
    # Base spans z 0..thickness; sink the figure EMBED_MM into it.
    base.apply_translation([center[0], center[1], thickness / 2.0])
    m.apply_translation([0, 0, (thickness - EMBED_MM) - bounds[0][2]])
    combined = trimesh.util.concatenate([m, base])
    combined.merge_vertices()
    return combined


def scale_to_height(mesh, height_cm=10):
    """Uniformly scale a mesh so its Z extent equals height_cm. Returns a mesh."""
    target = float(height_cm) * 10.0
    m = mesh.copy()
    cur = float(m.bounds[1][2] - m.bounds[0][2])
    if cur <= 0:
        raise ValueError("mesh has no height to scale")
    m.apply_scale(target / cur)
    m.apply_translation([0, 0, -m.bounds[0][2]])
    return m


def make_print_ready(mesh, height_cm=10, base_thickness_mm=MIN_BASE_THICKNESS_MM):
    """Full cleanup: watertight figure + round base, total height = height_cm."""
    height_cm = float(height_cm)
    if not (MIN_HEIGHT_CM <= height_cm <= MAX_HEIGHT_CM):
        raise ValueError(f"height_cm must be between {MIN_HEIGHT_CM} and {MAX_HEIGHT_CM}")
    target = height_cm * 10.0
    base = max(float(base_thickness_mm), MIN_BASE_THICKNESS_MM)
    body = ensure_watertight(mesh)
    # Scale the body so body + base (minus the embed overlap) hits the target.
    cur = float(body.bounds[1][2] - body.bounds[0][2])
    if cur <= 0:
        raise ValueError("mesh has no height to scale")
    body.apply_scale((target - base + EMBED_MM) / cur)
    with_base = add_base(body, thickness_mm=base)
    with_base.apply_translation([0, 0, -with_base.bounds[0][2]])
    return ensure_watertight(with_base)
