"""Situación actual: importación Excel con la fecha de toma de muestra cuando la FIS falta (SPEC fecha-toma-muestra).
Datos ficticios generados en la prueba; SQLite temporal; nada en disco ni Excel reales."""

import csv
import importlib.util
import io
import json
from datetime import date
from pathlib import Path

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import create_engine, select, text
from sqlalchemy.exc import IntegrityError

from app import sisa_rows
from app.epi_calendar import epi_week
from app.models import ConfirmedCase
from app.sisa_columns import CASE_ALIASES, IGNORED_ALIASES
from sisa_fixture import table_workbook
from test_prevention_content import auth
from test_situation_imports import (  # noqa: F401  (admin_today es una fixture)
    IMPORTS, admin_today, confirm, database_text, preview, remap, session, table_preview,
)


HEADERS = [
    "Calle Domicilio", "geocod_latitud", "geocod_longitud", "Fecha de inicio de síntomas", "Fecha de toma de muestra",
    "Semana Epi FIS", "Semana epi muestra", "CLASIFICACION CASO", "DNI",
]
FIS_COLUMN = 4
NO_DATE = "Sin fecha de inicio de síntomas ni de toma de muestra"
NO_COLUMN = "Falta la columna Fecha de inicio de síntomas (FIS) o Fecha de toma de muestra."
SE_FIS, SE_SAMPLE = "La SE FIS no coincide con la fecha", "La SE de muestra no coincide con la fecha"
SAMPLE_BAD = "Fecha de toma de muestra inválida"
FIS_BAD = "Fecha de inicio de síntomas inválida"
D5, D10, D11, D12 = date(2026, 11, 5), date(2026, 11, 10), date(2026, 11, 11), date(2026, 11, 12)


def row(number, fis, sample, week_fis=None, week_sample=None, latitude=-29.445):
    """Fila ficticia; el DNI es un valor de identidad que no debe aparecer en ningún lado."""
    return [
        f"Calle Ficticia {number}", latitude, -66.86 - number / 1000, fis, sample, week_fis, week_sample,
        "CASO CONFIRMADO", f"9999990{number}",
    ]


IDENTITY = tuple(f"9999990{number}" for number in range(1, 10))
MIXED = [
    row(1, "*Sin dato*", D10, "*Sin dato*", epi_week(D10)[1]),          # muestra, SE de muestra correcta
    row(2, D5, D12),                                                     # FIS válida: gana a la muestra
    row(3, "32/13/2022", D10),                                           # FIS inválida: sin respaldo
    row(4, "S/D", "-"),                                                  # ninguna fecha
    row(5, None, "no es fecha"),                                         # muestra inválida
    row(6, "-", D11, None, 1),                                           # SE de muestra distinta
    row(7, None, D12, None, "SE?"),                                      # SE no numérica: se ignora
    row(8, D5, None, 1, None),                                           # SE FIS distinta: error con FIS
    row(9, D5, D10, None, 1),                                            # con FIS no se controla la SE de muestra
]
EXPECTED = {  # fila de Excel (encabezado = 1) → motivo
    4: FIS_BAD, 5: NO_DATE, 6: SAMPLE_BAD, 7: SE_SAMPLE, 9: SE_FIS,
}


def upload(client, admin, rows, headers=HEADERS):
    response = preview(client, admin, table_workbook(headers, rows))
    assert response.status_code == 201, response.text
    return response.json()


def by_row(body):
    return {item["source_row"]: item for item in body["rows"]}


# ---------------------------------------------------------------- celdas

@pytest.mark.parametrize("value", ["*Sin dato*", "S/D", "-", "sin datos", "SD", "No informado", "  ", None])
def test_known_fillers_are_no_data_without_error(value):
    assert sisa_rows.normalize_cell("symptoms_on", value) == {"v": None, "bad": None}
    assert sisa_rows.normalize_cell("sampled_on", value) == {"v": None, "bad": None}


def test_other_text_is_invalid_and_dates_are_iso():
    assert sisa_rows.normalize_cell("symptoms_on", "32/13/2022") == {"v": None, "bad": FIS_BAD}
    assert sisa_rows.normalize_cell("sampled_on", "mañana") == {"v": None, "bad": SAMPLE_BAD}
    assert sisa_rows.normalize_cell("sampled_on", date(2026, 11, 10)) == {"v": "2026-11-10", "bad": None}
    assert sisa_rows.normalize_cell("epi_week_sample", "SE?") == {"v": None, "bad": None}
    assert sisa_rows.normalize_cell("epi_week_sample", 45.0) == {"v": 45, "bad": None}


