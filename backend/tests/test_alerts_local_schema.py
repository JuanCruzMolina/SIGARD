"""`alerts_local.upgrade_local_schema`: una base local previa recibe las columnas del borrado de cargas al iniciar.

Cada caso corre en un proceso Python aislado (como `npm run dev`): `build_app` fija la configuración global y un
filtro de conexiones SQLite. Sólo SQLite en tmp_path con datos ficticios; nunca `persistent_path()` ni `data/`.
"""

import json
import os
from pathlib import Path
import subprocess
import sys

BACKEND = Path(__file__).resolve().parents[1]

PRELUDE = """
import json
from datetime import date, datetime, timezone
from pathlib import Path
import sqlite3
import sys

sys.path.insert(0, {backend!r})
from sqlalchemy import create_engine, text
from app import database, models

# app.security se importa después de build_app: debe enlazar la configuración local, no la heredada.
db_path = Path({db_path!r})
NEW_COLUMNS = {"deleted_at", "deleted_by", "deleted_cases"}


def snapshot(path):
    connection = sqlite3.connect(path)
    try:
        schema = connection.execute("SELECT name, sql FROM sqlite_master ORDER BY name").fetchall()
        tables = [name for name, _sql in schema if connection.execute(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", (name,)).fetchone()]
        rows = {name: connection.execute(f'SELECT * FROM "{name}" ORDER BY 1').fetchall() for name in tables}
        return schema, rows
    finally:
        connection.close()
"""

# Base con datos ficticios (admin, un lote y dos casos) creada con el ORM actual.
SEED_DB = """
engine = create_engine(f"sqlite:///{db_path.as_posix()}")
database.Base.metadata.create_all(engine)
now = datetime(2026, 11, 24, 12, 0, tzinfo=timezone.utc)
with database.build_session_factory(engine)() as db:
    admin = models.User(email="admin@example.test", password_hash="hash-ficticio-no-utilizable", rol="admin")
    db.add(admin)
    db.flush()
    db.add(models.CaseImportBatch(
        code="SISA-2026-11-24-01", file_name="planilla-ficticia.xlsx", file_sha256="0" * 64, sheet_name="Hoja 1",
        reference_date_source="fis", rows_read=2, rows_valid=2, status="importado", ignored_columns=[],
        mapping_json=[], created_by=admin.id, created_at=now, finished_at=now))
    db.flush()
    for number in (1, 2):
        db.add(models.ConfirmedCase(
            latitude=-29.42, longitude=-66.85, address=f"Calle Ficticia {number}", confirmed_on=date(2026, 11, 10),
            epi_year=2026, epi_week=46, classification="confirmado", origin="excel_sisa", batch_id=1, source_row=number,
            status="activo", is_fictitious=True, created_by=admin.id, created_at=now, updated_at=now))
    db.commit()
engine.dispose()
"""

# Esquema anterior de case_import_batches: sin las tres columnas y con las checks sin 'borrado' ni 'mixta'.
OLD_TABLE = """
connection = sqlite3.connect(db_path)
connection.execute("PRAGMA foreign_keys = OFF")
connection.executescript('''
CREATE TABLE case_import_batches_old (
    id INTEGER NOT NULL PRIMARY KEY, code VARCHAR(40) NOT NULL, file_name VARCHAR(120) NOT NULL,
    file_sha256 VARCHAR(64) NOT NULL, sheet_name VARCHAR(64) NOT NULL, reference_date_source VARCHAR(10) NOT NULL,
    rows_read INTEGER NOT NULL, rows_valid INTEGER NOT NULL, rows_error INTEGER NOT NULL, rows_duplicate INTEGER NOT NULL,
    ignored_columns JSON NOT NULL, mapping_json JSON NOT NULL, status VARCHAR(12) NOT NULL,
    created_by INTEGER NOT NULL REFERENCES usuarios (id), created_at DATETIME NOT NULL, finished_at DATETIME,
    UNIQUE (code),
    CONSTRAINT case_import_batches_status_check CHECK (status IN ('validado', 'importando', 'importado', 'fallido')),
    CONSTRAINT case_import_batches_reference_check CHECK (reference_date_source IN ('fis')),
    CONSTRAINT case_import_batches_counts_check CHECK (rows_read >= 0 AND rows_valid >= 0 AND rows_error >= 0 AND rows_duplicate >= 0)
);
INSERT INTO case_import_batches_old SELECT id, code, file_name, file_sha256, sheet_name, reference_date_source,
    rows_read, rows_valid, rows_error, rows_duplicate, ignored_columns, mapping_json, status, created_by, created_at,
    finished_at FROM case_import_batches;
DROP TABLE case_import_batches;
ALTER TABLE case_import_batches_old RENAME TO case_import_batches;
''')
connection.commit()
connection.close()
before_schema, before_rows = snapshot(db_path)
old_columns = {row[1] for row in sqlite3.connect(db_path).execute("PRAGMA table_info(case_import_batches)")}
assert not NEW_COLUMNS & old_columns
"""
OLD_SCHEMA = SEED_DB + OLD_TABLE

