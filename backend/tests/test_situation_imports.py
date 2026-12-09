"""Situación actual, Iteración C: importación de Excel SISA con el formato real. Datos ficticios; SQLite temporal; nada en disco."""

import csv
import hashlib
import io
import json
import logging
import tempfile
from datetime import date, timedelta
from types import SimpleNamespace

import pytest
from openpyxl import load_workbook
from sqlalchemy import select, text

from app import admin_audit, situation, sisa_workbook
from app.epi_calendar import epi_week
from app.models import CaseImportBatch, CaseImportRow, ConfirmedCase, ConfirmedCaseAudit, utcnow
from app.sisa_columns import TEMPLATE_HEADERS
from app.sisa_workbook import MAX_DATA_ROWS, MAX_FILE_BYTES, XLSX_MIME
from sisa_fixture import (
    EXISTING_CASE, EXPECTED_COUNTS, EXPECTED_REASONS, IDENTITY_TOKENS, UNREAD_TOKEN, build_workbook, table_workbook,
)
from test_prevention_content import add_user, auth
from test_situation_create import TODAY, add_neighborhoods, case_body


BASE = "/api/v1/admin/situation"
IMPORTS, PREVIEW, TEMPLATE = f"{BASE}/imports", f"{BASE}/imports/preview", f"{BASE}/imports/template.xlsx"
CASES, SUMMARY = f"{BASE}/cases", f"{BASE}/summary"
FILE_NAME = "planilla-sisa-ficticia.xlsx"
MAIN, REVISION = "Hoja 1", "Revision"
VALID_ROWS = [3, 4, 5, 6]
FIS_DATES = {date(2026, 10, 29), date(2026, 11, 5), date(2026, 11, 10), date(2026, 11, 12)}
# Columnas de «Hoja 1» (1-based): ver sisa_fixture.MAIN_HEADERS.
STREET, NUMBER, COORDINATES, FIS, WEEK, CLASSIFICATION, ADDRESS, IDENTITY_EVENT = 2, 3, 4, 8, 9, 10, 12, 7


@pytest.fixture
def admin_today(client, monkeypatch):
    monkeypatch.setattr(situation, "argentina_today", lambda: TODAY)
    admin = add_user(client)
    # Caso ya cargado en la base: su punto y fecha son los de la fila 8 del archivo (duplicada contra la base).
    created = client.post(CASES, headers=auth(admin), json=case_body(
        latitude=EXISTING_CASE["latitude"], longitude=EXISTING_CASE["longitude"],
        confirmed_on=EXISTING_CASE["confirmed_on"].isoformat()))
    assert created.status_code == 201, created.text
    return admin


def session(client):
    return client.app.state.SessionLocal()


def preview(client, admin, data=None, name=FILE_NAME, content_type=XLSX_MIME, sheet=None):
    payload = build_workbook() if data is None else data
    form = {"sheet": sheet} if sheet is not None else None
    return client.post(PREVIEW, headers=auth(admin), files={"file": (name, payload, content_type)}, data=form)


def preview_batch(client, admin, **kwargs) -> int:
    response = preview(client, admin, **kwargs)
    assert response.status_code == 201, response.text
    return response.json()["batch"]["id"]


def confirm(client, admin, batch_id):
    return client.post(f"{IMPORTS}/{batch_id}/confirm", headers=auth(admin))


def remap(client, admin, batch_id, target, column):
    return client.patch(f"{IMPORTS}/{batch_id}/mapping", headers=auth(admin), json={"target": target, "column": column})


def database_text(client) -> str:
    """Todo el contenido de todas las tablas SQLite, como texto (para buscar valores de identidad)."""
    chunks = []
    with client.app.state.engine.connect() as connection:
        names = [row[0] for row in connection.execute(text("SELECT name FROM sqlite_master WHERE type = 'table'"))]
        for name in names:
            for row in connection.execute(text(f'SELECT * FROM "{name}"')):
                chunks.append(" ".join(str(value) for value in row))
    return "\n".join(chunks)


def table_preview(client, admin, headers, rows, sheet=None):
    return preview(client, admin, table_workbook(headers, rows), sheet=sheet)


# ---------------------------------------------------------------- hojas, encabezado y contrato de vista previa

def test_preview_picks_the_sheet_with_coordinate_values_and_reports_all_sheets(client, admin_today):
    add_neighborhoods(client)
    data = build_workbook()
    response = preview(client, admin_today, data)
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["sheet"] == MAIN
    assert body["sheets"] == [
        {"name": REVISION, "recognized": True, "has_coordinates": False},
        {"name": MAIN, "recognized": True, "has_coordinates": True},
    ]
    assert body["batch"]["code"] == "SISA-2026-11-24-01" and body["batch"]["status"] == "validado"
    assert body["batch"]["sheet"] == MAIN and body["batch"]["reference_date_source"] == "fis"
    assert body["batch"]["file_name"] == FILE_NAME
    assert body["batch"]["file_sha256"] == hashlib.sha256(data).hexdigest()
    assert body["counts"] == EXPECTED_COUNTS
    assert [row["source_row"] for row in body["rows"] if row["status"] == "valida"] == VALID_ROWS
    assert {row["source_row"]: row["reason"] for row in body["rows"] if row["status"] != "valida"} == EXPECTED_REASONS
    assert body["batch"]["ignored_columns"] == ["id evento caso"]
    assert {"Localidad Residencia", "Departamento Residencia", "Provincia residencia"} <= set(body["unused_columns"])
    mapping = {entry["column"]: entry for entry in body["mapping"]}
    assert mapping[IDENTITY_EVENT] == {"column": 7, "source": "id evento caso", "target": None, "status": "identidad"}
    assert mapping[STREET] == {"column": 2, "source": "Calle Domicilio", "target": "street", "status": "usada"}
    assert mapping[NUMBER]["target"] == "street_number" and mapping[COORDINATES]["target"] == "coordinates"
    assert mapping[FIS]["target"] == "symptoms_on" and mapping[WEEK]["target"] == "epi_week_fis"
    assert mapping[CLASSIFICATION]["target"] == "classification" and mapping[ADDRESS]["target"] == "address"
    assert body["rows"][0]["address"] == "Calle Ficticia 10"
    assert body["rows"][0]["symptoms_on"] == "2026-10-29"
    assert body["rows"][0]["neighborhood"]["name"] == "Barrio Alfa ficticio"


def test_sheet_parameter_selects_a_sheet_and_unknown_sheet_is_422(client, admin_today):
    response = preview(client, admin_today, sheet=REVISION)
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["sheet"] == REVISION and body["batch"]["sheet"] == REVISION
    assert body["counts"]["rows_read"] == 3 and body["counts"]["rows_valid"] == 0
    assert {row["reason"] for row in body["rows"]} == {"Sin coordenadas"}
    unknown = preview(client, admin_today, sheet="No existe")
    assert unknown.status_code == 422
    assert unknown.json()["detail"] == "No existe la hoja indicada en el archivo."


