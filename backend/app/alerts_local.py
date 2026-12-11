"""Local administrative API (login, reports, content, accounts, alerts and the predictive
viewer routes) on 127.0.0.1:8767. Never deployment.

F2: this process opens the frozen predictive artifacts (`predictive_admin.build_service`)
and serves `/api/v1/research/predictive/*` only to authenticated administrators, behind the
local guard; internal alerts read the same service in process. `app.main` and any
deployment never mount those routes or open the artifacts. There is no other launcher.

  serve         persistent private SQLite (data/interim/official/internal-alerts-v1/,
                ignored by Git) + the local predictive service. Started by `npm run dev`
                (`dev:alerts` is an alias).
                Starts even without an account; readiness reports "admin": false.
  create-admin  interactive, one-time account creation; the password is never printed.
  session       disposable SQLite in backend/.tmp/sigard-alerts-*; a generated
                session-only admin is written to the coordinator pipe. For browser
                checks only: `--source local-research` (real predictive service) or
                `--source fictional` (generated alerts grid; viewer routes answer 503).

Schema: the ORM metadata (same as the demo); the Alembic chain needs PostGIS and
remains the path for managed installations (migration 20261114_06). `create_all` does not add
columns to existing tables (it does create new ones, such as the neighborhood publications), so `upgrade_local_schema` applies the case-import migrations (deletion and
sample-date origin) to an older persistent SQLite on start.
"""
import argparse
import asyncio
import getpass
import json
import os
from pathlib import Path
import secrets
import socket
import sys
import threading

BACKEND = Path(__file__).resolve().parents[1]
ROOT = BACKEND.parent
sys.path.insert(0, str(BACKEND))
PORT = 8767
PERSISTENT = ROOT / "data/interim/official/internal-alerts-v1/alerts.private.sqlite3"
ORIGIN = "http://127.0.0.1:5173"


def refuse_deployment():
    if any(os.environ.get(k) for k in ("VERCEL", "RENDER", "RAILWAY_ENVIRONMENT", "WEBSITE_INSTANCE_ID", "K_SERVICE")) \
            or Path("/.dockerenv").exists():
        raise SystemExit("Las alertas internas sólo se inician en el host local, fuera de despliegues y Docker")


def persistent_path():
    folder = PERSISTENT.parent
    official = (ROOT / "data/interim/official").resolve()
    if any(p.is_symlink() for p in (folder, PERSISTENT) if p.exists()) or not folder.resolve().is_relative_to(official):
        raise SystemExit("Ruta privada de alertas inválida")
    folder.mkdir(parents=True, exist_ok=True)
    return PERSISTENT.resolve()


def session_path(value):
    directory = Path(value)
    if directory.is_symlink() or directory.resolve().parent != (BACKEND / ".tmp").resolve() \
            or not directory.name.startswith("sigard-alerts-") or not directory.is_dir() or any(directory.iterdir()):
        raise ValueError("La sesión exige un directorio temporal propio y vacío")
    return directory.resolve() / "alerts.sqlite3"


DELETION_MIGRATION = BACKEND / "migrations/versions/20261209_01_case_import_deletion.py"
SAMPLE_DATE_MIGRATION = BACKEND / "migrations/versions/20261209_02_case_import_sample_date.py"


def _run_migration(engine, path):
    """Runs the `upgrade()` of an Alembic migration file against `engine`, in one transaction."""
    import importlib.util
    from alembic.migration import MigrationContext
    from alembic.operations import Operations

    spec = importlib.util.spec_from_file_location(f"local_{path.stem}", path)
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    with engine.begin() as connection:
        with Operations.context(MigrationContext.configure(connection)):
            migration.upgrade()


def upgrade_local_schema(engine):
    """Brings an existing local SQLite up to date: `create_all` creates missing tables but never adds columns.

    Runs the real `upgrade()` of the case-import migrations (batch mode rebuilds the SQLite table and keeps its
    rows) on `case_import_batches`: deletion when `deleted_at` is missing, and the sample-date origin when the
    table SQL in `sqlite_master` has no `'mixta'` in its reference check. Idempotent: an up-to-date or freshly
    created table is left alone. No other table is touched and no row is read or logged.
    """
    from sqlalchemy import inspect, text

    def table_sql():
        with engine.connect() as connection:
            return connection.execute(text("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'case_import_batches'")).scalar()

    inspector = inspect(engine)
    if not inspector.has_table("case_import_batches"):
        return
    if "deleted_at" not in {column["name"] for column in inspector.get_columns("case_import_batches")}:
        _run_migration(engine, DELETION_MIGRATION)
    if "'mixta'" not in (table_sql() or ""):
        _run_migration(engine, SAMPLE_DATE_MIGRATION)


