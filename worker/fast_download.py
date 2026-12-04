"""Parallel, resumable Hugging Face file download using HTTP Range requests.

Each chunk is a separate file <out>.partN, so an interrupted download resumes
from what was already written. Progress is printed in the same format the web
UI parses: "NN% ... X MB/s". A transient connection drop retries that chunk
only; the assembled file is checked against the HF LFS sha256 before success.
"""
import argparse
import hashlib
import os
import re
import sys
import time
import threading
from concurrent.futures import ThreadPoolExecutor, as_completed

import requests

CHUNK = 1024 * 1024
RETRIES = 6
SHA_RE = re.compile(r"^[0-9a-f]{64}$")


def split_ranges(total, parts):
    step = (total + parts - 1) // parts
    return [(i * step, min((i + 1) * step - 1, total - 1))
            for i in range(parts) if i * step < total]


class VerificationError(RuntimeError):
    """Assembled bytes exist but fail the size/checksum check."""


def acquire_lock(out):
    """Hold an OS-level lock on <out>.lock for this process lifetime.

    Returns the open lock handle, or None when another downloader already owns
    it. The OS releases the byte-range lock automatically when the process
    exits, so a crashed retry never leaves a stale lock behind.
    """
    lock_path = f"{out}.lock"
    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    f = open(lock_path, "a+b")
    f.seek(0, 2)
    if f.tell() == 0:
        f.write(b"0")
        f.flush()
    f.seek(0)
    try:
        if os.name == "nt":
            import msvcrt
            msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(f.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        f.close()
        return None
    return f


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while True:
            b = f.read(4 * CHUNK)
            if not b:
                break
            h.update(b)
    return h.hexdigest()


def expected_sha256(repo_id, filename, head=None):
    """HF LFS sha256 from the metadata API; fall back to the HEAD response."""
    try:
        r = requests.get(f"https://huggingface.co/api/models/{repo_id}?blobs=true", timeout=30)
        r.raise_for_status()
        for s in r.json().get("siblings", []):
            if s.get("rfilename") == filename:
                oid = (s.get("lfs") or {}).get("sha256")
                if oid and SHA_RE.match(oid):
                    return oid
    except Exception:
        pass
    if head:
        for key in ("X-Linked-ETag", "ETag"):
            value = (head.headers.get(key) or "").strip('"')
            if SHA_RE.match(value):
                return value
    return None


def verify_file(path, total, expected_sha):
    if os.path.getsize(path) != total:
        raise VerificationError(f"size mismatch: expected {total}, got {os.path.getsize(path)}")
    if expected_sha:
        actual = sha256_file(path)
        if actual != expected_sha:
            raise VerificationError(f"sha256 mismatch: expected {expected_sha}, got {actual}")
    return True


def discard_parts(out, count):
    """Remove only parts proven corrupt by verification, so retry starts clean."""
    for i in range(count):
        part_path = f"{out}.part{i}"
        if os.path.exists(part_path):
            os.remove(part_path)


def assemble(out, ranges, total, expected_sha=None):
    """Assemble downloaded parts into out atomically.

    Parts are never removed on failure: a retry resumes from the bytes already
    on disk instead of re-downloading the whole file. Only a verified, complete
    assembly is published as the final file.
    """
    staged = f"{out}.assembling.{os.getpid()}"
    try:
        with open(staged, "wb") as assembled:
            for i in range(len(ranges)):
                with open(f"{out}.part{i}", "rb") as part:
                    while True:
                        chunk = part.read(4 * CHUNK)
                        if not chunk:
                            break
                        assembled.write(chunk)
        verify_file(staged, total, expected_sha)
        os.replace(staged, out)
    finally:
        if os.path.exists(staged):
            os.remove(staged)
    return True


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo-id", required=True)
    ap.add_argument("--filename", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--parts", type=int, default=16)
    args = ap.parse_args()

    # One downloader per output. A second server/session must not write the
    # same .partN files; exit 3 so the server can leave status untouched.
    process_lock = acquire_lock(args.out)
    if process_lock is None:
        print(f"another downloader is active for {args.out}; skipping", flush=True)
        return 3

    url = f"https://huggingface.co/{args.repo_id}/resolve/main/{args.filename}"
    head = requests.head(url, allow_redirects=True, timeout=30)
    head.raise_for_status()
    final_url = head.url
    total = int(head.headers.get("content-length") or 0)
    if not total:
        raise RuntimeError("no content-length from HF CDN")
    if head.headers.get("accept-ranges", "").lower() != "bytes":
        raise RuntimeError("CDN does not support byte ranges")
    expected_sha = expected_sha256(args.repo_id, args.filename, head)

    # The other downloader may have finished while we waited for the lock.
    if os.path.exists(args.out) and os.path.getsize(args.out) == total:
        if not expected_sha or sha256_file(args.out) == expected_sha:
            print(f"already installed {args.out} ({total} bytes)", flush=True)
            return 0

    ranges = split_ranges(total, args.parts)
    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    lock = threading.Lock()
    chunk_bytes = {}
    for i, (b, e) in enumerate(ranges):
        part_path = f"{args.out}.part{i}"
        chunk_bytes[i] = min(os.path.getsize(part_path), e - b + 1) if os.path.exists(part_path) else 0
    initial_bytes = sum(chunk_bytes.values())
    start = time.time()
    last_report = 0

    def report():
        nonlocal last_report
        now = time.time()
        if now - last_report < 1:
            return
        last_report = now
        done = sum(chunk_bytes.values())
        pct = int(done * 100 / total)
        speed = (done - initial_bytes) / max(0.1, now - start) / 1e6
        print(f"Downloading: {pct}%|{done/1e9:.2f}G/{total/1e9:.2f}G [{speed:.1f}MB/s]", flush=True)

    def fetch(index, begin, end):
        part_path = f"{args.out}.part{index}"
        expected = end - begin + 1
        for attempt in range(RETRIES):
            have = os.path.getsize(part_path) if os.path.exists(part_path) else 0
            if have >= expected:
                with lock:
                    chunk_bytes[index] = expected
                    report()
                return
            with lock:
                chunk_bytes[index] = have
            headers = {"Range": f"bytes={begin + have}-{end}"}
            try:
                with requests.get(final_url, headers=headers, stream=True, timeout=(30, 120)) as r:
                    r.raise_for_status()
                    with open(part_path, "ab" if have else "wb") as f:
                        for chunk in r.iter_content(chunk_size=CHUNK):
                            if not chunk:
                                continue
                            f.write(chunk)
                            have += len(chunk)
                            with lock:
                                chunk_bytes[index] = have
                                report()
                if os.path.getsize(part_path) >= expected:
                    with lock:
                        chunk_bytes[index] = expected
                        report()
                    return
                raise RuntimeError(f"chunk {index} incomplete: {os.path.getsize(part_path)}/{expected}")
            except Exception as e:
                if attempt == RETRIES - 1:
                    raise
                print(f"retry {attempt + 1}/{RETRIES - 1} chunk {index}: {str(e)[:160]}", flush=True)
                time.sleep(min(2 ** attempt, 10))

    with ThreadPoolExecutor(max_workers=args.parts) as pool:
        futures = [pool.submit(fetch, i, b, e) for i, (b, e) in enumerate(ranges)]
        for f in as_completed(futures):
            f.result()

    # Keep .partN on a missing-part failure so retry resumes. Only bytes that
    # fail verification are proven corrupt and discarded for a clean retry.
    try:
        assemble(args.out, ranges, total, expected_sha)
    except VerificationError as exc:
        discard_parts(args.out, len(ranges))
        print(f"checksum mismatch — discarded corrupt parts for a clean retry: {exc}", flush=True)
        raise

    for i in range(len(ranges)):
        part_path = f"{args.out}.part{i}"
        if os.path.exists(part_path):
            os.remove(part_path)
    print(f"installed {args.out} ({total} bytes, sha256 verified: {bool(expected_sha)})", flush=True)


if __name__ == "__main__":
    sys.exit(main())