def test_combined_coordinates_are_used_when_separate_ones_are_absent_and_separate_win(client, admin_today):
    headers = [
        "Calle Domicilio", "geocod_latitud", "geocod_longitud", "geocod_latitud_longitud",
        "Fecha de inicio de síntomas", "Fecha de confirmación", "CLASIFICACION CASO", "DNI",
    ]
    rows = [
        # Lat y lng separadas: la combinada está fuera de la ciudad y no se usa; la confirmación no es la referencia.
        ["Calle Ficticia", -29.445, -66.865, "-29.0, -66.0", date(2026, 11, 2), date(2026, 11, 20), "CASO CONFIRMADO",
         "99999910"],
        # Sin separadas: se usa la combinada, con «−» y sin espacio.
        ["Calle Ficticia 2", None, None, "−29.445;−66.855", date(2026, 11, 3), None, "caso confirmado", "99999911"],
    ]
    batch_id = preview_batch(client, admin_today, data=table_workbook(headers, rows))
    body = client.get(f"{IMPORTS}/{batch_id}", headers=auth(admin_today)).json()
    assert body["counts"]["rows_valid"] == 2
    assert confirm(client, admin_today, batch_id).status_code == 200
    with session(client) as db:
        cases = db.scalars(select(ConfirmedCase).where(ConfirmedCase.batch_id == batch_id).order_by(ConfirmedCase.source_row)).all()
        first, second = cases
        assert (first.latitude, first.longitude) == (-29.445, -66.865)
        assert (second.latitude, second.longitude) == (-29.445, -66.855)
        assert first.confirmed_on == first.symptoms_on == date(2026, 11, 2)
        assert second.confirmed_on == second.symptoms_on == date(2026, 11, 3)
    for token in ("99999910", "99999911"):
        assert token not in database_text(client)


def test_coordinate_and_address_targets_only_accept_their_own_columns(client, admin_today):
    headers = ["Calle Domicilio", "geocod_latitud", "geocod_longitud", "geocod_latitud_longitud",
               "Fecha de inicio de síntomas", "CLASIFICACION CASO"]
    rows = [["Calle Ficticia", -29.445, -66.865, "-29.445, -66.855", date(2026, 11, 2), "CASO CONFIRMADO"]]
    batch_id = preview_batch(client, admin_today, data=table_workbook(headers, rows))
    assert remap(client, admin_today, batch_id, "coordinates", 2).status_code == 422  # separada: otro campo
    assert remap(client, admin_today, batch_id, "latitude", 4).status_code == 422     # combinada: otro campo
    assert remap(client, admin_today, batch_id, "coordinates", 4).status_code == 200
    moved = remap(client, admin_today, batch_id, "coordinates", None)
    assert moved.status_code == 200 and moved.json()["counts"]["rows_valid"] == 1  # la separada basta
    assert remap(client, admin_today, batch_id, "address", 1).status_code == 422      # no es columna de domicilio
    assert remap(client, admin_today, batch_id, "street", 7).status_code == 422       # columna inexistente


def test_rejects_sheets_without_coordinates_address_fis_or_header(client, admin_today):
    cases = [
        (["Calle Domicilio", "Fecha de inicio de síntomas", "Sexo"], [["Calle Ficticia", date(2026, 11, 2), "F"]],
         "no tiene columnas de coordenadas"),
        (["geocod_latitud", "geocod_longitud", "Fecha de inicio de síntomas", "Sexo"], [[-29.4, -66.8, date(2026, 11, 2), "F"]],
         "no tiene columnas de domicilio"),
        (["Calle Domicilio", "geocod_latitud", "geocod_longitud", "Fecha de confirmación", "Sexo"],
         [["Calle Ficticia", -29.445, -66.865, date(2026, 11, 2), "F"]],
         "Falta la columna Fecha de inicio de síntomas (FIS) o Fecha de toma de muestra."),
        (["Nada", "Otro"], [["a", "b"]], "No se reconoce el encabezado SISA"),
        (["Calle Domicilio", "geocod_latitud", "geocod_longitud", "Fecha de inicio de síntomas"], [],
         "no tiene filas de datos"),
    ]
    for headers, rows, message in cases:
        response = table_preview(client, admin_today, headers, rows)
        assert response.status_code == 422, response.text
        assert message in response.json()["detail"], response.text


def test_template_is_recognized_by_the_importer(client, admin_today):
    template = client.get(TEMPLATE, headers=auth(admin_today)).content
    response = preview(client, admin_today, template)
    # Encabezados aceptados: la plantilla vacía llega a la comprobación de filas, no a la de encabezado.
    assert response.status_code == 422 and response.json()["detail"] == "El archivo no tiene filas de datos para importar."


# ---------------------------------------------------------------- rechazos de archivo

def test_upload_never_touches_the_disk(client, admin_today, tmp_path, monkeypatch):
    scratch = tmp_path / "scratch"
    scratch.mkdir()
    monkeypatch.setattr(tempfile, "tempdir", str(scratch))
    # Control: el mismo monitor ve un volcado a disco de SpooledTemporaryFile, así que la prueba es sensible.
    control = tempfile.SpooledTemporaryFile(max_size=8)
    control.write(b"x" * 64)
    assert list(scratch.iterdir())
    control.close()
    assert list(scratch.iterdir()) == []
    data = build_workbook(padding_rows=100)  # más de 1 MB: superaría el umbral de spool de Starlette
    assert len(data) > 1024 * 1024
    response = preview(client, admin_today, data)
    assert response.status_code == 201, response.text
    assert confirm(client, admin_today, response.json()["batch"]["id"]).status_code == 200
    assert list(scratch.rglob("*")) == []


def test_file_close_to_the_limit_is_accepted_and_still_leaves_no_files(client, admin_today, tmp_path, monkeypatch):
    scratch = tmp_path / "scratch"
    scratch.mkdir()
    monkeypatch.setattr(tempfile, "tempdir", str(scratch))
    data = build_workbook(padding_rows=420)
    assert 8 * 1024 * 1024 < len(data) < MAX_FILE_BYTES
    response = preview(client, admin_today, data)
    assert response.status_code == 201, response.text
    assert list(scratch.rglob("*")) == []


