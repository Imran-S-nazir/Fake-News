"""
TruthCheck forensic worker.

Usage:
    python forensic_worker.py <path-or-url> [image|video]

Prints a single JSON object to stdout. Image mode returns noise-level
statistics, an Error Level Analysis (ELA) score and heatmaps. Video mode samples
frames and reports per-frame noise anomalies.
"""
import sys
import json
import base64
import urllib.request

import cv2
import numpy as np
import pywt

MAX_DIM = 1024


def load_bytes(source: str) -> bytes:
    if source.startswith(('http://', 'https://')):
        req = urllib.request.Request(
            source,
            headers={'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) TruthCheck/2.5'}
        )
        with urllib.request.urlopen(req, timeout=15) as response:
            return response.read()
    with open(source, 'rb') as f:
        return f.read()


def to_data_url(img: np.ndarray, quality: int = 80) -> str:
    _, buffer = cv2.imencode('.jpg', img, [cv2.IMWRITE_JPEG_QUALITY, quality])
    return f"data:image/jpeg;base64,{base64.b64encode(buffer).decode('utf-8')}"


def downscale(img: np.ndarray) -> np.ndarray:
    h, w = img.shape[:2]
    if max(h, w) > MAX_DIM:
        scale = MAX_DIM / float(max(h, w))
        img = cv2.resize(img, (int(w * scale), int(h * scale)), interpolation=cv2.INTER_AREA)
    return img


def noise_residual(gray: np.ndarray) -> np.ndarray:
    # 2D Discrete Wavelet Transform (Daubechies 4); detail sub-bands hold the high-frequency noise
    _, (cH, cV, cD) = pywt.dwt2(gray.astype(np.float32), 'db4')
    return np.sqrt(cH ** 2 + cV ** 2 + cD ** 2)


def noise_level_analysis(gray: np.ndarray) -> dict:
    """Single-image noise-level analysis.

    Measures how strong the high-frequency noise residual is. This is NOT camera PRNU fingerprinting: real PRNU
    needs a reference fingerprint from the same camera. Here we only report the noise level and a coarse band.
    """
    residual = noise_residual(gray)
    variance = float(np.var(residual))

    # Coarse, uncalibrated bands. Many natural photos can fall outside "typical" (e.g. plain sky, night shots).
    if variance < 8.0:
        band = "flat"
        status = "Unusually flat noise"
        residual_note = ("The noise residual is unusually flat. This is common in rendered, AI-generated or heavily denoised "
                         "images, but also in very smooth real photos.")
    elif variance > 90.0:
        band = "strong"
        status = "Unusually strong noise"
        residual_note = ("The noise residual is unusually strong. This can come from sharpening, upscaling or compositing, "
                         "but also from high-ISO camera photos.")
    else:
        band = "typical"
        status = "Noise level typical of camera photos"
        residual_note = "The noise level is in the range typical of camera photos. This does not identify or match a specific camera."

    norm = cv2.normalize(residual, None, alpha=0, beta=255, norm_type=cv2.NORM_MINMAX, dtype=cv2.CV_8U)
    heatmap = cv2.applyColorMap(norm, cv2.COLORMAP_JET)

    return {
        "noiseBand": band,
        "status": status,
        "noiseVariance": round(variance, 2),
        "residualPattern": residual_note,
        "heatmapDataUrl": to_data_url(heatmap),
    }


def ela_analysis(img: np.ndarray) -> dict:
    # Re-save at a known JPEG quality and measure how unevenly the image re-compresses.
    _, enc = cv2.imencode('.jpg', img, [cv2.IMWRITE_JPEG_QUALITY, 90])
    recompressed = cv2.imdecode(enc, cv2.IMREAD_COLOR)
    diff = cv2.absdiff(img, recompressed).astype(np.float32)
    diff_gray = diff.max(axis=2)

    # Block-wise mean error; spliced regions re-compress differently from their surroundings.
    block = 16
    h, w = diff_gray.shape
    hb, wb = h // block, w // block
    if hb == 0 or wb == 0:
        return {"elaScore": 0, "elaHeatmapDataUrl": None}
    blocks = diff_gray[: hb * block, : wb * block].reshape(hb, block, wb, block).mean(axis=(1, 3))
    mean = float(blocks.mean())
    p99 = float(np.percentile(blocks, 99))
    spread = (p99 - mean) / (mean + 1.0)
    score = int(np.clip(spread * 22, 0, 100))

    scale = 255.0 / max(float(diff_gray.max()), 1.0)
    amplified = np.clip(diff * scale, 0, 255).astype(np.uint8)
    return {"elaScore": score, "elaHeatmapDataUrl": to_data_url(amplified)}


def phash(gray: np.ndarray) -> str:
    """64-bit perceptual hash (DCT of a 32x32 thumbnail, 8x8 low frequencies above their median), as 16 hex digits.
    Stays nearly the same when a photo is resized, recompressed or slightly recoloured."""
    small = cv2.resize(gray, (32, 32), interpolation=cv2.INTER_AREA).astype(np.float32)
    low = cv2.dct(small)[:8, :8].flatten()
    bits = low > np.median(low[1:])
    value = 0
    for b in bits:
        value = (value << 1) | int(b)
    return f"{value:016x}"


def has_structure(gray: np.ndarray) -> bool:
    """False for pictures too plain to fingerprint reliably (flat colours, smooth gradients): most of their
    low-frequency coefficients are near zero, so tiny changes flip the hash bits and unrelated plain graphics
    could look alike."""
    small = cv2.resize(gray, (32, 32), interpolation=cv2.INTER_AREA).astype(np.float32)
    ac = np.abs(cv2.dct(small)[:8, :8].flatten()[1:])
    peak = float(ac.max())
    return peak > 1.0 and int((ac > 0.02 * peak).sum()) >= 24


