import os
import uuid
from datetime import datetime, timedelta, timezone
from config import Config


def _parse_conn_str(conn_str: str) -> dict:
    parts = {}
    for seg in conn_str.split(";"):
        if "=" in seg:
            k, v = seg.split("=", 1)
            parts[k.strip()] = v.strip()
    return parts


def upload_photo(file_bytes: bytes, extension: str) -> str:
    """Upload photo to private Azure Blob container (or local folder if not configured). Returns blob_name."""
    ext = extension.lower().lstrip(".")
    blob_name = f"{uuid.uuid4().hex}.{ext}"

    if Config.STORAGE_CONNECTION_STRING:
        from azure.storage.blob import BlobServiceClient, ContentSettings

        service = BlobServiceClient.from_connection_string(Config.STORAGE_CONNECTION_STRING)
        container = service.get_container_client(Config.STORAGE_CONTAINER)
        try:
            container.create_container()
        except Exception:
            pass
        content_type = "image/png" if ext == "png" else "image/jpeg"
        container.upload_blob(
            name=blob_name,
            data=file_bytes,
            overwrite=True,
            content_settings=ContentSettings(content_type=content_type),
        )
        return blob_name

    os.makedirs(Config.LOCAL_UPLOAD_DIR, exist_ok=True)
    path = os.path.join(Config.LOCAL_UPLOAD_DIR, blob_name)
    with open(path, "wb") as f:
        f.write(file_bytes)
    return blob_name


def generate_photo_sas_url(blob_name: str | None) -> str | None:
    """Generate a 15-minute read-only SAS URL for Azure Blob, or local dev path."""
    if not blob_name:
        return None
    if Config.STORAGE_CONNECTION_STRING:
        from azure.storage.blob import generate_blob_sas, BlobSasPermissions

        parts = _parse_conn_str(Config.STORAGE_CONNECTION_STRING)
        account_name = parts.get("AccountName", "")
        account_key = parts.get("AccountKey", "")
        if not account_name or not account_key:
            return None
        expiry = datetime.now(timezone.utc) + timedelta(minutes=15)
        sas_token = generate_blob_sas(
            account_name=account_name,
            container_name=Config.STORAGE_CONTAINER,
            blob_name=blob_name,
            account_key=account_key,
            permission=BlobSasPermissions(read=True),
            expiry=expiry,
        )
        return f"https://{account_name}.blob.core.windows.net/{Config.STORAGE_CONTAINER}/{blob_name}?{sas_token}"

    try:
        from flask import request

        base = request.host_url.rstrip("/")
        return f"{base}/api/local-photos/{blob_name}"
    except RuntimeError:
        return f"/api/local-photos/{blob_name}"
