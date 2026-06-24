"""
Document Matcher -- FastAPI Backend
Uses EasyOCR for local text extraction and thefuzz for fuzzy matching.
"""

import io
import os
import re
import sys
import logging
from pathlib import Path
from datetime import datetime

# ---------------------------------------------------------------------------
# Fix Windows console encoding (must run BEFORE any library prints)
# ---------------------------------------------------------------------------
if sys.platform == "win32":
    os.environ.setdefault("PYTHONIOENCODING", "utf-8")
    # Re-open stdout/stderr with utf-8 so tqdm / EasyOCR progress bars work
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass  # older Python or non-standard stream

import cv2
import numpy as np
import easyocr
import pytesseract

# Explicitly set the path to avoid PATH issues on Windows
pytesseract.pytesseract.tesseract_cmd = r'C:\Program Files\Tesseract-OCR\tesseract.exe'

from PIL import Image
from fastapi import FastAPI, File, Form, UploadFile
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse, JSONResponse
from thefuzz import fuzz

# ---------------------------------------------------------------------------
# Setup
# ---------------------------------------------------------------------------
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("document_matcher")

app = FastAPI(title="Document Matcher")

# EasyOCR reader -- initialised lazily so the server starts quickly
_reader: easyocr.Reader | None = None


def get_reader() -> easyocr.Reader:
    """Return a cached EasyOCR reader (downloads model on first call)."""
    global _reader
    if _reader is None:
        logger.info("Initialising EasyOCR reader (first call - may download models)...")
        _reader = easyocr.Reader(["en"], gpu=False)
        logger.info("EasyOCR reader ready.")
    return _reader


# ---------------------------------------------------------------------------
# Image pre-processing helpers
# ---------------------------------------------------------------------------

def _decode_image(image_bytes: bytes) -> np.ndarray:
    """Decode raw bytes into a BGR numpy array, upscaling if too small."""
    nparr = np.frombuffer(image_bytes, np.uint8)
    img = cv2.imdecode(nparr, cv2.IMREAD_COLOR)
    if img is None:
        raise ValueError("Could not decode the uploaded image.")
    h, w = img.shape[:2]
    if max(h, w) < 1200:
        scale = 1200 / max(h, w)
        img = cv2.resize(img, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC)
    return img


def auto_rotate(img: np.ndarray, reader: easyocr.Reader) -> np.ndarray:
    """Detect text orientation natively by testing 4 rotations and picking the one with the most text."""
    try:
        # Create a small thumbnail for rotation testing.
        # 300px was too small and caused gibberish detection. 500px is the sweet spot.
        h, w = img.shape[:2]
        scale = 500 / max(h, w)
        small_img = cv2.resize(img, None, fx=scale, fy=scale)
        gray_small = cv2.cvtColor(small_img, cv2.COLOR_BGR2GRAY)
        
        best_angle = 0
        max_chars = 0

        rotations = [
            (0, None), 
            (90, cv2.ROTATE_90_CLOCKWISE), 
            (180, cv2.ROTATE_180), 
            (270, cv2.ROTATE_90_COUNTERCLOCKWISE)
        ]

        for angle, rot_code in rotations:
            test_img = cv2.rotate(gray_small, rot_code) if rot_code is not None else gray_small
            
            # Use detail=1 and paragraph=False to get confidence scores without crashing
            results = reader.readtext(test_img, detail=1, paragraph=False)
            
            # Only count text that the OCR is somewhat confident about (filters out upside-down gibberish)
            score = sum(len(text) * conf for bbox, text, conf in results if conf > 0.4)
            
            if score > max_chars:
                max_chars = score
                best_angle = angle
                
        logger.info(f"Natively detected rotation: {best_angle} degrees (Score: {max_chars})")
        if best_angle != 0:
            rot_code = dict(rotations)[best_angle]
            return cv2.rotate(img, rot_code)

    except Exception as e:
        logger.warning(f"Native rotation detection failed: {e}")
    
    return img


