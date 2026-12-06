import io
import threading
import time
import uuid
from typing import Any

import fitz  # PyMuPDF
import numpy as np
from PIL import Image, ImageEnhance, ImageOps

from .config import settings
from .schemas import OcrPageResult, OcrProcessResponse, OcrRegion

_ocr_lock = threading.Lock()
_ocr_instance: Any = None


def get_paddle_ocr():
    """Lazy-initialize PaddleOCR once per worker process."""
    global _ocr_instance
    if _ocr_instance is not None:
        return _ocr_instance
    with _ocr_lock:
        if _ocr_instance is None:
            from paddleocr import PaddleOCR

            _ocr_instance = PaddleOCR(
                use_angle_cls=True,
                lang=settings.ocr_lang,
                use_gpu=settings.ocr_use_gpu,
                show_log=False,
            )
    return _ocr_instance


def _preprocess_pil_image(img: Image.Image) -> tuple[np.ndarray, list[str]]:
    warnings: list[str] = []
    # Correct EXIF orientation where present
    img = ImageOps.exif_transpose(img).convert("RGB")
    w, h = img.size
    if w < 500 or h < 500:
        warnings.append("Low-resolution image detected; upscaling 2x for OCR clarity.")
        img = img.resize((w * 2, h * 2), Image.Resampling.BICUBIC)
    # Mild contrast enhancement helps faded/blurry scans without distorting text
    img = ImageEnhance.Contrast(img).enhance(1.2)
    return np.array(img), warnings


def _format_spatial_rows(regions: list[OcrRegion]) -> str:
    """Group OCR bounding boxes into horizontal rows (top-to-bottom, left-to-right)
    so tabular documents like university timetables preserve row/column alignment."""
    if not regions:
        return ""

    items: list[tuple[float, float, float, str]] = []
    for reg in regions:
        if not reg.bbox or len(reg.bbox) < 4:
            items.append((0.0, 0.0, 14.0, reg.text))
            continue
        xs = [pt[0] for pt in reg.bbox]
        ys = [pt[1] for pt in reg.bbox]
        y_center = sum(ys) / len(ys)
        x_left = min(xs)
        height = max(8.0, max(ys) - min(ys))
        items.append((y_center, x_left, height, reg.text))

    items.sort(key=lambda item: (item[0], item[1]))
    rows: list[list[tuple[float, float, float, str]]] = []
    for item in items:
        if not rows:
            rows.append([item])
            continue
        prev_row = rows[-1]
        prev_y = sum(r[0] for r in prev_row) / len(prev_row)
        tol = max(10.0, max(r[2] for r in prev_row) * 0.65)
        if abs(item[0] - prev_y) <= tol:
            prev_row.append(item)
        else:
            rows.append([item])

    formatted_lines: list[str] = []
    for row in rows:
        row.sort(key=lambda r: r[1])
        formatted_lines.append(" | ".join(r[3] for r in row))
    return "\n".join(formatted_lines)


def _run_ocr_on_array(arr: np.ndarray) -> tuple[str, list[OcrRegion], float | None]:
    ocr = get_paddle_ocr()
    raw = ocr.ocr(arr, cls=True)
    regions: list[OcrRegion] = []
    lines: list[str] = []
    confs: list[float] = []

    if raw and isinstance(raw, list):
        page_lines = raw[0] if len(raw) > 0 and isinstance(raw[0], list) else []
        for item in page_lines:
            if not isinstance(item, (list, tuple)) or len(item) < 2:
                continue
            bbox_raw, rec = item[0], item[1]
            if not isinstance(rec, (list, tuple)) or len(rec) < 2:
                continue
            txt = str(rec[0]).strip()
            conf_val = float(rec[1]) if rec[1] is not None else None
            if not txt:
                continue
            bbox = [[float(pt[0]), float(pt[1])] for pt in bbox_raw] if isinstance(bbox_raw, list) else []
            regions.append(OcrRegion(text=txt, bbox=bbox, confidence=conf_val))
            lines.append(txt)
            if conf_val is not None:
                confs.append(conf_val)

    avg_conf = round(sum(confs) / len(confs), 4) if confs else None
    spatial_text = _format_spatial_rows(regions) if regions else "\n".join(lines)
    return spatial_text, regions, avg_conf


