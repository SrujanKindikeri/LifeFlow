from typing import Literal, Optional
from pydantic import BaseModel, Field


class OcrRegion(BaseModel):
    text: str
    bbox: list[list[float]] = Field(default_factory=list)
    confidence: Optional[float] = None


class OcrPageResult(BaseModel):
    pageNumber: int
    text: str
    regions: list[OcrRegion] = Field(default_factory=list)
    averageConfidence: Optional[float] = None
    warnings: list[str] = Field(default_factory=list)


class OcrProcessResponse(BaseModel):
    processingId: str
    documentId: str
    status: Literal["completed", "partial", "failed"]
    engine: str
    pageCount: int
    pages: list[OcrPageResult] = Field(default_factory=list)
    fullText: str = ""
    averageConfidence: Optional[float] = None
    warnings: list[str] = Field(default_factory=list)
    error: Optional[str] = None
    elapsedMs: int = 0