# Base que ya tiene la migración de borrado (columnas y 'borrado') pero no la del origen de fecha ('mixta').
DELETION_ONLY = SEED_DB + """
connection = sqlite3.connect(db_path)
connection.execute("PRAGMA foreign_keys = OFF")
connection.executescript('''
CREATE TABLE case_import_batches_old (
    id INTEGER NOT NULL PRIMARY KEY, code VARCHAR(40) NOT NULL, file_name VARCHAR(120) NOT NULL,
    file_sha256 VARCHAR(64) NOT NULL, sheet_name VARCHAR(64) NOT NULL, reference_date_source VARCHAR(10) NOT NULL,
    rows_read INTEGER NOT NULL, rows_valid INTEGER NOT NULL, rows_error INTEGER NOT NULL, rows_duplicate INTEGER NOT NULL,
    ignored_columns JSON NOT NULL, mapping_json JSON NOT NULL, status VARCHAR(12) NOT NULL,
    created_by INTEGER NOT NULL REFERENCES usuarios (id), created_at DATETIME NOT NULL, finished_at DATETIME,
    deleted_at DATETIME, deleted_by INTEGER REFERENCES usuarios (id), deleted_cases INTEGER,
    UNIQUE (code),
    CONSTRAINT case_import_batches_status_check CHECK (status IN ('validado', 'importando', 'importado', 'fallido', 'borrado')),
    CONSTRAINT case_import_batches_reference_check CHECK (reference_date_source IN ('fis')),
    CONSTRAINT case_import_batches_counts_check CHECK (rows_read >= 0 AND rows_valid >= 0 AND rows_error >= 0 AND rows_duplicate >= 0)
);
INSERT INTO case_import_batches_old SELECT id, code, file_name, file_sha256, sheet_name, reference_date_source,
    rows_read, rows_valid, rows_error, rows_duplicate, ignored_columns, mapping_json, status, created_by, created_at,
    finished_at, deleted_at, deleted_by, deleted_cases FROM case_import_batches;
DROP TABLE case_import_batches;
ALTER TABLE case_import_batches_old RENAME TO case_import_batches;
''')
connection.commit()
connection.close()
before_schema, before_rows = snapshot(db_path)
assert "'mixta'" not in dict(before_schema)["case_import_batches"]
"""


def run(tmp_path, body):
    db_path = (tmp_path / "alerts-schema-test.sqlite3").resolve()
    script = PRELUDE.replace("{backend!r}", repr(str(BACKEND))).replace("{db_path!r}", repr(str(db_path))) + body
    result = subprocess.run(
        [sys.executable, "-I", "-B", "-c", script], capture_output=True, text=True, cwd=str(BACKEND.parent),
        creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
    )
    assert result.returncode == 0, result.stderr[-2000:]
    return json.loads(result.stdout.strip().splitlines()[-1])