def test_rejects_files_that_are_not_xlsx_too_big_or_corrupt(client, admin_today):
    cases = [
        (preview(client, admin_today, build_workbook(), name="planilla.csv"), "Formato no admitido"),
        (preview(client, admin_today, build_workbook(), content_type="text/plain"), "Tipo de archivo no admitido"),
        (preview(client, admin_today, b"no es un zip", name="planilla.xlsx"), "no es un .xlsx válido"),
        (preview(client, admin_today, b"PK\x03\x04" + b"\x00" * 200, name="planilla.xlsx"), "no es un .xlsx válido o está dañado"),
        (preview(client, admin_today, b"PK\x03\x04" + b"0" * MAX_FILE_BYTES, name="planilla.xlsx"), "supera 10 MB"),
        (preview(client, admin_today, b"PK\x03\x04" + b"0" * (MAX_FILE_BYTES + 200_000), name="planilla.xlsx"), "supera 10 MB"),
    ]
    for response, message in cases:
        assert response.status_code == 422, response.text
        assert message in response.json()["detail"], response.text
    with session(client) as db:
        assert db.scalar(select(ConfirmedCase.id).where(ConfirmedCase.origin == "excel_sisa").limit(1)) is None
        assert db.scalar(select(CaseImportBatch.id).limit(1)) is None


def test_file_name_is_sanitized(client, admin_today):
    response = preview(client, admin_today, build_workbook(), name="../../Planilla SISA?.xlsx")
    assert response.status_code == 201, response.text
    assert response.json()["batch"]["file_name"] == "Planilla SISA_.xlsx"


def test_viewer_cannot_import(client, admin_today):
    viewer = add_user(client, email="visor@example.test", role="user")
    assert preview(client, viewer).status_code == 403


# ---------------------------------------------------------------- dominio: FIS, SE, clasificación y domicilio

def test_fis_is_the_reference_and_confirmation_column_is_not_used(client, admin_today):
    headers = ["Calle Domicilio", "Número", "geocod_latitud_longitud", "Fecha de inicio de síntomas",
               "Fecha de confirmación", "Fecha de notificación", "CLASIFICACION CASO"]
    rows = [["Calle Ficticia", 1, "-29.445, -66.865", date(2026, 11, 2), date(2026, 11, 20), date(2026, 11, 21),
             "CASO CONFIRMADO"]]
    batch_id = preview_batch(client, admin_today, data=table_workbook(headers, rows))
    assert confirm(client, admin_today, batch_id).status_code == 200
    with session(client) as db:
        case = db.scalars(select(ConfirmedCase).where(ConfirmedCase.batch_id == batch_id)).one()
        assert case.confirmed_on == case.symptoms_on == date(2026, 11, 2)
        assert case.notified_on is None and (case.epi_year, case.epi_week) == epi_week(date(2026, 11, 2))
        assert db.get(CaseImportBatch, batch_id).reference_date_source == "fis"


def test_imported_cases_are_listed_by_fis_in_the_window(client, admin_today):
    batch_id = preview_batch(client, admin_today)
    assert confirm(client, admin_today, batch_id).status_code == 200
    listing = client.get(CASES, headers=auth(admin_today), params={"include_outside_window": True}).json()["items"]
    imported = [item for item in listing if item["origin"] == "excel_sisa"]
    assert {item["confirmed_on"] for item in imported} == {day.isoformat() for day in FIS_DATES}


def test_epi_week_fis_must_match_the_fis_and_text_is_ignored(client, admin_today):
    batch_id = preview_batch(client, admin_today)
    body = client.get(f"{IMPORTS}/{batch_id}", headers=auth(admin_today)).json()
    assert body["counts"] == EXPECTED_COUNTS
    # La fila 15 trae SE 1 para una FIS de 10/11/2026: la SE se compara con la calculada. Sin columna de SE no se
    # compara nada, así que la fila pasa (la SE del archivo es sólo una verificación).
    moved = remap(client, admin_today, batch_id, "epi_week_fis", None)
    assert moved.status_code == 200
    assert moved.json()["counts"]["rows_valid"] == EXPECTED_COUNTS["rows_valid"] + 1
    assert remap(client, admin_today, batch_id, "epi_week_fis", WEEK).json()["counts"] == EXPECTED_COUNTS


def test_classification_must_be_a_confirmed_case_and_is_assumed_without_column(client, admin_today):
    headers = ["Calle Domicilio", "geocod_latitud_longitud", "Fecha de inicio de síntomas", "CLASIFICACION CASO"]
    rows = [
        ["Calle Ficticia", "-29.445, -66.865", date(2026, 11, 2), "CASO CONFIRMADO"],
        ["Calle Ficticia 2", "-29.445, -66.855", date(2026, 11, 3), None],
        ["Calle Ficticia 3", "-29.445, -66.845", date(2026, 11, 4), "CASO DESCARTADO"],
        ["Calle Ficticia 4", "-29.445, -66.835", date(2026, 11, 5), "Caso Confirmado"],
    ]
    body = table_preview(client, admin_today, headers, rows).json()
    # Sin título: el encabezado está en la fila 1 y los datos empiezan en la 2.
    reasons = {row["source_row"]: row["reason"] for row in body["rows"] if row["status"] != "valida"}
    assert reasons == {3: "Sin clasificación", 4: "No es un caso confirmado"}
    assert body["counts"]["rows_valid"] == 2
    # Sin columna de clasificación se asume confirmado.
    without = ["Calle Domicilio", "geocod_latitud_longitud", "Fecha de inicio de síntomas"]
    assert table_preview(client, admin_today, without, [["Calle Ficticia", "-29.445, -66.865", date(2026, 11, 2)]]).json()[
        "counts"]["rows_valid"] == 1


def test_street_and_number_are_joined_and_full_address_is_the_fallback(client, admin_today):
    body = preview(client, admin_today).json()
    addresses = {row["source_row"]: row["address"] for row in body["rows"]}
    assert addresses[3] == "Calle Ficticia 10"
    assert addresses[5] == "Calle Ficticia 30 bis"
    assert addresses[6] == "Calle Ficticia 40"
    assert addresses[16] is None  # fila 16: DNI en el domicilio, sin domicilio válido


# ---------------------------------------------------------------- mapeo

def test_remap_revalidates_and_rejects_invalid_choices(client, admin_today):
    add_neighborhoods(client)
    batch_id = preview_batch(client, admin_today)
    cleared = remap(client, admin_today, batch_id, "symptoms_on", None)
    assert cleared.status_code == 200 and cleared.json()["counts"]["rows_valid"] == 0
    assert all(entry["status"] == "disponible" for entry in cleared.json()["mapping"] if entry["target"] == "symptoms_on")
    assert remap(client, admin_today, batch_id, "symptoms_on", FIS).json()["counts"] == EXPECTED_COUNTS
    assert remap(client, admin_today, batch_id, "symptoms_on", IDENTITY_EVENT).status_code == 422  # identidad
    assert remap(client, admin_today, batch_id, "symptoms_on", 1).status_code == 422               # no reconocida
    assert remap(client, admin_today, batch_id, "address", STREET).status_code == 422               # otro campo
    assert remap(client, admin_today, batch_id, "symptoms_on", 999).status_code == 422
    assert remap(client, admin_today, batch_id, "nombre", FIS).status_code == 422
    assert client.patch(f"{IMPORTS}/{batch_id}/mapping", headers=auth(admin_today),
                        json={"target": "address", "column": ADDRESS, "dni": "x"}).status_code == 422


