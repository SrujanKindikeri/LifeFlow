import hmac
from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, UploadFile, status

from .config import settings
from .processor import process_document_bytes
from .schemas import OcrProcessResponse

app = FastAPI(title="LifeFlow PaddleOCR Service", version="1.0.0")


def verify_service_token(
    x_ocr_service_token: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
) -> None:
    expected = settings.ocr_service_token.strip()
    if not expected:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="OCR_SERVICE_TOKEN is not configured on the OCR service.",
        )

    provided = (x_ocr_service_token or "").strip()
    if not provided and authorization and authorization.lower().startswith("bearer "):
        provided = authorization[7:].strip()

    if not provided or not hmac.compare_digest(provided, expected):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Unauthorized OCR service request.",
        )


@app.get("/health")
def health():
    return {
        "ok": True,
        "engine": "paddleocr",
        "gpu": settings.ocr_use_gpu,
        "authConfigured": bool(settings.ocr_service_token.strip()),
    }


@app.post("/v1/ocr/process", response_model=OcrProcessResponse, dependencies=[Depends(verify_service_token)])
async def process_document(
    file: UploadFile = File(...),
    documentId: str = Form(default=""),
):
    raw = await file.read()
    result = process_document_bytes(
        document_id=documentId or "unknown",
        filename=file.filename or "document",
        content_type=file.content_type or "",
        data=raw,
    )
    if result.status == "failed":
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=result.error or "OCR failed")
    return result