def test_sample_columns_are_case_fields_and_no_longer_ignored():
    assert "sampled_on" in sisa_rows.CASE_FIELDS and "epi_week_sample" in sisa_rows.CASE_FIELDS
    assert "fecha toma muestra" in CASE_ALIASES["sampled_on"] and "semana epi muestra" in CASE_ALIASES["epi_week_sample"]
    assert "fecha toma de muestra" not in IGNORED_ALIASES and "semana epidemiologica muestra" not in IGNORED_ALIASES


# ---------------------------------------------------------------- filas y lote

def test_rows_fall_back_to_the_sample_date_and_the_batch_is_mixed(client, admin_today):
    body = upload(client, admin_today, MIXED)
    rows = by_row(body)
    assert {number: rows[number]["reason"] for number in EXPECTED} == EXPECTED
    assert [number for number, item in rows.items() if item["status"] == "valida"] == [2, 3, 8, 10]
    assert (rows[2]["reference_date"], rows[2]["reference_source"], rows[2]["symptoms_on"]) == ("2026-11-10", "muestra", None)
    assert (rows[3]["reference_date"], rows[3]["reference_source"], rows[3]["symptoms_on"]) == ("2026-11-05", "fis", "2026-11-05")
    assert (rows[8]["reference_date"], rows[8]["reference_source"], rows[8]["symptoms_on"]) == ("2026-11-12", "muestra", None)
    assert rows[4]["reference_date"] is None and rows[4]["reference_source"] is None  # FIS inválida: sin respaldo
    assert rows[5]["reference_date"] is None and rows[5]["reference_source"] is None
    assert rows[7]["reference_date"] == "2026-11-11" and rows[7]["reference_source"] == "muestra"
    assert body["batch"]["reference_date_source"] == "mixta" and body["batch"]["rows_sample"] == 2
    assert {key: body["counts"][key] for key in ("rows_read", "rows_valid", "rows_error")} == {"rows_read": 9, "rows_valid": 4, "rows_error": 5}
    mapping = {entry["source"]: entry["target"] for entry in body["mapping"]}
    assert mapping["Fecha de toma de muestra"] == "sampled_on" and mapping["Semana epi muestra"] == "epi_week_sample"
    assert body["unused_columns"] == []
    assert "9999990" not in json.dumps(body)


def test_confirmed_cases_keep_the_reference_date_and_no_invented_fis(client, admin_today):
    batch_id = upload(client, admin_today, MIXED)["batch"]["id"]
    done = confirm(client, admin_today, batch_id)
    assert done.status_code == 200, done.text
    assert done.json()["batch"]["reference_date_source"] == "mixta" and done.json()["batch"]["rows_sample"] == 2
    with session(client) as db:
        cases = db.scalars(select(ConfirmedCase).where(ConfirmedCase.batch_id == batch_id).order_by(ConfirmedCase.source_row)).all()
        assert [(case.source_row, case.confirmed_on, case.symptoms_on) for case in cases] == [
            (2, D10, None), (3, D5, D5), (8, D12, None), (10, D5, D5),
        ]
        assert (cases[0].epi_year, cases[0].epi_week) == epi_week(D10)
        assert not hasattr(cases[0], "reference_source")
    listed = client.get(IMPORTS, headers=auth(admin_today)).json()["items"][0]
    assert listed["reference_date_source"] == "mixta" and listed["rows_sample"] == 2
    got = client.get(f"{IMPORTS}/{batch_id}", headers=auth(admin_today)).json()
    assert got["batch"]["rows_sample"] == 2
    for token in IDENTITY:
        assert token not in database_text(client)


def test_batch_source_is_muestra_when_only_samples_and_fis_otherwise(client, admin_today):
    only_sample = upload(client, admin_today, [row(1, "*Sin dato*", D10), row(2, None, D12)])
    assert only_sample["batch"]["reference_date_source"] == "muestra" and only_sample["batch"]["rows_sample"] == 2
    only_fis = upload(client, admin_today, [row(1, D5, D10), row(2, D5, None)])
    assert only_fis["batch"]["reference_date_source"] == "fis" and only_fis["batch"]["rows_sample"] == 0
    none_valid = upload(client, admin_today, [row(1, "S/D", None)])
    assert none_valid["batch"]["reference_date_source"] == "fis" and none_valid["counts"]["rows_valid"] == 0


def test_a_valid_fis_is_never_replaced_by_the_sample(client, admin_today):
    body = upload(client, admin_today, [row(1, D5, D12), row(2, "32/13/2022", D12)])
    rows = by_row(body)
    assert (rows[2]["status"], rows[2]["reference_date"]) == ("valida", "2026-11-05")
    assert rows[3]["status"] == "error" and rows[3]["reason"] == FIS_BAD  # aunque haya muestra