def test_mapping_is_locked_after_import(client, admin_today):
    batch_id = preview_batch(client, admin_today)
    assert confirm(client, admin_today, batch_id).status_code == 200
    assert remap(client, admin_today, batch_id, "epi_week_fis", WEEK).status_code == 409


def test_unused_and_identity_columns_are_never_read(client, admin_today):
    body = preview(client, admin_today).json()
    assert "Localidad Residencia" in body["unused_columns"]
    assert "id evento caso" not in body["unused_columns"]  # identidad: va en ignored_columns, no en unused
    assert UNREAD_TOKEN not in json.dumps(body, ensure_ascii=False)


# ---------------------------------------------------------------- confirmación

def test_confirm_imports_only_valid_rows_with_origin_batch_and_audit(client, admin_today):
    ids = add_neighborhoods(client)
    batch_id = preview_batch(client, admin_today)
    response = confirm(client, admin_today, batch_id)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["batch"]["status"] == "importado" and body["batch"]["finished_at"]
    assert body["counts"] == EXPECTED_COUNTS
    with session(client) as db:
        cases = db.scalars(
            select(ConfirmedCase).where(ConfirmedCase.batch_id == batch_id).order_by(ConfirmedCase.source_row)
        ).all()
        assert [case.source_row for case in cases] == VALID_ROWS
        assert all(case.origin == "excel_sisa" and case.is_fictitious is False and case.status == "activo" for case in cases)
        assert len({case.created_at for case in cases}) == 1
        first = cases[0]
        assert first.neighborhood_id == ids["barrio-alfa"]
        assert first.symptoms_on == first.confirmed_on == date(2026, 10, 29)
        assert (first.epi_year, first.epi_week) == epi_week(date(2026, 10, 29))
        audits = db.scalars(select(ConfirmedCaseAudit).where(ConfirmedCaseAudit.action == "import")).all()
        assert len(audits) == 1 and audits[0].case_id is None and audits[0].actor_id == first.created_by
        assert json.loads(audits[0].changes_json) == {
            "batch_code": "SISA-2026-11-24-01", "rows_read": 17, "rows_inserted": 4, "rows_error": 11, "rows_duplicate": 2,
        }


def test_confirm_is_idempotent(client, admin_today):
    batch_id = preview_batch(client, admin_today)
    first = confirm(client, admin_today, batch_id)
    second = confirm(client, admin_today, batch_id)
    assert first.status_code == 200 and second.status_code == 200
    assert second.json() == first.json()
    with session(client) as db:
        assert db.query(ConfirmedCase).filter(ConfirmedCase.batch_id == batch_id).count() == 4
        assert db.query(ConfirmedCaseAudit).filter(ConfirmedCaseAudit.action == "import").count() == 1


def test_confirm_rechecks_duplicates_against_the_base(client, admin_today):
    add_neighborhoods(client)
    batch_id = preview_batch(client, admin_today)
    # Entre la vista previa y la confirmación aparece en la base el punto y la FIS de la fila 4.
    created = client.post(CASES, headers=auth(admin_today), json=case_body(
        latitude=-29.445, longitude=-66.875, confirmed_on="2026-11-05"))
    assert created.status_code == 201, created.text
    body = confirm(client, admin_today, batch_id).json()
    assert body["counts"] == {"rows_read": 17, "rows_valid": 3, "rows_error": 11, "rows_duplicate": 3}
    errors = client.get(f"{IMPORTS}/{batch_id}/errors.csv", headers=auth(admin_today)).text
    assert "4,duplicada,Ya cargada en la base" in errors


def test_base_duplicates_are_found_before_importing(client, admin_today):
    body = preview(client, admin_today).json()
    assert body["counts"]["rows_duplicate"] == 2
    assert {row["source_row"]: row["reason"] for row in body["rows"] if row["status"] == "duplicada"} == {
        7: "Repetida dentro del archivo", 8: "Ya cargada en la base",
    }


def test_audit_summarizes_the_import_with_batch_code_and_counts_only(client, admin_today):
    batch_id = preview_batch(client, admin_today)
    assert confirm(client, admin_today, batch_id).status_code == 200
    with session(client) as db:
        audit = db.scalars(select(ConfirmedCaseAudit).where(ConfirmedCaseAudit.action == "import")).one()
        target, summary = admin_audit.details(db, [SimpleNamespace(category="casos", id=audit.id)], None)[("casos", audit.id)]
    assert target == {"batch_code": "SISA-2026-11-24-01"}
    assert summary == {"rows_read": 17, "rows_inserted": 4, "rows_error": 11, "rows_duplicate": 2}


def test_summary_and_cases_reflect_the_import(client, admin_today):
    batch_id = preview_batch(client, admin_today)
    assert confirm(client, admin_today, batch_id).status_code == 200
    summary = client.get(SUMMARY, headers=auth(admin_today)).json()
    assert summary["last_load"]["origin"] == "excel_sisa" and summary["last_load"]["rows"] == 4
    listing = client.get(CASES, headers=auth(admin_today), params={"include_outside_window": True}).json()
    imported = [item for item in listing["items"] if item["origin"] == "excel_sisa"]
    assert len(imported) == 4 and {item["batch_code"] for item in imported} == {"SISA-2026-11-24-01"}
    assert all(item["is_fictitious"] is False for item in imported)


# ---------------------------------------------------------------- privacidad

def test_identity_values_never_reach_the_database_responses_csv_or_logs(client, admin_today, caplog):
    add_neighborhoods(client)
    caplog.set_level(logging.DEBUG)
    main_preview = preview(client, admin_today)
    main_batch = main_preview.json()["batch"]["id"]
    revision_preview = preview(client, admin_today, sheet=REVISION)
    revision_batch = revision_preview.json()["batch"]["id"]
    confirmed = confirm(client, admin_today, main_batch)
    errors = client.get(f"{IMPORTS}/{main_batch}/errors.csv", headers=auth(admin_today))
    revision_errors = client.get(f"{IMPORTS}/{revision_batch}/errors.csv", headers=auth(admin_today))
    status = client.get(f"{IMPORTS}/{main_batch}", headers=auth(admin_today))
    listing = client.get(IMPORTS, headers=auth(admin_today))
    captured = "\n".join([
        main_preview.text, revision_preview.text, confirmed.text, errors.text, revision_errors.text, status.text,
        listing.text, caplog.text, database_text(client),
    ])
    for token in (*IDENTITY_TOKENS, UNREAD_TOKEN):
        assert token not in captured, token


