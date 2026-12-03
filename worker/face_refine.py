"""Blend a clear front-face photo onto the full-body photo before 3D generation.

OpenCV Haar cascade locates the face in both images; the face crop is resized
and feather-blended onto the body image's face box. If either detection
fails, the original body photo is copied through unchanged so a job can
never break because of this optional refinement.
"""
import argparse
import os
import shutil

import cv2
import numpy as np


def detect_face(img):
    cascade_path = os.path.join(cv2.data.haarcascades, "haarcascade_frontalface_default.xml")
    if not os.path.isfile(cascade_path):
        return None
    cascade = cv2.CascadeClassifier(cascade_path)
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    faces = cascade.detectMultiScale(gray, scaleFactor=1.1, minNeighbors=4, minSize=(30, 30))
    if len(faces) == 0:
        return None
    return max(faces, key=lambda r: r[2] * r[3])


def _copy(body_path, out_path):
    if os.path.abspath(body_path) != os.path.abspath(out_path):
        shutil.copyfile(body_path, out_path)


def refine_photo(body_path, face_path, out_path):
    """Return True when a face was blended, False when photo was copied."""
    if not body_path or not os.path.isfile(body_path):
        raise FileNotFoundError(body_path)
    body = cv2.imread(body_path)
    if body is None:
        _copy(body_path, out_path)
        return False
    if not face_path or not os.path.isfile(face_path):
        _copy(body_path, out_path)
        return False
    face = cv2.imread(face_path)
    if face is None:
        _copy(body_path, out_path)
        return False

    body_face = detect_face(body)
    front_face = detect_face(face)
    if body_face is None or front_face is None:
        _copy(body_path, out_path)
        return False

    bx, by, bw, bh = [int(v) for v in body_face]
    fx, fy, fw, fh = [int(v) for v in front_face]
    crop = face[fy:fy + fh, fx:fx + fw]
    if crop.size == 0:
        _copy(body_path, out_path)
        return False
    crop = cv2.resize(crop, (bw, bh), interpolation=cv2.INTER_CUBIC)

    # elliptical feather mask so the seam is soft
    mask = np.zeros((bh, bw), dtype=np.uint8)
    cv2.ellipse(mask, (bw // 2, bh // 2), (bw // 2, bh // 2), 0, 0, 360, 255, -1)
    mask = cv2.GaussianBlur(mask, (0, 0), max(3, min(bw, bh) // 12))
    mask_t = mask[:, :, None].astype(np.float32) / 255.0
    region = body[by:by + bh, bx:bx + bw].astype(np.float32)
    blended = crop.astype(np.float32) * mask_t + region * (1 - mask_t)
    body[by:by + bh, bx:bx + bw] = np.clip(blended, 0, 255).astype(np.uint8)
    if not cv2.imwrite(out_path, body):
        _copy(body_path, out_path)
        return False
    return True


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--body", required=True)
    ap.add_argument("--face", default=None)
    ap.add_argument("--out", required=True)
    args = ap.parse_args()
    blended = refine_photo(args.body, args.face, args.out)
    print("face_refine: blended" if blended else "face_refine: copied body unchanged")


if __name__ == "__main__":
    main()