def build_app(database_path):
    from app import config, database
    from sqlalchemy import event
    from sqlalchemy.engine import Engine

    database_url = f"sqlite:///{database_path.as_posix()}"

    @event.listens_for(Engine, "do_connect")
    def only_owned_sqlite(dialect, _record, args, _params):
        if dialect.name != "sqlite" or Path(args[0]).resolve() != database_path:
            raise RuntimeError("Sólo se admite el SQLite propio de alertas")

    class LocalSettings(config.Settings):
        @classmethod
        def settings_customise_sources(cls, settings_cls, init_settings, env_settings, dotenv_settings, file_secret_settings):
            return (init_settings,)  # no inherited DATABASE_URL, .env, bootstrap or secrets

    # A new secret per process: sessions end when the local API stops. The only inherited
    # option is the explicit opt-in to the generated fictional "Actividad registrada" package.
    # The neighborhood map publication is always "on" here, without reading the environment.
    activity = "fixture" if os.environ.get("SIGARD_PUBLIC_ACTIVITY") == "fixture" else None
    settings = LocalSettings(secret_key=secrets.token_urlsafe(48), database_url=database_url, auto_create_schema=True,
                             cors_origins=ORIGIN, admin_bootstrap_email=None, admin_bootstrap_password=None,
                             sigard_public_activity=activity, sigard_public_neighborhood_counts="on")
    config.get_settings = lambda: settings
    from app.main import app  # built with the settings above

    database.Base.metadata.create_all(app.state.engine)
    upgrade_local_schema(app.state.engine)
    return app


def create_admin():
    refuse_deployment()
    app = build_app(persistent_path())
    from app.models import User
    from app.schemas import AdminLogin
    from app.security import hash_password
    from sqlalchemy import func, select

    email = input("Correo del administrador local: ").strip()
    password = getpass.getpass("Contraseña (no se muestra): ")
    if password != getpass.getpass("Repetí la contraseña: "):
        raise SystemExit("Las contraseñas no coinciden")
    try:
        login = AdminLogin(email=email, password=password)
    except ValueError:
        raise SystemExit("Correo o contraseña inválidos (revisá la longitud mínima)") from None
    with app.state.SessionLocal() as db:
        if db.scalar(select(User.id).where(func.lower(User.email) == login.email.lower())):
            raise SystemExit("Ya existe una cuenta con ese correo")
        db.add(User(email=login.email, password_hash=hash_password(login.password.get_secret_value()), rol="admin"))
        db.commit()
    app.state.engine.dispose()
    print("Cuenta de administrador creada en el almacenamiento privado de alertas.")


def serve(app, readiness):
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", PORT))
        listener.listen(128)
        listener.setblocking(False)
        import uvicorn

        server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=PORT, log_level="error",
                                               access_log=False, proxy_headers=False, server_header=False))

        async def run():
            async def stop_on_input():
                await asyncio.to_thread(sys.stdin.readline)
                server.should_exit = True
            print(json.dumps(readiness), flush=True)  # private pipe to the coordinator
            await asyncio.gather(server.serve(sockets=[listener]), stop_on_input())

        try:
            asyncio.run(run())
        finally:
            app.state.engine.dispose()