def test_errors_csv_is_no_store_neutralizes_formulas_and_uses_fis(client, admin_today):
    batch_id = preview_batch(client, admin_today)
    response = client.get(f"{IMPORTS}/{batch_id}/errors.csv", headers=auth(admin_today))
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    assert "attachment" in response.headers["content-disposition"]
    rows = list(csv.reader(io.StringIO(response.text)))
    assert rows[0] == ["fila", "estado", "motivo", "latitud", "longitud", "domicilio", "fis", "toma_muestra", "origen_fecha"]
    by_row = {int(row[0]): row for row in rows[1:]}
    assert set(by_row) == set(EXPECTED_REASONS)
    assert by_row[9][1] == "error" and by_row[9][2] == "Sin coordenadas"
    assert by_row[9][5] == "'=Calle Ficticia 70"
    assert by_row[9][6:] == ["2026-11-03", "", "fis"]
    assert by_row[7][1] == "duplicada"
    assert not any(line.startswith(("=", "+", "@")) for line in response.text.splitlines())


def test_template_has_accepted_headers_and_no_identity(client, admin_today):
    response = client.get(TEMPLATE, headers=auth(admin_today))
    assert response.status_code == 200
    assert response.headers["content-type"] == XLSX_MIME
    assert response.headers["cache-control"] == "no-store"
    headers = next(load_workbook(io.BytesIO(response.content), read_only=True).active.iter_rows(values_only=True))
    assert list(headers) == list(TEMPLATE_HEADERS)
    assert list(headers) == [
        "Calle Domicilio", "Numero Domicilio", "geocod_latitud", "geocod_longitud",
        "Fecha de inicio de síntomas", "Semana Epi FIS", "CLASIFICACION CASO",
    ]
    for identity in ("Id Evento caso", "Grupo etario diagnóstico", "Apellido", "DNI"):
        assert identity not in headers


def test_list_and_status_report_progress(client, admin_today):
    batch_id = preview_batch(client, admin_today)
    pending = client.get(f"{IMPORTS}/{batch_id}", headers=auth(admin_today)).json()
    assert pending["progress"] == {"total": 17, "processed": 0} and pending["batch"]["status"] == "validado"
    assert pending["counts"] == EXPECTED_COUNTS and pending["mapping"]
    assert confirm(client, admin_today, batch_id).status_code == 200
    done = client.get(f"{IMPORTS}/{batch_id}", headers=auth(admin_today)).json()
    assert done["progress"] == {"total": 17, "processed": 17} and done["batch"]["status"] == "importado"
    listing = client.get(IMPORTS, headers=auth(admin_today)).json()["items"]
    assert [item["id"] for item in listing] == [batch_id]
    assert client.get(f"{IMPORTS}/999999", headers=auth(admin_today)).status_code == 404


def test_routes_require_admin_token(client):
    forged = {"Authorization": "Bearer forged.token.value"}
    for method, path in (("POST", PREVIEW), ("GET", TEMPLATE), ("GET", IMPORTS), ("GET", f"{IMPORTS}/1"),
                         ("PATCH", f"{IMPORTS}/1/mapping"), ("POST", f"{IMPORTS}/1/confirm"),
                         ("GET", f"{IMPORTS}/1/errors.csv")):
        assert client.request(method, path).status_code == 401, (method, path)
        assert client.request(method, path, headers=forged).status_code == 401, (method, path)


# ---------------------------------------------------------------- regresiones agregadas por la verificación de C

def test_epi_week_fis_is_compared_only_with_the_week_at_year_edges(client, admin_today):
    """SE 53 en enero y SE 1 en diciembre: se compara sólo el número de SE, nunca el año calendario."""
    headers = ["Calle Domicilio", "geocod_latitud_longitud", "Fecha de inicio de síntomas", "Semana Epi FIS"]
    rows = [
        ["Calle Ficticia 1", "-29.445, -66.865", date(2026, 1, 2), 53.0],   # SE53/2025 en enero de 2026
        ["Calle Ficticia 2", "-29.445, -66.855", date(2024, 12, 30), 1],    # SE1/2025 en diciembre de 2024
        ["Calle Ficticia 3", "-29.445, -66.845", date(2025, 12, 28), 53],   # borde documentado: SE53/2025
        ["Calle Ficticia 4", "-29.445, -66.835", date(2026, 1, 2), 1.0],    # SE del año calendario: incoherente
        ["Calle Ficticia 5", "-29.445, -66.825", date(2026, 1, 4), 1],      # primer día de la SE1/2026
    ]
    body = table_preview(client, admin_today, headers, rows).json()
    reasons = {row["source_row"]: row["reason"] for row in body["rows"]}
    assert reasons == {2: None, 3: None, 4: None, 5: "La SE FIS no coincide con la fecha", 6: None}
    batch_id = body["batch"]["id"]
    assert confirm(client, admin_today, batch_id).status_code == 200
    with session(client) as db:
        found = db.execute(
            select(ConfirmedCase.source_row, ConfirmedCase.epi_year, ConfirmedCase.epi_week)
            .where(ConfirmedCase.batch_id == batch_id)
        ).all()
    assert {row: (year, week) for row, year, week in found} == {
        2: (2025, 53), 3: (2025, 1), 4: (2025, 53), 6: (2026, 1),
    }


def test_fis_after_the_verified_calendar_is_a_row_error(client, monkeypatch):
    monkeypatch.setattr(situation, "argentina_today", lambda: date(2027, 1, 10))
    admin = add_user(client)
    headers = ["Calle Domicilio", "geocod_latitud_longitud", "Fecha de inicio de síntomas"]
    rows = [
        ["Calle Ficticia 1", "-29.445, -66.865", date(2027, 1, 2)],  # último día verificado
        ["Calle Ficticia 2", "-29.445, -66.855", date(2027, 1, 3)],  # fuera del calendario
    ]
    body = table_preview(client, admin, headers, rows).json()
    by_row = {row["source_row"]: row for row in body["rows"]}
    assert by_row[2]["status"] == "valida"
    assert by_row[3]["status"] == "error" and "02/01/2027" in by_row[3]["reason"]


def _set_status(client, batch_id, status):
    with session(client) as db:
        db.get(CaseImportBatch, batch_id).status = status
        db.commit()


def test_confirm_and_mapping_answer_409_outside_validated(client, admin_today):
    batch_id = preview_batch(client, admin_today)
    _set_status(client, batch_id, "importando")
    busy = confirm(client, admin_today, batch_id)
    assert busy.status_code == 409 and "en curso" in busy.json()["detail"]
    assert remap(client, admin_today, batch_id, "epi_week_fis", WEEK).status_code == 409
    _set_status(client, batch_id, "fallido")
    failed = confirm(client, admin_today, batch_id)
    assert failed.status_code == 409 and "falló" in failed.json()["detail"]
    assert remap(client, admin_today, batch_id, "epi_week_fis", WEEK).status_code == 409
    with session(client) as db:
        assert db.query(ConfirmedCase).filter(ConfirmedCase.batch_id == batch_id).count() == 0