def test_file_without_fis_column_uses_the_sample_and_without_both_is_422(client, admin_today):
    headers = [header for header in HEADERS if header not in ("Fecha de inicio de síntomas", "Semana Epi FIS")]
    rows = [[row(number, None, D10 if number == 1 else D12)[index] for index, header in enumerate(HEADERS) if header in headers]
            for number in (1, 2)]
    body = upload(client, admin_today, rows, headers)
    assert body["counts"]["rows_valid"] == 2 and body["batch"]["reference_date_source"] == "muestra"
    assert all(item["reference_source"] == "muestra" for item in body["rows"])
    bare = [header for header in headers if header not in ("Fecha de toma de muestra", "Semana epi muestra")]
    response = table_preview(client, admin_today, bare, [["Calle Ficticia 1", -29.445, -66.865, "CASO CONFIRMADO", "99999991"]])
    assert response.status_code == 422 and response.json()["detail"] == NO_COLUMN


def test_remapping_recalculates_the_batch_source(client, admin_today):
    batch_id = upload(client, admin_today, [row(1, "*Sin dato*", D10), row(2, D5, D12)])["batch"]["id"]
    assert client.get(f"{IMPORTS}/{batch_id}", headers=auth(admin_today)).json()["batch"]["reference_date_source"] == "mixta"
    without_fis = remap(client, admin_today, batch_id, "symptoms_on", None)
    assert without_fis.status_code == 200, without_fis.text
    batch = without_fis.json()["batch"]
    assert batch["reference_date_source"] == "muestra" and batch["rows_sample"] == 2
    assert {item["reference_source"] for item in without_fis.json()["rows"]} == {"muestra"}
    back = remap(client, admin_today, batch_id, "symptoms_on", FIS_COLUMN)
    assert back.json()["batch"]["reference_date_source"] == "mixta" and back.json()["batch"]["rows_sample"] == 1
    stored = client.get(f"{IMPORTS}/{batch_id}", headers=auth(admin_today)).json()["batch"]
    assert stored["reference_date_source"] == "mixta"


def test_errors_csv_has_the_sample_columns_and_no_identity(client, admin_today):
    rows = [row(1, "*Sin dato*", D10, latitude=-29.60), row(2, D5, D12, latitude=-29.60), row(3, "S/D", None)]
    batch_id = upload(client, admin_today, rows)["batch"]["id"]
    response = client.get(f"{IMPORTS}/{batch_id}/errors.csv", headers=auth(admin_today))
    assert response.status_code == 200
    table = list(csv.reader(io.StringIO(response.text)))
    assert table[0] == ["fila", "estado", "motivo", "latitud", "longitud", "domicilio", "fis", "toma_muestra", "origen_fecha"]
    lines = {line[0]: line for line in table[1:]}
    assert lines["2"][6:] == ["", "2026-11-10", "muestra"]
    assert lines["3"][6:] == ["2026-11-05", "", "fis"]
    assert lines["4"][6:] == ["", "", ""] and lines["4"][2] == NO_DATE
    for token in IDENTITY:
        assert token not in response.text


# ---------------------------------------------------------------- migración

def load_migration():
    path = Path(__file__).parents[1] / "migrations/versions/20261209_02_case_import_sample_date.py"
    spec = importlib.util.spec_from_file_location("case_import_sample_date_migration", path)
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    return migration


OLD_BATCHES = """
CREATE TABLE case_import_batches (
    id INTEGER PRIMARY KEY, code VARCHAR(40) NOT NULL, reference_date_source VARCHAR(10) NOT NULL,
    CONSTRAINT case_import_batches_reference_check CHECK (reference_date_source IN ('fis'))
)"""


def test_migration_up_down_on_isolated_sqlite(tmp_path):
    migration = load_migration()
    assert migration.down_revision == "20261209_01" and migration.revision == "20261209_02"
    insert = "INSERT INTO case_import_batches (code, reference_date_source) VALUES ('{}', '{}')"
    engine = create_engine(f"sqlite:///{tmp_path / 'migration.db'}")
    with engine.begin() as connection:
        connection.execute(text(OLD_BATCHES))
        connection.execute(text(insert.format("A", "fis")))
        with Operations.context(MigrationContext.configure(connection)):
            migration.upgrade()
            assert connection.execute(text("SELECT code FROM case_import_batches")).scalar_one() == "A"
            connection.execute(text(insert.format("B", "muestra")))
            connection.execute(text(insert.format("C", "mixta")))
            with pytest.raises(IntegrityError):
                connection.execute(text(insert.format("D", "otra")))
    with engine.begin() as connection:
        with Operations.context(MigrationContext.configure(connection)):
            migration.downgrade()
            sources = connection.execute(text("SELECT code, reference_date_source FROM case_import_batches ORDER BY code")).all()
            assert [tuple(item) for item in sources] == [("A", "fis"), ("B", "fis"), ("C", "fis")]
            with pytest.raises(IntegrityError):
                connection.execute(text(insert.format("E", "muestra")))
    engine.dispose()
