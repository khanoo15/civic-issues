import logging
import requests
from config import Config

logger = logging.getLogger(__name__)


def send_email(to: str, subject: str, body: str) -> bool:
    """POST {to, subject, body} to LOGIC_APP_URL; if empty, log to console."""
    if not to:
        return False
    if not Config.LOGIC_APP_URL:
        print(f"[NOTIFY-CONSOLE] To: {to} | Subject: {subject} | Body: {body}")
        return True
    try:
        resp = requests.post(
            Config.LOGIC_APP_URL,
            json={"to": to, "subject": subject, "body": body},
            timeout=5,
        )
        if resp.status_code >= 400:
            logger.warning("Logic App returned %s: %s", resp.status_code, resp.text)
            return False
        return True
    except Exception as exc:
        logger.warning("Failed to send notification to %s: %s", to, exc)
        return False
