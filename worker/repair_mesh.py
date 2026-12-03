"""Deep repair for dense external meshes (AI Playground exports etc).

Pipeline: pymeshlab non-manifold repair + big-hole close, then remove
faces touching remaining non-manifold/degenerate geometry, fill holes.
Returns a trimesh.Trimesh (watertight if repair succeeded).
"""
import numpy as np
import trimesh


def repair_deep(mesh, max_hole_size=100000):
    import pymeshlab

    m = mesh.copy()
    m.merge_vertices()
    m.update_faces(m.unique_faces())
    m.remove_infinite_values()

    ms = pymeshlab.MeshSet()
    ms.add_mesh(pymeshlab.Mesh(vertex_matrix=np.asarray(m.vertices),
                               face_matrix=np.asarray(m.faces)))
    ms.meshing_repair_non_manifold_edges(method=0)
    ms.meshing_repair_non_manifold_vertices(vertdispratio=0)
    ms.meshing_close_holes(maxholesize=max_hole_size)
    cm = ms.current_mesh()
    m = trimesh.Trimesh(vertices=cm.vertex_matrix(),
                        faces=cm.face_matrix(), process=True)

    # Drop faces adjacent to leftover non-manifold edges.
    ue, cn = np.unique(m.edges_sorted, axis=0, return_counts=True)
    bad = set(map(tuple, ue[cn > 2]))
    if bad:
        per_face = m.edges_sorted.reshape(len(m.faces), -1, 2)
        mask = np.array([any(tuple(sorted(e)) in bad for e in f)
                         for f in per_face])
        m.update_faces(~mask)
        m.remove_infinite_values()

    # Drop degenerate faces.
    m.update_faces(np.asarray(m.area_faces) > 1e-10)
    m.merge_vertices()
    m.fill_holes()
    m.merge_vertices()
    return m
