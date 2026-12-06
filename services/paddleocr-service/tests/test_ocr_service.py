import io
import os
import fitz
from PIL import Image, ImageDraw
from fastapi.testclient import TestClient

os.environ["OCR_SERVICE_TOKEN"] = "test-ocr-secret"

from app.config import settings
settings.ocr_service_token = "test-ocr-secret"

from app.main import app


client = TestClient(app)


def _make_sample_png() -> bytes:
    img = Image.new("RGB", (600, 200), color=(255, 255, 255))
    draw = ImageDraw.Draw(img)
    draw.text((20, 40), "CSE316 Operating Systems", fill=(0, 0, 0))
    draw.text((20, 100), "Grade: A+  Credits: 4", fill=(0, 0, 0))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def _make_sample_pdf(pages: int = 2, encrypt: bool = False) -> bytes:
    doc = fitz.open()
    for i in range(pages):
        page = doc.new_page()
        page.insert_text((72, 72), f"Page {i + 1}: CSE316 Operating Systems SGPA 8.85")
    if encrypt:
        return doc.tobytes(encryption=fitz.PDF_ENCRYPT_AES_256, owner_pw="owner", user_pw="user")
    return doc.tobytes()


def test_health_and_auth_enforcement():
    h = client.get("/health")
    assert h.status_code == 200
    assert h.json()["ok"] is True

    # Missing token must be rejected with 401
    r = client.post(
        "/v1/ocr/process",
        files={"file": ("test.png", _make_sample_png(), "image/png")},
        data={"documentId": "doc_1"},
    )
    assert r.status_code == 401


def test_rejects_corrupted_and_encrypted_pdfs():
    headers = {"X-OCR-Service-Token": "test-ocr-secret"}

    bad = client.post(
        "/v1/ocr/process",
        headers=headers,
        files={"file": ("bad.pdf", b"not-a-pdf", "application/pdf")},
        data={"documentId": "doc_bad"},
    )
    assert bad.status_code == 422

    enc = client.post(
        "/v1/ocr/process",
        headers=headers,
        files={"file": ("enc.pdf", _make_sample_pdf(1, encrypt=True), "application/pdf")},
        data={"documentId": "doc_enc"},
    )
    assert enc.status_code == 422
    assert "Password-protected" in enc.json()["detail"]


def test_processes_multipage_pdf_and_image_with_paddleocr():
    headers = {"X-OCR-Service-Token": "test-ocr-secret"}

    pdf_res = client.post(
        "/v1/ocr/process",
        headers=headers,
        files={"file": ("grade.pdf", _make_sample_pdf(2), "application/pdf")},
        data={"documentId": "doc_pdf"},
    )
    assert pdf_res.status_code == 200
    pdf_json = pdf_res.json()
    assert pdf_json["pageCount"] == 2
    assert len(pdf_json["pages"]) == 2
    assert "CSE316" in pdf_json["fullText"]

    img_res = client.post(
        "/v1/ocr/process",
        headers=headers,
        files={"file": ("card.png", _make_sample_png(), "image/png")},
        data={"documentId": "doc_img"},
    )
    assert img_res.status_code == 200
    img_json = img_res.json()
    assert img_json["pageCount"] == 1
    assert img_json["engine"] == "paddleocr"
