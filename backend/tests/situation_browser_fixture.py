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
- `--public-counts off|on`: publicación del mapa por barrio, fijada sólo en este proceso (no en el entorno ni en
  un .env). `off` (por defecto): la ruta pública responde 404 y el admin no puede publicar. `on`: carga la capa
  pública de barrios, fija hoy en 22/11/2026 para el cálculo por bloque (bloque 12 de 2026 en curso) y agrega
  casos ficticios deterministas con barrio: 12, 7, 5, 3 y 1 en cinco barrios del bloque 3 de 2026 y 6 en un
  barrio del bloque 12. Nada se publica de antemano: la prueba publica por el camino real (pantalla admin). La
  primera línea de salida informa esos casos y el id de uno del bloque 3 para retirarlo durante la prueba.
- `--history`: además, 1.200 casos ficticios activos de 2024 repartidos en las SE 5 a 20, con semilla fija; la
  primera línea de salida informa sus totales por semana.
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
# Con `--public-counts on` la base usa la capa pública de barrios (ya versionada y aprobada, sólo lectura).
# Los casos siguen siendo ficticios: sus coordenadas son generadas dentro de la ciudad.
PUBLIC_NEIGHBORHOODS = Path(__file__).resolve().parents[2] / "frontend" / "public" / "data" / "barrios_la_rioja_2025.geojson"
PUBLIC_COUNTS_TODAY = date(2026, 11, 22)  # bloque 12 de 2026 (SE 45 a 48) en curso
# Casos con barrio por bloque: (año, bloque) -> cantidades, una por barrio (los barrios, por código ascendente).
PUBLIC_COUNTS_CASES = {(2026, 3): [12, 7, 5, 3, 1], (2026, 12): [6]}


def seed_public_counts(db, admin_id):
    """Casos ficticios activos con barrio en el bloque 3 de 2026 y en el bloque 12 (en curso). El punto de cada caso
    es el promedio de los vértices del anillo exterior de su barrio; el conteo usa el barrio asignado, no el punto."""
    from datetime import datetime, time, timedelta, timezone

    from app import neighborhood_counts
    from app.epi_calendar import epi_week
    from app.models import ConfirmedCase, Neighborhood

    features = sorted(json.loads(PUBLIC_NEIGHBORHOODS.read_text(encoding="utf-8"))["features"], key=lambda f: f["properties"]["code"])
    ids = {row.code: row.id for row in db.query(Neighborhood).all()}
    used = iter(features)
    seeded, withdraw_id = {}, None
    for (epi_year, block), counts in PUBLIC_COUNTS_CASES.items():
        period = neighborhood_counts.block_period(epi_year, block)
        last = min(period.end, PUBLIC_COUNTS_TODAY)
        by_code = {}
        for count in counts:
            feature = next(used)
            code = feature["properties"]["code"]
            geometry = feature["geometry"]
            ring = geometry["coordinates"][0] if geometry["type"] == "Polygon" else geometry["coordinates"][0][0]
            longitude = sum(point[0] for point in ring) / len(ring)
            latitude = sum(point[1] for point in ring) / len(ring)
            for index in range(count):
                confirmed_on = period.start + timedelta(days=index % ((last - period.start).days + 1))
                created = datetime.combine(confirmed_on, time(12, 0), tzinfo=timezone.utc)
                year, number = epi_week(confirmed_on)
                case = ConfirmedCase(
                    latitude=latitude, longitude=longitude, address=f"Calle Ficticia Pública {index + 1}",
                    neighborhood_id=ids[code], confirmed_on=confirmed_on, symptoms_on=None, notified_on=None,
                    epi_year=year, epi_week=number, classification="confirmado", origin="manual", batch_id=None,
                    source_row=None, status="activo", is_fictitious=True, created_by=admin_id,
                    created_at=created, updated_at=created,
                )
                db.add(case)
                if withdraw_id is None:
                    db.flush()
                    withdraw_id = case.id
            by_code[code] = count
        seeded[f"{epi_year}-{block}"] = by_code
    db.flush()
    neighborhood_counts.argentina_today = lambda: PUBLIC_COUNTS_TODAY
    return {"today": PUBLIC_COUNTS_TODAY.isoformat(), "cases": seeded, "withdraw_case_id": withdraw_id}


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
            # Con coordenadas y domicilio, pero sin FIS ni toma de muestra: 422 «Falta la columna Fecha de inicio de síntomas (FIS) o Fecha de toma de muestra.».
            "missing_fis": encode(table_workbook(
                ["Calle Domicilio", "Numero Domicilio", "geocod_latitud_longitud", "Id Evento caso"],
                [["Calle Ficticia", 10, "-29.445, -66.865", "EVT-FICTICIO-0001"]],
            )),
        },
    }


