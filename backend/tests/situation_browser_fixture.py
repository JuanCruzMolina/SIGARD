"""Fixture descartable del navegador para «Situación actual» (Iteración A).

Base SQLite temporal, administrador ficticio y los datos generados de situation_fixture.seed_situation
(barrios, casos y clima ficticios con semilla fija). No lee .env, no usa PostgreSQL ni Docker. Al cerrarse
stdin el servidor se detiene y la base temporal se borra.
"""

import asyncio
from datetime import date
import json
import os
from pathlib import Path
import secrets
import socket
import sys
from tempfile import TemporaryDirectory

import uvicorn

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import config  # noqa: E402

ADMIN_EMAIL = "situacion-admin@example.test"
ADMIN_PASSWORD = "fictitious-situation-password"


def main():
    temporary_root = Path(__file__).resolve().parents[1] / ".tmp"
    temporary_root.mkdir(exist_ok=True)
    with TemporaryDirectory(prefix="situacion-browser-", dir=temporary_root) as directory:
        database_url = f"sqlite:///{Path(directory) / 'fixture.db'}"
        settings = config.Settings(
            _env_file=None, secret_key=secrets.token_urlsafe(48),
            database_url=database_url,
            auto_create_schema=True, admin_bootstrap_email=None, admin_bootstrap_password=None,
            cors_origins=os.environ.get("SIGARD_BROWSER_FRONTEND_URL", "http://127.0.0.1:5175"), admin_login_rate_limit=100,
        )
        # Set BEFORE any app module resolves get_settings (Depends captures the function at import time).
        config.get_settings = lambda: settings
        from app.main import create_app
        from situation_fixture import seed_situation
        from app.database import Base
        from app.models import User
        from app.security import hash_password

        app = create_app()
        Base.metadata.create_all(app.state.engine)
        with app.state.SessionLocal() as db:
            db.add(User(email=ADMIN_EMAIL, password_hash=hash_password(ADMIN_PASSWORD), rol="admin"))
            db.flush()
            seeded = seed_situation(db, reference=date(2026, 11, 22))
            db.commit()
        listener = socket.socket()
        listener.bind(("127.0.0.1", 0))
        listener.listen(128)
        listener.setblocking(False)
        server = uvicorn.Server(uvicorn.Config(app, log_level="error", access_log=False))

        async def run():
            async def stop_on_input():
                await asyncio.to_thread(sys.stdin.readline)
                server.should_exit = True
            print(json.dumps({"port": listener.getsockname()[1], "fixture": "sigard-situacion-actual", "postgis": False, "seeded": seeded}, default=str), flush=True)
            await asyncio.gather(server.serve(sockets=[listener]), stop_on_input())
        try:
            asyncio.run(run())
        finally:
            listener.close()
            app.state.engine.dispose()


if __name__ == "__main__":
    main()
