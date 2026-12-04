"""Parallel, resumable Hugging Face file download using HTTP Range requests.

Each chunk is a separate file <out>.partN, so an interrupted download resumes
from what was already written. Progress is printed in the same format the web
UI parses: "NN% ... X MB/s".
"""
import argparse
import os
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed

import requests


def split_ranges(total, parts):
    step = (total + parts - 1) // parts
    return [(i * step, min((i + 1) * step - 1, total - 1))
            for i in range(parts) if i * step < total]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo-id", required=True)
    ap.add_argument("--filename", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--parts", type=int, default=16)
    args = ap.parse_args()

    url = f"https://huggingface.co/{args.repo_id}/resolve/main/{args.filename}"
    head = requests.head(url, allow_redirects=True, timeout=30)
    head.raise_for_status()
    final_url = head.url
    total = int(head.headers.get("content-length") or 0)
    if not total:
        raise RuntimeError("no content-length from HF CDN")
    if head.headers.get("accept-ranges", "").lower() != "bytes":
        raise RuntimeError("CDN does not support byte ranges")

    ranges = split_ranges(total, args.parts)
    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    lock = threading.Lock()
    done_bytes = 0
    start = time.time()
    last_report = 0

    def fetch(index, begin, end):
        nonlocal done_bytes, last_report
        part_path = f"{args.out}.part{index}"
        expected = end - begin + 1
        have = os.path.getsize(part_path) if os.path.exists(part_path) else 0
        if have >= expected:
            with lock:
                done_bytes += expected
            return
        headers = {"Range": f"bytes={begin + have}-{end}"}
        with requests.get(final_url, headers=headers, stream=True, timeout=(30, 120)) as r:
            r.raise_for_status()
            mode = "ab" if have else "wb"
            with open(part_path, mode) as f:
                for chunk in r.iter_content(chunk_size=1024 * 1024):
                    if not chunk:
                        continue
                    f.write(chunk)
                    with lock:
                        done_bytes += len(chunk)
                        now = time.time()
                        if now - last_report >= 1:
                            last_report = now
                            pct = int(done_bytes * 100 / total)
                            speed = done_bytes / max(0.1, now - start) / 1e6
                            print(f"Downloading: {pct}%|{done_bytes/1e9:.2f}G/{total/1e9:.2f}G [{speed:.1f}MB/s]", flush=True)

    with ThreadPoolExecutor(max_workers=args.parts) as pool:
        futures = [pool.submit(fetch, i, b, e) for i, (b, e) in enumerate(ranges)]
        for f in as_completed(futures):
            f.result()

    with open(args.out, "wb") as out:
        for i in range(len(ranges)):
            part_path = f"{args.out}.part{i}"
            with open(part_path, "rb") as p:
                while True:
                    chunk = p.read(4 * 1024 * 1024)
                    if not chunk:
                        break
                    out.write(chunk)
            os.remove(part_path)

    if os.path.getsize(args.out) != total:
        raise RuntimeError("assembled size mismatch")
    print(f"installed {args.out} ({total} bytes)", flush=True)


if __name__ == "__main__":
    main()