def fingerprints(gray: np.ndarray):
    """Fingerprints for recognising a recycled photo: the whole picture, its centre (so a copy with cropped edges
    or added borders still matches) and its mirror image (reshared photos are often flipped). None when the picture
    is too plain to fingerprint."""
    if not has_structure(gray):
        return None
    h, w = gray.shape[:2]
    my, mx = int(h * 0.1), int(w * 0.1)
    centre = gray[my:h - my, mx:w - mx] if h - 2 * my >= 16 and w - 2 * mx >= 16 else gray
    return {"full": phash(gray), "centre": phash(centre), "mirrored": phash(cv2.flip(gray, 1))}


def analyze_image(data: bytes) -> dict:
    img = cv2.imdecode(np.frombuffer(data, dtype=np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        return {"error": "Could not decode image (supported: JPG, PNG, WEBP, BMP)."}
    h, w = img.shape[:2]
    small = downscale(img)
    gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
    result = noise_level_analysis(gray)
    result.update(ela_analysis(small))
    fp = fingerprints(gray)
    if fp:
        result["fingerprints"] = fp
    result["resolution"] = f"{w} x {h} px"
    result["isJpeg"] = data[:3] == b'\xff\xd8\xff'
    return result


def extract_key_frames(cap, total: int, fps: float, count: int) -> list:
    """Grabs `count` representative frames for the AI classifier and Gemini, spread across the clip.

    Positions avoid the very start and end (titles, fades). A near-black frame is skipped in favour of the next
    readable one a little later. Frames are scaled to at most MAX_DIM and saved as high-quality JPEG, because
    heavy recompression weakens AI-image detectors.
    """
    if count <= 0 or total <= 0:
        return []
    positions = [0.5] if count == 1 else list(np.linspace(0.15, 0.85, count))
    out = []
    used = set()
    for pos in positions:
        start = int(pos * (total - 1))
        step = max(1, int(fps // 2))
        for attempt in range(6):
            idx = min(total - 1, start + attempt * step)
            if idx in used:
                continue
            cap.set(cv2.CAP_PROP_POS_FRAMES, idx)
            ok, frame = cap.read()
            if not ok:
                continue
            if float(frame.mean()) < 12 and attempt < 5:
                continue
            used.add(idx)
            secs = idx / fps
            out.append({
                "frameIndex": idx,
                "timestamp": f"{int(secs // 60):02d}:{secs % 60:05.2f}",
                "dataUrl": to_data_url(downscale(frame), quality=92),
            })
            break
    return out


def analyze_video(path: str, key_frames: int = 0) -> dict:
    cap = cv2.VideoCapture(path)
    if not cap.isOpened():
        return {"error": "Could not open video stream."}
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT)) or 0
    fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
    w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    if total <= 0:
        return {"error": "Video has no readable frames."}

    samples = 8
    indices = sorted(set(int(i) for i in np.linspace(0, max(total - 1, 0), samples)))
    frames = []
    prev = None
    for idx in indices:
        cap.set(cv2.CAP_PROP_POS_FRAMES, idx)
        ok, frame = cap.read()
        if not ok:
            continue
        gray = cv2.cvtColor(downscale(frame), cv2.COLOR_BGR2GRAY)
        var = float(np.var(noise_residual(gray)))
        motion = float(np.mean(cv2.absdiff(gray, prev))) if prev is not None and prev.shape == gray.shape else 0.0
        prev = gray
        frames.append({"frameIndex": idx, "variance": var, "motion": motion})
    keys = extract_key_frames(cap, total, fps, key_frames)
    cap.release()

    if not frames:
        return {"error": "Could not decode any video frames."}

    variances = np.array([f["variance"] for f in frames])
    median = float(np.median(variances))
    mad = float(np.median(np.abs(variances - median))) or 1.0
    out = []
    for f in frames:
        z = abs(f["variance"] - median) / (1.4826 * mad)
        score = int(np.clip(z * 25, 0, 100))
        secs = f["frameIndex"] / fps
        if score > 60:
            note = "Noise level deviates sharply from the rest of the clip (possible splice or re-encode)"
        elif f["variance"] < 5:
            note = "Very flat sensor noise (possible synthetic or heavily denoised frame)"
        else:
            note = "Noise level consistent with neighbouring frames"
        out.append({
            "frameIndex": f["frameIndex"],
            "timestamp": f"{int(secs // 60):02d}:{secs % 60:05.2f}",
            "anomalyScore": score,
            "note": note,
        })

    return {
        "frameAnalysis": out,
        "resolution": f"{w} x {h} px",
        "durationSeconds": round(total / fps, 2),
        "fps": round(float(fps), 2),
        "frameCount": total,
        "meanNoiseVariance": round(float(variances.mean()), 2),
        "keyFrames": keys,
    }


def main():
    if len(sys.argv) < 2:
        print(json.dumps({"error": "No image URL or path provided."}))
        sys.exit(1)

    source = sys.argv[1]
    mode = sys.argv[2] if len(sys.argv) > 2 else 'image'
    try:
        if mode == 'video':
            key_frames = int(sys.argv[3]) if len(sys.argv) > 3 and sys.argv[3].isdigit() else 0
            result = analyze_video(source, min(key_frames, 8))
        else:
            result = analyze_image(load_bytes(source))
    except Exception as e:  # noqa: BLE001 - report any failure as JSON to the Node caller
        result = {"error": str(e)}
    print(json.dumps(result))


if __name__ == "__main__":
    main()
