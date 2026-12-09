from flask import Flask, jsonify
from flask_cors import CORS
from config import Config
from db import init_db
from routes.auth import auth_bp
from routes.public import public_bp
from routes.tickets import tickets_bp
from routes.dept import dept_bp
from routes.admin import admin_bp
from routes.system import system_bp


def create_app(db_url: str | None = None) -> Flask:
    if Config.APPLICATIONINSIGHTS_CONNECTION_STRING:
        try:
            from azure.monitor.opentelemetry import configure_azure_monitor

            configure_azure_monitor(
                connection_string=Config.APPLICATIONINSIGHTS_CONNECTION_STRING
            )
        except Exception as exc:
            print(f"[WARN] Azure Monitor setup skipped: {exc}")

    app = Flask(__name__)
    app.config["MAX_CONTENT_LENGTH"] = 6 * 1024 * 1024  # 6 MB request cap

    CORS(
        app,
        resources={r"/api/*": {"origins": Config.ALLOWED_ORIGINS}},
        supports_credentials=False,
        allow_headers=["Content-Type", "Authorization", "X-Internal-Key"],
        methods=["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
    )

    init_db(db_url)

    app.register_blueprint(auth_bp)
    app.register_blueprint(public_bp)
    app.register_blueprint(tickets_bp)
    app.register_blueprint(dept_bp)
    app.register_blueprint(admin_bp)
    app.register_blueprint(system_bp)

    @app.errorhandler(404)
    def handle_404(_err):
        return jsonify({"error": "Not found"}), 404

    @app.errorhandler(405)
    def handle_405(_err):
        return jsonify({"error": "Method not allowed"}), 405

    @app.errorhandler(413)
    def handle_413(_err):
        return jsonify({"error": "Payload too large"}), 413

    @app.errorhandler(500)
    def handle_500(_err):
        return jsonify({"error": "Internal server error"}), 500

    return app


app = create_app()

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=8000, debug=True)
