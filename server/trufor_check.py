"""
TruthCheck adapter for TruFor (manipulation detection + localization, includes Noiseprint++).

Usage:
    python trufor_check.py <image path>

Environment:
    TRUFOR_DIR     path to the `TruFor_train_test` folder of https://github.com/grip-unina/TruFor
                   (with the pretrained weights unpacked as the TruFor README describes)
    TRUFOR_PYTHON  interpreter that has TruFor's requirements (PyTorch etc.). Default: this interpreter.
    TRUFOR_GPU     GPU index, or -1 for CPU (default -1)

Runs TruFor's own test.py on the image and summarises the .npz it writes:
    score  global integrity score (0 = pristine, 1 = manipulated)
    map    per-pixel manipulation probability (localization)
    conf   per-pixel confidence of the map
Prints one JSON object.

TruFor is released by GRIP-UNINA for non-commercial research use. Check its LICENSE before deploying.
"""
import base64
import glob
import json
import os
import shutil
import subprocess
import sys
import tempfile

import cv2
import numpy as np

MAX_HEATMAP_DIM = 1024


def heatmap_data_url(prob_map: np.ndarray) -> str:
    img = np.clip(prob_map * 255.0, 0, 255).astype(np.uint8)
    h, w = img.shape[:2]
    if max(h, w) > MAX_HEATMAP_DIM:
        scale = MAX_HEATMAP_DIM / float(max(h, w))
        img = cv2.resize(img, (int(w * scale), int(h * scale)), interpolation=cv2.INTER_AREA)
    colored = cv2.applyColorMap(img, cv2.COLORMAP_JET)
    _, buf = cv2.imencode(".jpg", colored, [cv2.IMWRITE_JPEG_QUALITY, 80])
    return "data:image/jpeg;base64," + base64.b64encode(buf).decode("ascii")


def summarise(npz_path: str) -> dict:
    data = np.load(npz_path)
    keys = set(data.files)
    if "score" not in keys or "map" not in keys:
        return {"error": f"Unexpected TruFor output (keys: {sorted(keys)})"}
    prob = np.asarray(data["map"], dtype=np.float32)
    out = {
        "score": float(np.asarray(data["score"]).reshape(-1)[0]),
        "tamperedFraction": float(np.mean(prob > 0.5)),
        "maxPixelProbability": float(prob.max()) if prob.size else 0.0,
        "heatmapDataUrl": heatmap_data_url(prob),
    }
    if "conf" in keys:
        out["meanConfidence"] = float(np.mean(np.asarray(data["conf"], dtype=np.float32)))
    return out


def main():
    if len(sys.argv) < 2:
        print(json.dumps({"error": "No image path provided."}))
        return
    trufor_dir = os.environ.get("TRUFOR_DIR", "").strip()
    if not trufor_dir or not os.path.isfile(os.path.join(trufor_dir, "test.py")):
        print(json.dumps({"error": "TRUFOR_DIR is not set or does not contain test.py", "unavailable": True}))
        return

    python = os.environ.get("TRUFOR_PYTHON", "").strip() or sys.executable
    gpu = os.environ.get("TRUFOR_GPU", "-1").strip() or "-1"
    work = tempfile.mkdtemp(prefix="truthcheck-trufor-")
    try:
        in_dir = os.path.join(work, "in")
        out_dir = os.path.join(work, "out")
        os.makedirs(in_dir)
        os.makedirs(out_dir)
        ext = os.path.splitext(sys.argv[1])[1] or ".jpg"
        src = os.path.join(in_dir, "image" + ext)
        shutil.copyfile(sys.argv[1], src)

        proc = subprocess.run(
            [python, "test.py", "-gpu", gpu, "-in", src, "-out", out_dir],
            cwd=trufor_dir, capture_output=True, text=True,
        )
        found = glob.glob(os.path.join(out_dir, "**", "*.npz"), recursive=True)
        if not found:
            tail = (proc.stderr or proc.stdout or "")[-600:]
            print(json.dumps({"error": f"TruFor produced no output (exit {proc.returncode}): {tail}"}))
            return
        print(json.dumps(summarise(found[0])))
    finally:
        shutil.rmtree(work, ignore_errors=True)


if __name__ == "__main__":
    main()
