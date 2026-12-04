"""Download one model file from Hugging Face into the AI Playground model tree.

Usage:
  python worker/download_model.py --repo-id owner/repo --filename path/file.safetensors --out <path>
"""
import argparse
import os
import shutil

os.environ.setdefault("HF_XET_HIGH_PERFORMANCE", "1")  # parallel chunks per file
from huggingface_hub import hf_hub_download


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo-id", required=True)
    ap.add_argument("--filename", required=True)
    ap.add_argument("--out", required=True)
    args = ap.parse_args()

    print(f"downloading {args.repo_id} :: {args.filename}", flush=True)
    cached = hf_hub_download(repo_id=args.repo_id, filename=args.filename)
    os.makedirs(os.path.dirname(args.out), exist_ok=True)
    shutil.copyfile(cached, args.out)
    print(f"installed {args.out} ({os.path.getsize(args.out)} bytes)", flush=True)


if __name__ == "__main__":
    main()
