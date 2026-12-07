"""Fixture descartable del navegador para «Situación actual» (Iteraciones A a D).

Base SQLite temporal, administrador ficticio y los datos generados de situation_fixture.seed_situation
(barrios, casos y clima ficticios con semilla fija). No lee .env, no usa PostgreSQL ni Docker. Al cerrarse
stdin el servidor se detiene y la base temporal se borra.

Opciones:
- `--port N`: puerto fijo en 127.0.0.1 (por defecto, uno libre). El navegador de C llama a la API directamente,
  sin proxy, para que el archivo .xlsx viaje sin alterar sus bytes.
- `--sisa`: además de lo anterior, agrega un caso existente (para la duplicada «contra la base»), fija la fecha
  de referencia en 22/11/2026 y devuelve en la primera línea de salida los libros ficticios de sisa_fixture en
  base64. Los libros nunca se escriben en disco: el navegador los crea en memoria.
- `--public-counts off|fixture`: flag del mapa público por barrio (Iteración D), fijado sólo en este proceso
  (no en el entorno). `off` (por defecto) responde 404; `fixture` sirve conteos ficticios sobre los barrios cargados.
"""

import argparse
import asyncio
import base64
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
SISA_REFERENCE = date(2026, 11, 22)
# Con `--public-counts fixture` la base usa la capa pública de barrios (ya versionada y aprobada, sólo lectura).
# Los casos siguen siendo ficticios: sus coordenadas son generadas dentro de la ciudad.
PUBLIC_NEIGHBORHOODS = Path(__file__).resolve().parents[2] / "frontend" / "public" / "data" / "barrios_la_rioja_2025.geojson"


def seed_sisa(db, admin_id):
    """Caso ficticio que ya está en la base (la fila 8 de la fixture SISA es su duplicada) y los libros de prueba."""
    from sisa_fixture import (
        EXISTING_CASE, EXPECTED_COUNTS, IDENTITY_TOKENS, MAIN_SHEET, REVISION_SHEET, build_workbook, table_workbook,
    )
    from app import situation
    from app.epi_calendar import epi_week
    from app.models import ConfirmedCase, utcnow

    epi_year, epi_week_number = epi_week(EXISTING_CASE["confirmed_on"])
    db.add(ConfirmedCase(
        latitude=EXISTING_CASE["latitude"], longitude=EXISTING_CASE["longitude"], address="Calle Ficticia 60",
        neighborhood_id=None, confirmed_on=EXISTING_CASE["confirmed_on"], symptoms_on=None, notified_on=None,
        epi_year=epi_year, epi_week=epi_week_number, classification="confirmado", origin="manual", batch_id=None,
        source_row=None, status="activo", is_fictitious=True, created_by=admin_id, created_at=utcnow(), updated_at=utcnow(),
    ))
    db.flush()
    # Fecha de referencia fija para la importación de la fixture (los datos de la fila «futura» quedan futuros).
    situation.argentina_today = lambda: SISA_REFERENCE
    encode = lambda data: base64.b64encode(data).decode("ascii")
    return {
        "reference_today": SISA_REFERENCE.isoformat(),
        "expected_counts": EXPECTED_COUNTS,
        "identity_tokens": list(IDENTITY_TOKENS),
        "sheets": [REVISION_SHEET, MAIN_SHEET],
        "workbooks": {
            "valid": encode(build_workbook()),
            # Sin columnas de coordenadas (ni combinada ni separadas): 422 «no tiene columnas de coordenadas».
            "missing_columns": encode(table_workbook(
                ["Calle Domicilio", "Numero Domicilio", "Fecha de inicio de síntomas", "Id Evento caso"],
                [["Calle Ficticia", 10, date(2026, 11, 2), "EVT-FICTICIO-0001"]],
            )),
            # Con coordenadas y domicilio, pero sin FIS: 422 «Falta la columna Fecha de inicio de síntomas (FIS).».
            "missing_fis": encode(table_workbook(
                ["Calle Domicilio", "Numero Domicilio", "geocod_latitud_longitud", "Id Evento caso"],
                [["Calle Ficticia", 10, "-29.445, -66.865", "EVT-FICTICIO-0001"]],
            )),
        },
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description="Fixture descartable de Situación actual para pruebas de navegador.")
    parser.add_argument("--port", type=int, default=0)
    parser.add_argument("--sisa", action="store_true", help="Datos y libros de la importación SISA (Iteración C).")
    parser.add_argument("--public-counts", choices=("off", "fixture"), default="off", help="Flag de conteos públicos por barrio (Iteración D).")
    args = parser.parse_args(argv)
    temporary_root = Path(__file__).resolve().parents[1] / ".tmp"
    temporary_root.mkdir(exist_ok=True)
    with TemporaryDirectory(prefix="situacion-browser-", dir=temporary_root) as directory:
        database_url = f"sqlite:///{Path(directory) / 'fixture.db'}"
        settings = config.Settings(
            _env_file=None, secret_key=secrets.token_urlsafe(48),
            database_url=database_url,
            auto_create_schema=True, admin_bootstrap_email=None, admin_bootstrap_password=None,
            cors_origins=os.environ.get("SIGARD_BROWSER_FRONTEND_URL", "http://127.0.0.1:5175"), admin_login_rate_limit=100,
            # Sólo este proceso: el flag no se toma del entorno ni de un archivo .env.
            sigard_public_neighborhood_counts=args.public_counts,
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
            admin = User(email=ADMIN_EMAIL, password_hash=hash_password(ADMIN_PASSWORD), rol="admin")
            db.add(admin)
            db.flush()
            if args.public_counts == "fixture":
                from app.neighborhood_import import import_neighborhoods

                import_neighborhoods(db, PUBLIC_NEIGHBORHOODS)
            seeded = seed_situation(db, reference=date(2026, 11, 22))
            sisa = seed_sisa(db, admin.id) if args.sisa else None
            db.commit()
        listener = socket.socket()
        listener.bind(("127.0.0.1", args.port))
        listener.listen(128)
        listener.setblocking(False)
        server = uvicorn.Server(uvicorn.Config(app, log_level="error", access_log=False))

        async def run():
            async def stop_on_input():
                await asyncio.to_thread(sys.stdin.readline)
                server.should_exit = True
            ready = {"port": listener.getsockname()[1], "fixture": "sigard-situacion-actual", "postgis": False, "seeded": seeded, "public_counts": args.public_counts}
            if sisa is not None:
                ready["sisa"] = sisa
            print(json.dumps(ready, default=str), flush=True)
            await asyncio.gather(server.serve(sockets=[listener]), stop_on_input())
        try:
            asyncio.run(run())
        finally:
            listener.close()
            app.state.engine.dispose()


if __name__ == "__main__":
    main()
