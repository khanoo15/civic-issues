import os
import sys
import pytest

BACKEND_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

os.environ["DB_CONNECTION_STRING"] = ""
os.environ["STORAGE_CONNECTION_STRING"] = ""

from config import Config
Config.DB_CONNECTION_STRING = ""
from app import create_app
from seed import seed_database
from routes.auth import _otp_rate_bucket


@pytest.fixture()
def client(tmp_path):
    Config.DEMO_OTP = True
    Config.LOGIC_APP_URL = ""
    Config.STORAGE_CONNECTION_STRING = ""
    Config.LOCAL_UPLOAD_DIR = str(tmp_path / "uploads")
    _otp_rate_bucket.clear()

    db_file = tmp_path / "test_civic.db"
    app = create_app(db_url=f"sqlite:///{db_file}")
    app.config["TESTING"] = True
    seed_database()

    with app.test_client() as test_client:
        yield test_client
