"""Build a print-ready figurine STL.

Local-only mock pipeline (Task 2). Real reconstruction engine lands in
Task 3 — `--engine` is accepted now as a passthrough stub so the CLI
shape stays stable.
"""

import argparse
import os
import sys

import trimesh

try:
    from clean_mesh import make_print_ready
except ImportError:  # `python -m worker.make_figurine` from repo root
    from worker.clean_mesh import make_print_ready

MIN_HEIGHT_CM = 5
MAX_HEIGHT_CM = 30

# Mock proportions in mm (pre-scale). Walls are solid with radii >> 2 mm
# and parts overlap by several mm, so min-wall 2 mm always holds.
BODY_HEIGHT = 60.0
BODY_RADIUS = 12.0
HEAD_RADIUS = 10.0
HEAD_OVERLAP = 4.0


def build_mock_figurine():
    """Capsule body + sphere head, single prominent subject."""
    body = trimesh.creation.capsule(height=BODY_HEIGHT, radius=BODY_RADIUS)
    body.apply_translation([0, 0, BODY_HEIGHT / 2.0])  # feet at z=0
    head_z = BODY_HEIGHT + HEAD_RADIUS - HEAD_OVERLAP
    head = trimesh.creation.icosphere(radius=HEAD_RADIUS, subdivisions=3)
    head.apply_translation([0, 0, head_z])
    figure = trimesh.util.concatenate([body, head])
    figure.merge_vertices()
    return figure


def parse_args(argv=None):
    p = argparse.ArgumentParser(description="Build a print-ready figurine STL.")
    p.add_argument("--input", default=None, help="job dir (data/<jobId>/), optional for --mock")
    p.add_argument("--height", type=float, default=10, help="total height in cm incl. base (default 10)")
    p.add_argument("--out", required=True, help="output .stl path")
    p.add_argument("--mock", action="store_true", help="build local mock figurine")
    p.add_argument("--multi-test", action="store_true", help="simulate multi-person photo input")
    # Task 3 stub: accepted and logged, geometry still comes from --mock.
    p.add_argument("--engine", default=None, help="reconstruction engine (stub for Task 3)")
    return p.parse_args(argv)


def main(argv=None):
    args = parse_args(argv)
    if not (MIN_HEIGHT_CM <= args.height <= MAX_HEIGHT_CM):
        print(f"height must be between {MIN_HEIGHT_CM} and {MAX_HEIGHT_CM} cm", file=sys.stderr)
        return 2
    if not args.mock:
        # No reconstruction engine is implemented yet (lands in Task 3).
        # Refuse instead of silently building a mock so integration
        # errors cannot pass unnoticed.
        print("no engine implemented: pass --mock (Task 3 adds --engine support)", file=sys.stderr)
        return 2
    if args.input is not None and not os.path.isdir(args.input):
        print(f"warning: input dir not found: {args.input} (continuing with mock)", file=sys.stderr)
    if args.engine is not None:
        print(f"engine stub: {args.engine} (mock geometry used)")
    if args.multi_test:
        # Multi-person photo: keep a single prominent subject, warn loudly.
        print("multiple_people: using prominent subject")
    mesh = build_mock_figurine()
    ready = make_print_ready(mesh, height_cm=args.height)
    if not ready.is_watertight:
        print("warning: mesh is not watertight after cleanup", file=sys.stderr)
    out_dir = os.path.dirname(os.path.abspath(args.out))
    os.makedirs(out_dir, exist_ok=True)
    ready.export(args.out)
    print(f"wrote {args.out} height={args.height}cm watertight={ready.is_watertight}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
