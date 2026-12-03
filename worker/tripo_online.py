"""Spike: Tripo H3.1 online image-to-3D -> STL -> print-ready.

Reads TRIPO_API_KEY from .env (never printed). Flow:
  files upload -> image-to-model (H, v3.1) -> poll -> convert STL -> poll
  -> download -> clean_mesh (base + 10cm).

Usage:
  python worker/tripo_online.py --input <photo> --height 10 --out <stl>
"""
import argparse
import os
import sys
import time

import requests

sys.path.insert(0, "worker")

BASE = "https://openapi.tripo3d.ai/v3"


def load_key():
    for line in open(".env", encoding="utf-8"):
        line = line.strip()
        if line.startswith("TRIPO_API_KEY="):
            return line.split("=", 1)[1].strip()
    raise SystemExit("TRIPO_API_KEY missing in .env")


def api(method, path, key, **kw):
    kw.setdefault("headers", {})["Authorization"] = f"Bearer {key}"
    r = requests.request(method, BASE + path, timeout=120, **kw)
    r.raise_for_status()
    body = r.json()
    if body.get("code") != 0:
        raise RuntimeError(f"tripo error {path}: {body}")
    return body["data"]


def poll(key, task_id, timeout_s=900):
    t0 = time.time()
    while time.time() - t0 < timeout_s:
        d = api("GET", f"/tasks/{task_id}", key)
        st = d.get("status")
        print(f"  task {task_id[:8]}.. status={st} progress={d.get('progress')}", flush=True)
        if st == "success":
            return d
        if st in ("failed", "cancelled"):
            raise RuntimeError(f"task {st}: {d}")
        time.sleep(5)
    raise TimeoutError("poll timeout")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--input", required=True)
    ap.add_argument("--height", type=float, default=10.0)
    ap.add_argument("--out", required=True)
    ap.add_argument("--consent-online", action="store_true",
                    help="required per-job consent: never upload without it")
    ap.add_argument("--model", default="v3.1-20260211")
    ap.add_argument("--texture-quality", default="standard")
    args = ap.parse_args()
    if not args.consent_online:
        print("consent required for online engine (pass --consent-online)", file=sys.stderr)
        return 2

    from clean_mesh import make_print_ready
    import trimesh

    key = load_key()
    t0 = time.time()

    print("uploading photo...", flush=True)
    with open(args.input, "rb") as f:
        d = api("POST", "/files", key, files={"file": f})
    ft = d["file_token"]
    print("file_token ok", flush=True)

    print(f"creating image-to-model ({args.model})...", flush=True)
    d = api(
        "POST", "/generation/image-to-model", key,
        json={"input": ft, "model": args.model, "texture": True,
              "texture_quality": args.texture_quality},
    )
    gen = poll(key, d["task_id"])
    glb_url = gen["output"]["model_url"]
    print("gen done, converting to STL...", flush=True)

    d = api("POST", "/models/convert", key,
            json={"input": gen["task_id"], "format": "STL"})
    conv = poll(key, d["task_id"], timeout_s=600)
    stl_url = conv["output"]["model_url"]

    print("downloading STL...", flush=True)
    r = requests.get(stl_url, timeout=300)
    r.raise_for_status()
    tmp = args.out + ".tripo-raw.stl"
    open(tmp, "wb").write(r.content)

    mesh = trimesh.load(tmp)
    print(f"raw tripo mesh: faces={len(mesh.faces)} watertight={mesh.is_watertight}", flush=True)
    printable = make_print_ready(mesh, height_cm=args.height)
    printable.export(args.out)
    os.remove(tmp)
    print(f"wrote {args.out} height={args.height}cm watertight={printable.is_watertight} "
          f"total={time.time()-t0:.0f}s", flush=True)


if __name__ == "__main__":
    sys.exit(main())
