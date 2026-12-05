"""Convert an HEIC/HEIF upload to PNG for the local ComfyUI image pipeline.

Usage: python heic_to_png.py <input.heic> <output.png>
Requires pillow-heif in the interpreter that runs this script.
"""
import sys

import pillow_heif
from PIL import Image, ImageOps

pillow_heif.register_heif_opener()

src, dst = sys.argv[1], sys.argv[2]
with Image.open(src) as im:
    rgb = ImageOps.exif_transpose(im).convert("RGB")
    rgb.save(dst, format="PNG")