def seed_history(db, admin_id, seed=20240101, total=1200, year=2024, weeks=range(5, 21)):
    """Casos ficticios activos de un año anterior: cada SE del rango recibe al menos uno; coordenadas generadas."""
    import random
    from datetime import datetime, time, timedelta, timezone

    from app.epi_calendar import epi_week_bounds
    from app.geo_utils import locate_neighborhood
    from app.models import ConfirmedCase
    from app.reports import CITY_BOUNDS

    rng = random.Random(seed)
    numbers = list(weeks)
    numbers += [rng.choice(numbers) for _ in range(total - len(numbers))]
    for index, number in enumerate(numbers):
        # Margen interior: los puntos quedan dentro de la ciudad y en los barrios de la fixture.
        latitude = rng.uniform(CITY_BOUNDS["south"] + 0.02, CITY_BOUNDS["north"] - 0.02)
        longitude = rng.uniform(CITY_BOUNDS["west"] + 0.02, CITY_BOUNDS["east"] - 0.02)
        confirmed_on = epi_week_bounds(year, number)[0] + timedelta(days=rng.randint(0, 6))
        created = datetime.combine(confirmed_on, time(12, 0), tzinfo=timezone.utc)
        neighborhood = locate_neighborhood(db, latitude, longitude)
        db.add(ConfirmedCase(
            latitude=latitude, longitude=longitude, address=f"Calle Ficticia {index + 1}",
            neighborhood_id=neighborhood.id if neighborhood else None, confirmed_on=confirmed_on, symptoms_on=None,
            notified_on=None, epi_year=year, epi_week=number, classification="confirmado", origin="manual",
            batch_id=None, source_row=None, status="activo", is_fictitious=True, created_by=admin_id,
            created_at=created, updated_at=created,
        ))
    db.flush()
    return {"epi_year": year, "total": total, "weeks": {number: numbers.count(number) for number in weeks}}


def main(argv=None):
    parser = argparse.ArgumentParser(description="Fixture descartable de Situación actual para pruebas de navegador.")
    parser.add_argument("--port", type=int, default=0)
    parser.add_argument("--sisa", action="store_true", help="Datos y libros de la importación SISA (Iteración C).")
    parser.add_argument("--public-counts", choices=("off", "on"), default="off", help="Publicación del mapa por barrio (con casos ficticios en `on`).")
    parser.add_argument("--history", action="store_true", help="1.200 casos ficticios de 2024 (SE 5 a 20).")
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
            public_counts = None
            if args.public_counts == "on":
                from app.neighborhood_import import import_neighborhoods

                import_neighborhoods(db, PUBLIC_NEIGHBORHOODS)
            seeded = seed_situation(db, reference=date(2026, 11, 22))
            if args.public_counts == "on":
                public_counts = seed_public_counts(db, admin.id)
            sisa = seed_sisa(db, admin.id) if args.sisa else None
            history = seed_history(db, admin.id) if args.history else None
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
            if public_counts is not None:
                ready["public_counts_seed"] = public_counts
            if sisa is not None:
                ready["sisa"] = sisa
            if history is not None:
                ready["history"] = history
            print(json.dumps(ready, default=str), flush=True)
            await asyncio.gather(server.serve(sockets=[listener]), stop_on_input())
        try:
            asyncio.run(run())
        finally:
            listener.close()
            app.state.engine.dispose()


if __name__ == "__main__":
    main()