def process_document_bytes(
    *,
    document_id: str,
    filename: str,
    content_type: str,
    data: bytes,
) -> OcrProcessResponse:
    started = time.monotonic()
    proc_id = f"ocr_{uuid.uuid4().hex[:16]}"

    if not data:
        return OcrProcessResponse(
            processingId=proc_id,
            documentId=document_id,
            status="failed",
            engine="paddleocr",
            pageCount=0,
            error="Empty file received.",
            elapsedMs=int((time.monotonic() - started) * 1000),
        )

    if len(data) > settings.ocr_max_file_bytes:
        return OcrProcessResponse(
            processingId=proc_id,
            documentId=document_id,
            status="failed",
            engine="paddleocr",
            pageCount=0,
            error=f"File exceeds maximum allowed size ({settings.ocr_max_file_bytes} bytes).",
            elapsedMs=int((time.monotonic() - started) * 1000),
        )

    is_pdf = content_type == "application/pdf" or filename.lower().endswith(".pdf") or data[:5] == b"%PDF-"
    pages: list[OcrPageResult] = []
    global_warnings: list[str] = []

    if is_pdf:
        try:
            doc = fitz.open(stream=data, filetype="pdf")
        except Exception:
            return OcrProcessResponse(
                processingId=proc_id,
                documentId=document_id,
                status="failed",
                engine="paddleocr",
                pageCount=0,
                error="Corrupted or unreadable PDF file.",
                elapsedMs=int((time.monotonic() - started) * 1000),
            )

        try:
            if doc.is_encrypted or doc.needs_pass:
                return OcrProcessResponse(
                    processingId=proc_id,
                    documentId=document_id,
                    status="failed",
                    engine="paddleocr",
                    pageCount=0,
                    error="Password-protected PDFs cannot be processed automatically.",
                    elapsedMs=int((time.monotonic() - started) * 1000),
                )

            total_pages = len(doc)
            if total_pages > settings.ocr_max_pages:
                global_warnings.append(
                    f"PDF has {total_pages} pages; truncated to configured limit of {settings.ocr_max_pages} pages."
                )
            pages_to_process = min(total_pages, settings.ocr_max_pages)

            # Process page-by-page without keeping all rendered bitmaps in memory
            for idx in range(pages_to_process):
                page = doc.load_page(idx)
                native_text = (page.get_text("text") or "").strip()
                pix = page.get_pixmap(dpi=settings.ocr_pdf_dpi, alpha=False)
                img = Image.frombytes("RGB", [pix.width, pix.height], pix.samples)
                del pix  # Release page bitmap immediately

                arr, p_warnings = _preprocess_pil_image(img)
                ocr_text, regions, avg_conf = _run_ocr_on_array(arr)
                combined_text = ocr_text if len(ocr_text) >= len(native_text) else native_text
                if native_text and not ocr_text:
                    p_warnings.append("Used embedded PDF text layer.")
                pages.append(
                    OcrPageResult(
                        pageNumber=idx + 1,
                        text=combined_text,
                        regions=regions,
                        averageConfidence=avg_conf,
                        warnings=p_warnings,
                    )
                )
        finally:
            doc.close()
    else:
        try:
            with Image.open(io.BytesIO(data)) as img:
                arr, p_warnings = _preprocess_pil_image(img)
        except Exception:
            return OcrProcessResponse(
                processingId=proc_id,
                documentId=document_id,
                status="failed",
                engine="paddleocr",
                pageCount=0,
                error="Corrupted or unsupported image file.",
                elapsedMs=int((time.monotonic() - started) * 1000),
            )

        ocr_text, regions, avg_conf = _run_ocr_on_array(arr)
        pages.append(
            OcrPageResult(
                pageNumber=1,
                text=ocr_text,
                regions=regions,
                averageConfidence=avg_conf,
                warnings=p_warnings,
            )
        )

    all_confs = [p.averageConfidence for p in pages if p.averageConfidence is not None]
    overall_conf = round(sum(all_confs) / len(all_confs), 4) if all_confs else None
    full_text = "\n\n".join(f"--- Page {p.pageNumber} ---\n{p.text}" for p in pages if p.text.strip())

    return OcrProcessResponse(
        processingId=proc_id,
        documentId=document_id,
        status="completed",
        engine="paddleocr",
        pageCount=len(pages),
        pages=pages,
        fullText=full_text,
        averageConfidence=overall_conf,
        warnings=global_warnings,
        elapsedMs=int((time.monotonic() - started) * 1000),
    )