def test_failed_import_rolls_back_and_marks_the_batch_failed(client, admin_today, monkeypatch):
    from app import situation_imports

    batch_id = preview_batch(client, admin_today)

    def broken(db, batch, admin):
        db.add(ConfirmedCase(
            latitude=-29.445, longitude=-66.865, address="Calle Ficticia 1", neighborhood_id=None,
            confirmed_on=date(2026, 11, 2), symptoms_on=None, notified_on=None, epi_year=2026, epi_week=44,
            classification="confirmado", origin="excel_sisa", batch_id=batch.id, source_row=3, status="activo",
            is_fictitious=False, created_by=admin.id,
        ))
        db.flush()
        raise RuntimeError("falla simulada")

    monkeypatch.setattr(situation_imports, "_import_rows", broken)
    response = confirm(client, admin_today, batch_id)
    assert response.status_code == 500 and "no se guardó ningún caso" in response.json()["detail"]
    with session(client) as db:
        assert db.get(CaseImportBatch, batch_id).status == "fallido"
        assert db.query(ConfirmedCase).filter(ConfirmedCase.batch_id == batch_id).count() == 0
        assert db.query(ConfirmedCaseAudit).filter(ConfirmedCaseAudit.action == "import").count() == 0


def test_concurrent_confirms_import_the_batch_once(client, admin_today):
    """Doble clic: dos confirmaciones simultáneas. Sólo una reclama el lote; la otra responde 200 (ya importado) o 409."""
    from concurrent.futures import ThreadPoolExecutor

    batch_id = preview_batch(client, admin_today)
    with ThreadPoolExecutor(max_workers=2) as pool:
        statuses = sorted(pool.map(lambda _: confirm(client, admin_today, batch_id).status_code, range(2)))
    assert statuses in ([200, 200], [200, 409]), statuses
    with session(client) as db:
        assert db.query(ConfirmedCase).filter(ConfirmedCase.batch_id == batch_id).count() == 4
        assert db.query(ConfirmedCaseAudit).filter(ConfirmedCaseAudit.action == "import").count() == 1
        assert db.get(CaseImportBatch, batch_id).status == "importado"


def test_errors_csv_neutralizes_every_formula_prefix(client, admin_today):
    headers = ["Calle Domicilio", "geocod_latitud", "geocod_longitud", "Fecha de inicio de síntomas"]
    rows = [[prefix + "Calle Ficticia", None, None, date(2026, 11, 2)] for prefix in ("=", "+", "-", "@")]
    batch_id = preview_batch(client, admin_today, data=table_workbook(headers, rows))
    response = client.get(f"{IMPORTS}/{batch_id}/errors.csv", headers=auth(admin_today))
    parsed = list(csv.reader(io.StringIO(response.text)))[1:]
    assert [row[5] for row in parsed] == ["'=Calle Ficticia", "'+Calle Ficticia", "'-Calle Ficticia", "'@Calle Ficticia"]


def test_template_route_is_not_captured_by_the_batch_route(client, admin_today):
    assert client.get(TEMPLATE, headers=auth(admin_today)).status_code == 200
    assert client.get(f"{IMPORTS}/template", headers=auth(admin_today)).status_code == 422  # no es un id entero


def test_cors_preflight_for_imports_offers_only_get_post_patch_delete(client):
    response = client.options(PREVIEW, headers={
        "Origin": "http://localhost:5173", "Access-Control-Request-Method": "POST",
    })
    allowed = {method.strip() for method in response.headers.get("access-control-allow-methods", "").split(",")}
    assert allowed <= {"GET", "POST", "PATCH", "DELETE", "OPTIONS"} and "POST" in allowed
    assert "DELETE" in allowed, "el borrado de una carga necesita DELETE en el preflight"


def test_personal_data_in_street_number_is_not_persisted_in_staging(client, admin_today):
    headers = ["Calle Domicilio", "Numero Domicilio", "geocod_latitud_longitud", "Fecha de inicio de síntomas"]
    rows = [
        ["Calle Ficticia", "3804999123", "-29.445, -66.865", date(2026, 11, 2)],  # teléfono ficticio
        ["Calle Ficticia", "99999977", "-29.445, -66.855", date(2026, 11, 3)],    # DNI ficticio
    ]
    body = table_preview(client, admin_today, headers, rows).json()
    assert body["counts"]["rows_error"] == 2  # el domicilio compuesto se rechaza
    stored = database_text(client)
    assert "3804999123" not in stored and "99999977" not in stored


# Datos personales en cualquier celda de texto que se guarda en staging: calle, dirección normalizada y número.
# Cada caso: (encabezados, valores de la fila, dato personal que no debe quedar guardado).
PERSONAL_CELLS = [
    (["Calle Domicilio", "geocod_latitud_longitud", "Fecha de inicio de síntomas"],
     ["Calle 99999977", "-29.445, -66.865", date(2026, 11, 2)], "99999977"),
    (["Calle Domicilio", "geocod_latitud_longitud", "Fecha de inicio de síntomas"],
     ["Calle 3804999123", "-29.445, -66.865", date(2026, 11, 2)], "3804999123"),
    (["Calle Domicilio", "geocod_latitud_longitud", "Fecha de inicio de síntomas"],
     ["persona.ficticia@example.test", "-29.445, -66.865", date(2026, 11, 2)], "persona.ficticia@example.test"),
    (["Domicilio", "geocod_latitud_longitud", "Fecha de inicio de síntomas"],
     ["Calle 99999977", "-29.445, -66.865", date(2026, 11, 2)], "99999977"),
    (["Domicilio", "geocod_latitud_longitud", "Fecha de inicio de síntomas"],
     ["Calle 3804999123", "-29.445, -66.865", date(2026, 11, 2)], "3804999123"),
    (["Domicilio", "geocod_latitud_longitud", "Fecha de inicio de síntomas"],
     ["persona.ficticia@example.test", "-29.445, -66.865", date(2026, 11, 2)], "persona.ficticia@example.test"),
    (["Calle Domicilio", "Numero Domicilio", "geocod_latitud_longitud", "Fecha de inicio de síntomas"],
     ["Calle Ficticia", 99999977, "-29.445, -66.865", date(2026, 11, 2)], "99999977"),
    (["Calle Domicilio", "Numero Domicilio", "geocod_latitud_longitud", "Fecha de inicio de síntomas"],
     ["Calle Ficticia", "persona.ficticia@example.test", "-29.445, -66.865", date(2026, 11, 2)], "persona.ficticia@example.test"),
    (["Calle Domicilio", "Numero Domicilio", "geocod_latitud_longitud", "Fecha de inicio de síntomas"],
     ["Calle Ficticia", "123456789012345", "-29.445, -66.865", date(2026, 11, 2)], "123456789012345"),
]