def _prepare_variants(img: np.ndarray) -> list[np.ndarray]:
    """
    Return several image variants for OCR.
    Using multiple passes dramatically improves accuracy on ID cards
    with watermarks, holograms, and uneven lighting.
    """
    variants = []

    # --- Variant 1: Original colour image (EasyOCR handles RGB well) ---
    rgb = cv2.cvtColor(img, cv2.COLOR_BGR2RGB)
    variants.append(rgb)

    # --- Variant 2: CLAHE-enhanced grayscale (good contrast, no binarisation) ---
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8))
    enhanced = clahe.apply(gray)
    blurred = cv2.GaussianBlur(enhanced, (0, 0), 3)
    sharpened = cv2.addWeighted(enhanced, 1.5, blurred, -0.5, 0)
    variants.append(sharpened)

    # --- Variant 3: Otsu threshold (auto-level, less destructive than adaptive) ---
    _, otsu = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    variants.append(otsu)

    # --- Variant 4: Adaptive threshold (handles localized glare and shadows) ---
    adaptive = cv2.adaptiveThreshold(gray, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY, 31, 2)
    variants.append(adaptive)

    return variants


# ---------------------------------------------------------------------------
# Text extraction
# ---------------------------------------------------------------------------

def extract_text(images_bytes: list[bytes]) -> str:
    """
    Run EasyOCR on multiple image variants across all uploaded images and merge results.
    """
    reader = get_reader()
    all_texts: list[str] = []

    for idx, img_bytes in enumerate(images_bytes):
        if not img_bytes:
            continue
            
        logger.info(f"Processing image {idx + 1}/{len(images_bytes)}")
        img = _decode_image(img_bytes)
        img = auto_rotate(img, reader)
        variants = _prepare_variants(img)

        for i, variant in enumerate(variants):
            try:
                results = reader.readtext(variant, detail=0, paragraph=True)
                text = " ".join(results)
                logger.info("Image %d Variant %d extracted %d chars", idx+1, i, len(text))
                all_texts.append(text)
            except Exception as e:
                logger.warning("Image %d Variant %d failed: %s", idx+1, i, e)

    # Pick the longest result (usually has the most successfully-read text)
    # and also build a merged text so fuzzy matching can search across all
    best = max(all_texts, key=len) if all_texts else ""
    merged = " ||| ".join(all_texts)  # separator so we don't accidentally fuse words

    logger.info("Best variant (%d chars): %s", len(best), best[:300])
    logger.info("Merged text total: %d chars", len(merged))

    return merged


# ---------------------------------------------------------------------------
# Matching helpers
# ---------------------------------------------------------------------------

def normalise(text: str) -> str:
    """Lower-case, strip extra whitespace / punctuation."""
    text = text.lower().strip()
    text = re.sub(r"[^a-z0-9\s/\-.]", "", text)
    text = re.sub(r"\s+", " ", text)
    return text


def match_field(query: str, document_text: str) -> dict:
    """
    Score how well *query* appears in *document_text*.
    Returns a dict with score (0-100), matched_text snippet, and status.
    """
    if not query or not query.strip():
        return {"score": 0, "status": "skipped", "matched_text": ""}

    q = normalise(query)
    doc = normalise(document_text)

    # --- Exact substring check ---
    if q in doc:
        return {"score": 100, "status": "verified", "matched_text": query}

    # --- Token-level search (good for names with switched order) ---
    tokens = q.split()
    token_scores = []
    for tok in tokens:
        best = fuzz.partial_ratio(tok, doc)
        token_scores.append(best)
    token_avg = int(sum(token_scores) / len(token_scores)) if token_scores else 0

    # --- Full fuzzy (partial) ---
    # We rely strictly on partial_ratio for scoring to ensure alphabet-to-alphabet sequence matching.
    # This prevents totally different addresses from scoring highly just because they share common keywords (like 'Karnataka').
    score = fuzz.partial_ratio(q, doc)

    # Find the best matching snippet for display
    matched_text = _find_best_snippet(q, doc)

    if score >= 85:
        status = "verified"
    elif score >= 60:
        status = "partial"
    else:
        status = "mismatch"

    return {"score": score, "status": status, "matched_text": matched_text}


def _find_best_snippet(query: str, doc: str, window: int = 50) -> str:
    """Try to locate the region of *doc* that best matches *query*."""
    best_score = 0
    best_snippet = ""
    q_len = len(query)
    for i in range(0, max(1, len(doc) - q_len + 1)):
        snippet = doc[i : i + q_len + window]
        s = fuzz.ratio(query, snippet[:q_len])
        if s > best_score:
            best_score = s
            best_snippet = snippet.strip()
    return best_snippet[:80]  # cap length


# ---------------------------------------------------------------------------
# Date helpers
# ---------------------------------------------------------------------------

