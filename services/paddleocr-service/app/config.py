from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    ocr_service_token: str = ""
    ocr_use_gpu: bool = False
    ocr_lang: str = "en"
    ocr_max_file_bytes: int = 20 * 1024 * 1024  # 20 MB
    ocr_max_pages: int = 30
    ocr_pdf_dpi: int = 180

    model_config = {"env_prefix": "", "case_sensitive": False}


settings = Settings()
