import os
from dotenv import load_dotenv

load_dotenv()


class Config:
    DB_CONNECTION_STRING = os.getenv("DB_CONNECTION_STRING", "").strip()
    STORAGE_CONNECTION_STRING = os.getenv("STORAGE_CONNECTION_STRING", "").strip()
    STORAGE_CONTAINER = os.getenv("STORAGE_CONTAINER", "hazard-photos").strip()
    JWT_SECRET = os.getenv("JWT_SECRET", "dev-insecure-secret-change-me").strip()
    JWT_EXPIRY_HOURS = 12
    LOGIC_APP_URL = os.getenv("LOGIC_APP_URL", "").strip()
    INTERNAL_KEY = os.getenv("INTERNAL_KEY", "dev-internal-key").strip()
    APP_VERSION = os.getenv("APP_VERSION", "1.0.0").strip()
    APPLICATIONINSIGHTS_CONNECTION_STRING = os.getenv(
        "APPLICATIONINSIGHTS_CONNECTION_STRING", ""
    ).strip()
    ALLOWED_ORIGINS = [
        o.strip()
        for o in os.getenv(
            "ALLOWED_ORIGINS",
            "http://localhost:5500,http://127.0.0.1:5500,http://localhost:8080,http://127.0.0.1:8080",
        ).split(",")
        if o.strip()
    ]
    DEMO_OTP = os.getenv("DEMO_OTP", "false").strip().lower() == "true"
    LOCAL_SQLITE_PATH = os.getenv("LOCAL_SQLITE_PATH", "civic_issues.db").strip()
    LOCAL_UPLOAD_DIR = os.getenv("LOCAL_UPLOAD_DIR", "local_uploads").strip()
    MAX_PHOTO_BYTES = 5 * 1024 * 1024  # 5 MB
    ALLOWED_PHOTO_EXTS = {"jpg", "jpeg", "png"}