_DATE_FORMATS = [
    "%d/%m/%Y", "%d-%m-%Y", "%Y-%m-%d", "%d %m %Y",
    "%d/%m/%y", "%d-%m-%y",
    "%d %b %Y", "%d %B %Y", "%B %d, %Y", "%b %d, %Y",
]


def normalise_date(raw: str) -> str:
    """Try to parse a date string into DD/MM/YYYY for consistent comparison."""
    raw = raw.strip()
    for fmt in _DATE_FORMATS:
        try:
            dt = datetime.strptime(raw, fmt)
            return dt.strftime("%d/%m/%Y")
        except ValueError:
            continue
    # Fallback — just return digits
    return re.sub(r"[^0-9]", "", raw)


def clean_ocr_numbers(text: str) -> str:
    """Fix common OCR misreads in numbers before fuzzy matching."""
    text = text.replace("o", "0").replace("O", "0")
    text = text.replace("i", "1").replace("I", "1").replace("l", "1")
    text = text.replace("s", "5").replace("S", "5")
    text = text.replace("b", "8").replace("B", "8")
    return text


def match_date(query: str, document_text: str) -> dict:
    """Specialised date matching that normalises before comparison."""
    if not query or not query.strip():
        return {"score": 0, "status": "skipped", "matched_text": ""}

    q_norm = normalise_date(query)
    doc_norm = normalise(document_text)

    # Try exact digits match with OCR corrections
    q_digits = re.sub(r"[^0-9]", "", query)
    doc_digits_corrected = re.sub(r"[^0-9]", "", clean_ocr_numbers(document_text))
    if q_digits and q_digits in doc_digits_corrected:
        return {"score": 100, "status": "verified", "matched_text": query}

    # Fall back to fuzzy
    return match_field(query, document_text)


def match_phone(query: str, document_text: str) -> dict:
    """Specialised phone matching that handles spaces properly without concatenating the entire document."""
    if not query or not query.strip():
        return {"score": 0, "status": "skipped", "matched_text": ""}

    # First, try an exact match ignoring spaces/hyphens with OCR corrections
    q_clean = re.sub(r"[^0-9]", "", query)
    doc_clean_corrected = re.sub(r"[^0-9]", "", clean_ocr_numbers(document_text))
    
    if q_clean and q_clean in doc_clean_corrected:
        return {"score": 100, "status": "verified", "matched_text": query}

    # If it fails, rely on standard fuzzy matching against the raw document text
    return match_field(query, document_text)


# ---------------------------------------------------------------------------
# API
# ---------------------------------------------------------------------------

@app.post("/api/match")
async def match_document(
    name: str = Form(""),
    dob: str = Form(""),
    phone: str = Form(""),
    address: str = Form(""),
    document_front: UploadFile = File(...),
    document_back: UploadFile = File(None),
):
    """Accept user details + document images, run OCR, and return match results."""
    try:
        images_to_process = []
        front_bytes = await document_front.read()
        if front_bytes:
            images_to_process.append(front_bytes)
            
        if document_back:
            back_bytes = await document_back.read()
            if back_bytes:
                images_to_process.append(back_bytes)
                
        if not images_to_process:
            return JSONResponse({"error": "No valid files uploaded."}, status_code=400)

        extracted_text = extract_text(images_to_process)

        results = {
            "extracted_text": extracted_text[:500],  # send a preview
            "fields": {
                "name": match_field(name, extracted_text),
                "dob": match_date(dob, extracted_text),
                "phone": match_phone(phone, extracted_text),
                "address": match_field(address, extracted_text),
            },
        }

        # Overall score
        scored_fields = [
            f for f in results["fields"].values() if f["status"] != "skipped"
        ]
        if scored_fields:
            results["overall_score"] = int(
                sum(f["score"] for f in scored_fields) / len(scored_fields)
            )
        else:
            results["overall_score"] = 0

        if results["overall_score"] >= 85:
            results["overall_status"] = "verified"
        elif results["overall_score"] >= 60:
            results["overall_status"] = "partial"
        else:
            results["overall_status"] = "mismatch"

        return results

    except Exception as exc:
        logger.exception("Error processing document")
        return JSONResponse({"error": str(exc)}, status_code=500)


# ---------------------------------------------------------------------------
# Static files & SPA fallback
# ---------------------------------------------------------------------------

# Mount static directory
static_dir = Path(__file__).parent / "static"
static_dir.mkdir(exist_ok=True)
app.mount("/static", StaticFiles(directory=str(static_dir)), name="static")


@app.get("/")
async def root():
    return FileResponse(str(static_dir / "index.html"))
