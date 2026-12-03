"""Build a print-ready figurine STL.

Engine selection (Task 3): Node owns the decision via worker/engines.js,
this CLI mirrors + revalidates via worker/engines.py. Default is local
mock; --engine cpu-free is a local TripoSR/SF3D stub (weights once,
timeout 20min); --engine online needs --consent-online per job.
"""

import argparse
import os
import sys

import trimesh

try:
    from clean_mesh import make_print_ready
except ImportError:  # `python -m worker.make_figurine` from repo root
    from worker.clean_mesh import make_print_ready

try:
    from engines import normalize_engine, select_engine
except ImportError:  # `python -m worker.make_figurine` from repo root
    from worker.engines import normalize_engine, select_engine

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
    # Task 3: engine selector (mirrors Node). cpu-free/online are stubs for
    # now — geometry still comes from --mock, but consent is enforced.
    p.add_argument("--engine", default=None, help="reconstruction engine: mock|cpu-free|online (default mock)")
    p.add_argument("--consent-online", action="store_true", help="per-job consent to use the online engine")
    p.add_argument("--photo", default=None, help="input photo for cpu-free engine (default: first fullbody/face image in --input)")
    return p.parse_args(argv)


def find_job_photo(job_dir):
    """First usable photo in a job dir: fullbody > face > extra > any image."""
    import glob

    for pat in ("fullbody-*", "face-*", "extra-*", "*.jpg", "*.jpeg", "*.png", "*.webp"):
        hits = sorted(glob.glob(os.path.join(job_dir, pat)))
        if hits:
            return hits[0]
    return None


def run_cpu_free(args):
    """Local TripoSR reconstruction -> print-ready STL."""
    try:
        from triposr_engine import run_triposr
    except ImportError:  # `python -m worker.make_figurine` from repo root
        from worker.triposr_engine import run_triposr

    photo = args.photo
    if photo is None and args.input is not None:
        photo = find_job_photo(args.input)
    if photo is None or not os.path.isfile(photo):
        print("cpu-free needs a photo: pass --photo or a job dir with images in --input", file=sys.stderr)
        return 2
    if args.multi_test:
        print("multiple_people: using prominent subject")
    print(f"cpu-free: TripoSR {photo}", flush=True)
    mesh = run_triposr(photo)
    print(f"cpu-free: raw faces={len(mesh.faces)} watertight={mesh.is_watertight}", flush=True)
    ready = make_print_ready(mesh, height_cm=args.height)
    if not ready.is_watertight:
        print("warning: mesh is not watertight after cleanup", file=sys.stderr)
    out_dir = os.path.dirname(os.path.abspath(args.out))
    os.makedirs(out_dir, exist_ok=True)
    ready.export(args.out)
    print(f"wrote {args.out} height={args.height}cm watertight={ready.is_watertight}")
    return 0


def main(argv=None):
    args = parse_args(argv)
    if not (MIN_HEIGHT_CM <= args.height <= MAX_HEIGHT_CM):
        print(f"height must be between {MIN_HEIGHT_CM} and {MAX_HEIGHT_CM} cm", file=sys.stderr)
        return 2
    if not args.mock:
        if args.engine is None:
            # No reconstruction engine is implemented yet (kept from Task 2).
            # Refuse instead of silently building a mock so integration
            # errors cannot pass unnoticed.
            print("no engine implemented: pass --mock (Task 3 adds --engine support)", file=sys.stderr)
            return 2
        norm = normalize_engine(args.engine)
        if norm == "cpu-free":
            return run_cpu_free(args)
        if norm == "online":
            print("no engine implemented: online engine needs Tripo credits, pass --mock for now", file=sys.stderr)
            return 2
        print(f"no engine implemented: unknown engine {args.engine!r}", file=sys.stderr)
        return 2
    if args.engine is not None:
        # Revalidate the selector (Node owns the decision, Python mirrors).
        try:
            selected = select_engine(consent_online=args.consent_online, engine=args.engine)
        except ValueError as err:
            print(str(err), file=sys.stderr)
            return 2
        print(f"engine stub: {args.engine} (mock geometry used)")
        if selected == "cpu-free":
            print("cpu-free stub: TripoSR/SF3D weights once, timeout 20min (mock geometry used)")
        elif selected == "online":
            print("online engine: per-job consent given (mock geometry used)")
    if args.input is not None and not os.path.isdir(args.input):
        print(f"warning: input dir not found: {args.input} (continuing with mock)", file=sys.stderr)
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