def test_previous_local_database_is_upgraded_on_build_app_and_keeps_its_rows(tmp_path):
    result = run(tmp_path, OLD_SCHEMA + """
from app import alerts_local, config
from fastapi.testclient import TestClient

app = alerts_local.build_app(db_path)
try:
    after_schema, after_rows = snapshot(db_path)
    columns = {row[1] for row in sqlite3.connect(db_path).execute("PRAGMA table_info(case_import_batches)")}
    check_sql = dict(after_schema)["case_import_batches"]
    old_row = before_rows["case_import_batches"][0]
    new_row = after_rows["case_import_batches"][0]
    other_tables_equal = all(after_rows[name] == rows for name, rows in before_rows.items() if name != "case_import_batches")

    from app.security import create_access_token  # tras build_app: enlaza la configuración local
    with app.state.SessionLocal() as db:
        admin = db.query(models.User).one()
        token = create_access_token(admin, config.get_settings())
    client = TestClient(app)
    headers = {"Authorization": "Bearer " + token}
    listed = client.get("/api/v1/admin/situation/imports", headers=headers)
    deleted = client.delete("/api/v1/admin/situation/imports/1", headers=headers)
    cases = [row[0] for row in sqlite3.connect(db_path).execute("SELECT status FROM confirmed_cases ORDER BY id")]
finally:
    app.state.engine.dispose()

print(json.dumps({
    "columns": NEW_COLUMNS <= columns,
    "check": "'borrado'" in check_sql,
    "reference_check": "'mixta'" in check_sql,
    "same_batch_row": list(new_row[:len(old_row)]) == list(old_row),
    "batches": len(after_rows["case_import_batches"]),
    "other_tables_equal": other_tables_equal,
    "listed": [listed.status_code, [item["status"] for item in listed.json()["items"]]],
    "deleted": [deleted.status_code, deleted.json().get("status"), deleted.json().get("deleted_cases")],
    "cases": cases,
}))
""")
    assert result == {
        "columns": True, "check": True, "reference_check": True, "same_batch_row": True, "batches": 1, "other_tables_equal": True,
        "listed": [200, ["importado"]], "deleted": [200, "borrado", 2], "cases": ["retirado", "retirado"],
    }


def test_upgrade_is_idempotent_on_an_upgraded_database(tmp_path):
    result = run(tmp_path, OLD_SCHEMA + """
from app import alerts_local

app = alerts_local.build_app(db_path)
try:
    first = snapshot(db_path)
    alerts_local.upgrade_local_schema(app.state.engine)
    second = snapshot(db_path)
    third = snapshot(db_path)
finally:
    app.state.engine.dispose()
print(json.dumps({"unchanged": first == second == third}))
""")
    assert result == {"unchanged": True}


def test_database_with_only_the_deletion_migration_gets_the_sample_date_check(tmp_path):
    result = run(tmp_path, DELETION_ONLY + """
from app import alerts_local

app = alerts_local.build_app(db_path)
try:
    first = snapshot(db_path)
    columns = {row[1] for row in sqlite3.connect(db_path).execute("PRAGMA table_info(case_import_batches)")}
    with app.state.SessionLocal() as db:
        for number, source in enumerate(("muestra", "mixta"), start=2):
            db.add(models.CaseImportBatch(
                code=f"SISA-2026-11-24-0{number}", file_name="planilla-ficticia.xlsx", file_sha256="1" * 64,
                sheet_name="Hoja 1", reference_date_source=source, rows_read=0, rows_valid=0, rows_error=0,
                rows_duplicate=0, status="validado", ignored_columns=[], mapping_json=[], created_by=1, created_at=datetime.now(timezone.utc)))
        db.commit()
    alerts_local.upgrade_local_schema(app.state.engine)
    second = snapshot(db_path)
    sources = [row[0] for row in sqlite3.connect(db_path).execute("SELECT reference_date_source FROM case_import_batches ORDER BY id")]
finally:
    app.state.engine.dispose()

old_row = before_rows["case_import_batches"][0]
print(json.dumps({
    "reference_check": "'mixta'" in dict(first[0])["case_import_batches"],
    "deletion_kept": NEW_COLUMNS <= columns and "'borrado'" in dict(first[0])["case_import_batches"],
    "same_batch_row": list(first[1]["case_import_batches"][0]) == list(old_row),
    "other_tables_equal": all(first[1][name] == rows for name, rows in before_rows.items() if name != "case_import_batches"),
    "sources": sources,
    "second_upgrade_changes_nothing": second[0] == first[0],
}))
""")
    assert result == {
        "reference_check": True, "deletion_kept": True, "same_batch_row": True, "other_tables_equal": True,
        "sources": ["fis", "muestra", "mixta"], "second_upgrade_changes_nothing": True,
    }


def test_new_database_is_not_modified_by_a_second_upgrade(tmp_path):
    result = run(tmp_path, """
from app import alerts_local

app = alerts_local.build_app(db_path)
try:
    columns = {row[1] for row in sqlite3.connect(db_path).execute("PRAGMA table_info(case_import_batches)")}
    first = snapshot(db_path)
    alerts_local.upgrade_local_schema(app.state.engine)
    second = snapshot(db_path)
finally:
    app.state.engine.dispose()
print(json.dumps({"has_columns": NEW_COLUMNS <= columns, "unchanged": first == second}))
""")
    assert result == {"has_columns": True, "unchanged": True}