@pytest.mark.parametrize("headers, values, token", PERSONAL_CELLS)
def test_personal_data_in_address_cells_is_never_persisted(client, admin_today, headers, values, token):
    body = table_preview(client, admin_today, headers, [values]).json()
    assert body["counts"]["rows_error"] == 1, body
    assert token not in body["rows"][0]["reason"]
    assert token not in database_text(client)


def test_short_street_numbers_are_kept_and_joined(client, admin_today):
    headers = ["Calle Domicilio", "Numero Domicilio", "geocod_latitud_longitud", "Fecha de inicio de síntomas"]
    rows = [
        ["Calle Ficticia", "123", "-29.445, -66.865", date(2026, 11, 2)],
        ["Calle Ficticia", "123 B", "-29.445, -66.855", date(2026, 11, 3)],
        ["Calle Ficticia", "S/N", "-29.445, -66.845", date(2026, 11, 4)],
    ]
    body = table_preview(client, admin_today, headers, rows).json()
    assert body["counts"]["rows_valid"] == 3
    assert [row["address"] for row in body["rows"]] == ["Calle Ficticia 123", "Calle Ficticia 123 B", "Calle Ficticia S/N"]


# ---------------------------------------------------------------- tope de filas, mapeo bloqueado y staging

def test_sheet_over_the_row_limit_is_rejected_before_any_batch_exists(client, admin_today):
    headers = ["Calle Domicilio", "geocod_latitud_longitud", "Fecha de inicio de síntomas"]
    rows = [["Calle Ficticia", "-29.445, -66.865", date(2026, 11, 2)]] * (MAX_DATA_ROWS + 1)
    response = table_preview(client, admin_today, headers, rows)
    assert response.status_code == 422, response.text
    assert response.json()["detail"] == "El archivo supera 20.000 filas; dividilo en partes."
    with session(client) as db:
        assert db.scalar(select(CaseImportBatch.id).limit(1)) is None
        assert db.scalar(select(CaseImportRow.id).limit(1)) is None


def test_row_limit_admits_the_last_row_and_cuts_at_the_first_extra(client, admin_today, monkeypatch):
    monkeypatch.setattr(sisa_workbook, "MAX_DATA_ROWS", 3)
    headers = ["Calle Domicilio", "geocod_latitud_longitud", "Fecha de inicio de síntomas"]
    rows = [["Calle Ficticia", "-29.445, -66.865", date(2026, 11, 2 + index)] for index in range(3)]
    assert table_preview(client, admin_today, headers, rows).status_code == 201
    assert table_preview(client, admin_today, headers, rows + [["Calle Ficticia", "-29.445, -66.855", date(2026, 11, 9)]]).status_code == 422


def test_rejected_remap_leaves_mapping_and_counts_untouched(client, admin_today):
    batch_id = preview_batch(client, admin_today)
    before = client.get(f"{IMPORTS}/{batch_id}", headers=auth(admin_today)).json()
    _set_status(client, batch_id, "importando")
    assert remap(client, admin_today, batch_id, "symptoms_on", None).status_code == 409
    _set_status(client, batch_id, "validado")
    after = client.get(f"{IMPORTS}/{batch_id}", headers=auth(admin_today)).json()
    assert after["mapping"] == before["mapping"] and after["counts"] == before["counts"]


def test_confirm_removes_valid_staging_rows_and_keeps_the_error_report(client, admin_today):
    batch_id = preview_batch(client, admin_today)
    assert confirm(client, admin_today, batch_id).status_code == 200
    with session(client) as db:
        statuses = db.scalars(select(CaseImportRow.status).where(CaseImportRow.batch_id == batch_id)).all()
    assert len(statuses) == EXPECTED_COUNTS["rows_error"] + EXPECTED_COUNTS["rows_duplicate"]
    assert set(statuses) == {"error", "duplicada"}
    report = client.get(f"{IMPORTS}/{batch_id}/errors.csv", headers=auth(admin_today))
    assert report.status_code == 200
    assert len(list(csv.reader(io.StringIO(report.text)))) - 1 == len(statuses)
    status = client.get(f"{IMPORTS}/{batch_id}", headers=auth(admin_today)).json()
    assert status["counts"] == EXPECTED_COUNTS and status["batch"]["status"] == "importado"


def test_stale_unimported_batches_are_purged_with_their_staging(client, admin_today):
    old_validated = preview_batch(client, admin_today)
    old_failed = preview_batch(client, admin_today)
    imported = preview_batch(client, admin_today)
    assert confirm(client, admin_today, imported).status_code == 200
    with session(client) as db:
        old = utcnow() - timedelta(days=8)
        for batch_id in (old_validated, old_failed, imported):
            db.get(CaseImportBatch, batch_id).created_at = old
        db.get(CaseImportBatch, old_failed).status = "fallido"
        db.commit()
    fresh = preview_batch(client, admin_today)
    assert client.get(f"{IMPORTS}/{old_validated}", headers=auth(admin_today)).status_code == 404
    assert client.get(f"{IMPORTS}/{old_failed}", headers=auth(admin_today)).status_code == 404
    assert client.get(f"{IMPORTS}/{imported}", headers=auth(admin_today)).status_code == 200  # importado: no se purga
    assert client.get(f"{IMPORTS}/{fresh}", headers=auth(admin_today)).status_code == 200
    with session(client) as db:
        assert db.query(CaseImportRow).filter(CaseImportRow.batch_id.in_((old_validated, old_failed))).count() == 0
        assert db.query(ConfirmedCase).filter(ConfirmedCase.batch_id == imported).count() == EXPECTED_COUNTS["rows_valid"]


# ---------------------------------------------------------------- regresiones de la re-verificación (vuelta 1)

def test_unvalidated_text_in_non_address_cells_never_reaches_staging(client, admin_today):
    """Coordenadas, FIS, SE y clasificación con texto arbitrario: la fila queda con error y el texto no se guarda."""
    token = "TEXTOLIBREZZ"
    headers = ["Calle Domicilio", "geocod_latitud", "geocod_longitud", "geocod_latitud_longitud",
               "Fecha de inicio de síntomas", "Semana Epi FIS", "CLASIFICACION CASO"]
    rows = [
        ["Calle Ficticia 1", f"{token} -29.4", -66.86, None, date(2026, 11, 2), 45, "CASO CONFIRMADO"],
        ["Calle Ficticia 2", None, None, f"{token}, -66.86", date(2026, 11, 2), 45, "CASO CONFIRMADO"],
        ["Calle Ficticia 3", None, None, "-29.445, -66.865", f"{token} 02/11/2026", 45, "CASO CONFIRMADO"],
        ["Calle Ficticia 4", None, None, "-29.445, -66.855", date(2026, 11, 2), f"SE {token}", f"{token} CONFIRMADO"],
    ]
    body = table_preview(client, admin_today, headers, rows).json()
    assert body["counts"]["rows_error"] == 4, body["rows"]
    batch_id = body["batch"]["id"]
    # Las filas con error se conservan para el CSV también después de confirmar (no hay válidas: 0 casos).
    assert confirm(client, admin_today, batch_id).status_code == 200
    report = client.get(f"{IMPORTS}/{batch_id}/errors.csv", headers=auth(admin_today)).text
    assert token not in database_text(client) and token not in report and token not in json.dumps(body)