def attach(app, source, storage):
    from fastapi.responses import JSONResponse

    app.state.alert_source = source
    nonce = secrets.token_urlsafe(24)

    @app.middleware("http")
    async def local_boundary(request, call_next):
        if request.url.path.startswith("/api/v1/geocoding/"):
            # Answered before CORSMiddleware: the local origin gets its CORS header here so the
            # page shows this message instead of a network failure.
            headers = {"Access-Control-Allow-Origin": ORIGIN, "Vary": "Origin"} if request.headers.get("origin") == ORIGIN else {"Vary": "Origin"}
            return JSONResponse(status_code=503, content={"detail": "No disponible en el entorno local de alertas."}, headers=headers)
        response = await call_next(request)
        response.headers["Cache-Control"] = "no-store"
        return response

    @app.get("/health/alerts", include_in_schema=False)
    def health():
        # "warm": the in-process alerts preload finished (it shares the CPU with the viewer).
        return {"alerts": True, "session": nonce, "storage": storage, "warm": warmed.is_set()}

    # Warm the compact prediction cache so the first retrospective preview is fast.
    warmed = threading.Event()

    def warm():
        try:
            source.preload()
        except Exception:
            pass  # unavailable source is reported by the API itself
        finally:
            warmed.set()
    threading.Thread(target=warm, daemon=True).start()
    return nonce


def predictive_service():
    """The frozen predictive service, or None if it cannot be built (viewer answers 503)."""
    from app.predictive_admin import build_service
    try:
        service = build_service()
    except Exception:
        print("El módulo predictivo local no pudo verificarse; el visor responderá 503.", file=sys.stderr)
        return None
    return service if service.reader is not None else None


def mount_viewer(app, service):
    # Imported only after build_app: predictive_admin imports app.security, which must bind
    # the local settings installed by build_app (never the inherited environment).
    from app.predictive_admin import mount
    mount(app, service)


def mount_audit(app):
    # Read-only audit trail (F6.6): only on this local administrative API, never in app.main or the demo.
    from app.admin_audit import mount
    mount(app)


def seed_public_reference_data(app):
    """Idempotent seed of versioned public reference data (prevention + 296 barrios).

    Existing sections and neighborhoods are preserved so repeated starts of
    `npm run dev` never overwrite local administrator edits.
    """
    from app.neighborhood_import import import_neighborhoods
    from app.prevention_seed import seed_from_file

    with app.state.SessionLocal() as db:
        seed_from_file(db)
        import_neighborhoods(
            db,
            ROOT / "frontend" / "public" / "data" / "barrios_la_rioja_2025.geojson",
        )


def main():
    refuse_deployment()
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("serve")
    sub.add_parser("create-admin")
    session = sub.add_parser("session")
    session.add_argument("--directory", required=True)
    session.add_argument("--source", choices=("fictional", "local-research"), required=True)
    args = parser.parse_args()
    if args.command == "create-admin":
        return create_admin()
    from app.alert_source import FictionalSource, LocalResearchSource
    if args.command == "serve":
        app = build_app(persistent_path())
        seed_public_reference_data(app)
        from app.models import User
        from sqlalchemy import select
        # Without an account the API still serves (login is simply refused) so `npm run dev`
        # starts; the coordinator prints the create-admin command. Never creates one.
        with app.state.SessionLocal() as db:
            admin = db.scalar(select(User.id).where(User.rol == "admin", User.active.is_(True)).limit(1)) is not None
        service = predictive_service()
        nonce = attach(app, LocalResearchSource(service), "persistent-private-sqlite")
        mount_viewer(app, service)
        mount_audit(app)
        return serve(app, {"session": nonce, "storage": "persistent-private-sqlite", "admin": admin,
                           "predictive": service is not None})
    app = build_app(session_path(args.directory))
    seed_public_reference_data(app)
    from app.models import User
    from app.security import hash_password
    email, password = f"alerts-{secrets.token_hex(4)}@example.test", secrets.token_urlsafe(24)
    with app.state.SessionLocal() as db:
        db.add(User(email=email, password_hash=hash_password(password), rol="admin"))
        db.commit()
    service = None if args.source == "fictional" else predictive_service()
    source = FictionalSource() if args.source == "fictional" else LocalResearchSource(service)
    nonce = attach(app, source, "disposable-sqlite")
    mount_viewer(app, service)
    mount_audit(app)
    serve(app, {"session": nonce, "storage": "disposable-sqlite", "email": email, "password": password,
                "predictive": service is not None})


if __name__ == "__main__":
    try:
        main()
    except SystemExit:
        raise
    except Exception:
        # Never echo settings, database URLs or credentials.
        print("La API local de alertas no pudo iniciarse o cerrarse. Revisá requisitos y el puerto 8767.", file=sys.stderr)
        raise SystemExit(1) from None