def test_purge_skips_recent_batches_and_does_not_run_when_the_preview_is_rejected(client, admin_today):
    old = preview_batch(client, admin_today)
    recent = preview_batch(client, admin_today)
    with session(client) as db:
        db.get(CaseImportBatch, old).created_at = utcnow() - timedelta(days=8)
        db.get(CaseImportBatch, recent).created_at = utcnow() - timedelta(days=6)
        db.commit()
    # Un archivo rechazado (sin FIS) no crea lote ni purga nada.
    rejected = table_preview(client, admin_today, ["Calle Domicilio", "geocod_latitud", "geocod_longitud", "Sexo"],
                             [["Calle Ficticia", -29.445, -66.865, "F"]])
    assert rejected.status_code == 422
    assert client.get(f"{IMPORTS}/{old}", headers=auth(admin_today)).status_code == 200
    preview_batch(client, admin_today)
    assert client.get(f"{IMPORTS}/{old}", headers=auth(admin_today)).status_code == 404
    assert client.get(f"{IMPORTS}/{recent}", headers=auth(admin_today)).status_code == 200


def test_failed_revalidation_during_remap_leaves_the_batch_validated(client, admin_today, monkeypatch):
    from app import situation_imports

    batch_id = preview_batch(client, admin_today)
    before = client.get(f"{IMPORTS}/{batch_id}", headers=auth(admin_today)).json()

    def broken(*args, **kwargs):
        raise RuntimeError("falla simulada del recálculo")

    original = situation_imports.classify
    monkeypatch.setattr(situation_imports, "classify", broken)
    with pytest.raises(RuntimeError):
        remap(client, admin_today, batch_id, "epi_week_fis", None)
    monkeypatch.setattr(situation_imports, "classify", original)
    after = client.get(f"{IMPORTS}/{batch_id}", headers=auth(admin_today)).json()
    assert after["batch"]["status"] == "validado"
    assert after["mapping"] == before["mapping"] and after["counts"] == before["counts"]
    assert confirm(client, admin_today, batch_id).status_code == 200


def test_reconfirm_after_staging_cleanup_is_still_idempotent(client, admin_today):
    batch_id = preview_batch(client, admin_today)
    first = confirm(client, admin_today, batch_id).json()
    assert confirm(client, admin_today, batch_id).json() == first
    status = client.get(f"{IMPORTS}/{batch_id}", headers=auth(admin_today)).json()
    assert status["progress"] == {"total": 17, "processed": 17}
    with session(client) as db:
        assert db.query(ConfirmedCase).filter(ConfirmedCase.batch_id == batch_id).count() == 4


# ---------------------------------------------------------------- año epidemiológico más reciente (latest_epi_year)

LATEST_HEADERS = ["Calle Domicilio", "geocod_latitud_longitud", "Fecha de inicio de síntomas", "CLASIFICACION CASO"]


def latest_rows(fis_dates, classification="CASO CONFIRMADO") -> list[list]:
    """Filas ficticias y válidas, cada una en un punto distinto para no contarse como duplicadas."""
    return [
        [f"Calle Ficticia {index}", f"-29.{4000 + index:04d}, -66.865", day, classification]
        for index, day in enumerate(fis_dates, start=1)
    ]


def test_confirm_reports_the_latest_epi_year_of_one_year_batch(client, admin_today):
    batch_id = preview_batch(client, admin_today, data=table_workbook(LATEST_HEADERS, latest_rows([date(2024, 3, 4), date(2024, 6, 1)])))
    response = confirm(client, admin_today, batch_id)
    assert response.status_code == 200 and response.json()["latest_epi_year"] == 2024


def test_latest_epi_year_is_the_most_recent_of_several_years(client, admin_today):
    batch_id = preview_batch(client, admin_today, data=table_workbook(LATEST_HEADERS, latest_rows([date(2025, 3, 10), date(2024, 6, 1)])))
    assert confirm(client, admin_today, batch_id).json()["latest_epi_year"] == 2025


def test_latest_epi_year_sees_years_after_the_first_200_preview_rows(client, admin_today):
    fis_dates = [date(2024, 6, 1)] * 200 + [date(2025, 3, 10)]
    previewed = preview(client, admin_today, table_workbook(LATEST_HEADERS, latest_rows(fis_dates))).json()
    assert len(previewed["rows"]) == 200 and previewed["counts"]["rows_valid"] == 201  # el 2025 no está en la vista previa
    batch_id = previewed["batch"]["id"]
    response = confirm(client, admin_today, batch_id)
    assert response.status_code == 200
    assert response.json()["latest_epi_year"] == 2025


def test_fis_on_the_last_day_of_2023_counts_for_epi_year_2024(client, admin_today):
    batch_id = preview_batch(client, admin_today, data=table_workbook(LATEST_HEADERS, latest_rows([date(2023, 12, 31)])))
    assert confirm(client, admin_today, batch_id).json()["latest_epi_year"] == 2024


def test_reconfirming_an_imported_batch_returns_the_same_latest_epi_year(client, admin_today):
    batch_id = preview_batch(client, admin_today, data=table_workbook(LATEST_HEADERS, latest_rows([date(2025, 3, 10)])))
    first = confirm(client, admin_today, batch_id).json()
    second = confirm(client, admin_today, batch_id).json()
    assert first["latest_epi_year"] == second["latest_epi_year"] == 2025


def test_batch_without_active_cases_reports_null(client, admin_today):
    no_valid = preview_batch(client, admin_today, data=table_workbook(LATEST_HEADERS, latest_rows([date(2024, 6, 1)], "CASO DESCARTADO")))
    assert confirm(client, admin_today, no_valid).json()["latest_epi_year"] is None
    withdrawn = preview_batch(client, admin_today, data=table_workbook(LATEST_HEADERS, latest_rows([date(2024, 6, 1)])))
    assert confirm(client, admin_today, withdrawn).json()["latest_epi_year"] == 2024
    with session(client) as db:
        for case in db.scalars(select(ConfirmedCase).where(ConfirmedCase.batch_id == withdrawn)).all():
            case.status = "retirado"
        db.commit()
    assert confirm(client, admin_today, withdrawn).json()["latest_epi_year"] is None
