"""Situación actual: borrar una carga de Excel (casos a `retirado` con auditoría; duplicadas sólo contra activos).
Datos ficticios; SQLite temporal."""

import importlib.util
import io
from datetime import date
from pathlib import Path

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import create_engine, inspect, select, text
from sqlalchemy.exc import IntegrityError

from app.epi_calendar import epi_week
from app.models import CaseImportBatch, ConfirmedCase, ConfirmedCaseAudit
from sisa_fixture import EXPECTED_COUNTS, table_workbook
from test_prevention_content import add_user, auth
from test_situation_cases import add_case, audits_for
from test_situation_create import TODAY, add_neighborhoods
from test_situation_imports import (  # noqa: F401  (admin_today es una fixture)
    CASES, FILE_NAME, FIS_DATES, IMPORTS, LATEST_HEADERS, SUMMARY, admin_today, confirm, latest_rows, preview, preview_batch, session,
)
from test_situation_weeks import WEEKS, YEARS


NO_STORE = "no-store"
ONLY_IMPORTED = "Sólo se borra una carga importada"


def withdrawal(batch_id):
    return f"{IMPORTS}/{batch_id}/withdrawal"


def imported(client, admin) -> int:
    add_neighborhoods(client)
    batch_id = preview_batch(client, admin)
    assert confirm(client, admin, batch_id).status_code == 200
    return batch_id


def remove(client, admin, batch_id):
    return client.delete(f"{IMPORTS}/{batch_id}", headers=auth(admin))


def case_rows(client, **where):
    with session(client) as db:
        query = select(ConfirmedCase).order_by(ConfirmedCase.id)
        for field, value in where.items():
            query = query.where(getattr(ConfirmedCase, field) == value)
        return [(case.id, case.status, case.updated_at) for case in db.scalars(query).all()]


def audit_count(client, action) -> int:
    with session(client) as db:
        return len(db.scalars(select(ConfirmedCaseAudit).where(ConfirmedCaseAudit.action == action)).all())


# ---------------------------------------------------------------- autorización y cabeceras

def test_both_routes_reject_missing_forged_and_non_admin_tokens_and_are_no_store(client, admin_today):
    batch_id = imported(client, admin_today)
    viewer = add_user(client, email="visor@example.test", role="user")
    forged = {"Authorization": "Bearer forged.token.value"}
    for method, path in (("GET", withdrawal(batch_id)), ("DELETE", f"{IMPORTS}/{batch_id}")):
        assert client.request(method, path).status_code == 401, (method, path)
        assert client.request(method, path, headers=forged).status_code == 401, (method, path)
        assert client.request(method, path, headers=auth(viewer)).status_code == 403, (method, path)
    summary = client.get(withdrawal(batch_id), headers=auth(admin_today))
    assert summary.status_code == 200 and summary.headers["Cache-Control"] == NO_STORE
    deleted = remove(client, admin_today, batch_id)
    assert deleted.status_code == 200 and deleted.headers["Cache-Control"] == NO_STORE
    # Los intentos sin permiso no cambiaron nada: el lote se borró una sola vez, con el admin.
    assert audit_count(client, "withdraw") == EXPECTED_COUNTS["rows_valid"]


# ---------------------------------------------------------------- resumen previo

def test_summary_counts_active_edited_and_first_and_last_epi_week(client, admin_today):
    batch_id = imported(client, admin_today)
    cases = case_rows(client, batch_id=batch_id)
    weeks = sorted(epi_week(day) for day in FIS_DATES)
    body = client.get(withdrawal(batch_id), headers=auth(admin_today)).json()
    assert body["batch_id"] == batch_id and body["file_name"] == FILE_NAME and body["created_at"]
    assert body["active_cases"] == len(cases) == EXPECTED_COUNTS["rows_valid"] and body["edited_cases"] == 0
    assert body["first_epi"] == {"epi_year": weeks[0][0], "epi_week": weeks[0][1]}
    assert body["last_epi"] == {"epi_year": weeks[-1][0], "epi_week": weeks[-1][1]}

    # Dos ediciones del mismo caso cuentan una vez; un caso retirado antes ya no cuenta como activo ni editado.
    edited, withdrawn = cases[0][0], cases[1][0]
    for address in ("Calle Ficticia 90", "Calle Ficticia 91"):
        assert client.patch(f"{CASES}/{edited}", headers=auth(admin_today), json={"address": address}).status_code == 200
    assert client.patch(f"{CASES}/{withdrawn}", headers=auth(admin_today), json={"address": "Calle Ficticia 92"}).status_code == 200
    assert client.patch(f"{CASES}/{withdrawn}", headers=auth(admin_today), json={"status": "retirado"}).status_code == 200
    body = client.get(withdrawal(batch_id), headers=auth(admin_today)).json()
    assert body["active_cases"] == len(cases) - 1 and body["edited_cases"] == 1


def test_summary_without_active_cases_has_null_weeks(client, admin_today):
    batch_id = imported(client, admin_today)
    for case_id, _status, _updated in case_rows(client, batch_id=batch_id):
        assert client.patch(f"{CASES}/{case_id}", headers=auth(admin_today), json={"status": "retirado"}).status_code == 200
    body = client.get(withdrawal(batch_id), headers=auth(admin_today)).json()
    assert body["active_cases"] == 0 and body["edited_cases"] == 0
    assert body["first_epi"] is None and body["last_epi"] is None


# ---------------------------------------------------------------- borrado

def test_delete_withdraws_every_active_case_audits_each_and_marks_the_batch(client, admin_today):
    batch_id = imported(client, admin_today)
    with session(client) as db:
        code = db.get(CaseImportBatch, batch_id).code
    ids = [case_id for case_id, _s, _u in case_rows(client, batch_id=batch_id)]
    response = remove(client, admin_today, batch_id)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["id"] == batch_id and body["status"] == "borrado" and body["deleted_cases"] == len(ids)
    assert body["deleted_at"] and body["file_name"] == FILE_NAME

    assert [status for _id, status, _u in case_rows(client, batch_id=batch_id)] == ["retirado"] * len(ids)
    for case_id in ids:
        assert audits_for(client, case_id) == [
            ("withdraw", admin_today.id, {"status": {"from": "activo", "to": "retirado"}, "batch": code})
        ]
    with session(client) as db:
        batch = db.get(CaseImportBatch, batch_id)
        assert batch.deleted_by == admin_today.id and batch.deleted_cases == len(ids) and batch.deleted_at is not None
    assert [item["status"] for item in client.get(IMPORTS, headers=auth(admin_today)).json()["items"]] == ["borrado"]


def test_other_batches_and_manual_cases_do_not_change_and_earlier_withdrawals_are_not_counted(client, admin_today):
    other = add_case(client, confirmed_on=date(2026, 11, 10), origin="manual")
    batch_id = imported(client, admin_today)
    ids = [case_id for case_id, _s, _u in case_rows(client, batch_id=batch_id)]
    earlier = ids[0]
    assert client.patch(f"{CASES}/{earlier}", headers=auth(admin_today), json={"status": "retirado"}).status_code == 200
    before = case_rows(client, batch_id=None)
    earlier_before = [row for row in case_rows(client) if row[0] == earlier]
    other_batch = imported_second(client, admin_today)

    body = remove(client, admin_today, batch_id).json()
    assert body["deleted_cases"] == len(ids) - 1
    assert case_rows(client, batch_id=None) == before
    assert [row for row in case_rows(client) if row[0] == earlier] == earlier_before
    assert audits_for(client, earlier) == [
        ("withdraw", admin_today.id, {"status": {"from": "activo", "to": "retirado"}})
    ]
    assert audit_count(client, "withdraw") == len(ids)
    assert other in {case_id for case_id, status, _u in case_rows(client, origin="manual") if status == "activo"}
    assert {status for _id, status, _u in case_rows(client, batch_id=other_batch)} == {"activo"}


def imported_second(client, admin) -> int:
    """Otro lote importado, de otro archivo (puntos propios), para comprobar que el borrado no lo toca."""
    data = table_workbook(LATEST_HEADERS, latest_rows([date(2026, 11, 3), date(2026, 11, 4)]))
    batch_id = preview_batch(client, admin, data=data, name="otra-planilla-ficticia.xlsx")
    assert confirm(client, admin, batch_id).status_code == 200
    return batch_id


@pytest.mark.parametrize("kind", ["borrado", "validado", "fallido"])
def test_deleting_a_batch_that_is_not_imported_is_409_and_unknown_is_404(client, admin_today, kind):
    if kind == "borrado":
        batch_id = imported(client, admin_today)
        assert remove(client, admin_today, batch_id).status_code == 200
    else:
        add_neighborhoods(client)
        batch_id = preview_batch(client, admin_today)
        if kind == "fallido":
            with session(client) as db:
                db.get(CaseImportBatch, batch_id).status = "fallido"
                db.commit()
    for response in (remove(client, admin_today, batch_id), client.get(withdrawal(batch_id), headers=auth(admin_today))):
        assert response.status_code == 409 and response.json()["detail"] == ONLY_IMPORTED, kind
    assert remove(client, admin_today, 9999).status_code == 404
    assert client.get(withdrawal(9999), headers=auth(admin_today)).status_code == 404


def test_delete_is_one_transaction_if_the_audit_fails_nothing_changes(client, admin_today, monkeypatch):
    batch_id = imported(client, admin_today)
    before = case_rows(client)

    def explode(self, *args, **kwargs):
        raise RuntimeError("fallo simulado")

    from app import situation_imports
    monkeypatch.setattr(situation_imports.ConfirmedCaseAudit, "__init__", explode)
    assert remove(client, admin_today, batch_id).status_code == 500
    monkeypatch.undo()
    assert case_rows(client) == before
    with session(client) as db:
        batch = db.get(CaseImportBatch, batch_id)
        assert batch.status == "importado" and batch.deleted_at is None and batch.deleted_cases is None
    assert audit_count(client, "withdraw") == 0


# ---------------------------------------------------------------- volver a subir y vistas

def test_uploading_the_same_file_again_after_deleting_it_imports_rows_as_valid(client, admin_today):
    batch_id = imported(client, admin_today)
    # Mientras el lote sigue activo, sus filas válidas son duplicadas de sus propios casos.
    assert preview(client, admin_today).json()["counts"]["rows_valid"] == 0
    assert remove(client, admin_today, batch_id).status_code == 200
    second = preview(client, admin_today)
    assert second.status_code == 201, second.text
    counts = second.json()["counts"]
    assert counts["rows_valid"] == EXPECTED_COUNTS["rows_valid"]
    # Siguen duplicadas las repetidas dentro del archivo y la que coincide con el caso manual aún activo.
    assert counts["rows_duplicate"] == EXPECTED_COUNTS["rows_duplicate"]
    new_id = second.json()["batch"]["id"]
    assert confirm(client, admin_today, new_id).json()["batch"]["status"] == "importado"
    assert len(case_rows(client, batch_id=new_id, status="activo")) == EXPECTED_COUNTS["rows_valid"]


def test_withdrawn_cases_of_a_deleted_batch_are_hidden_from_cases_summary_weeks_and_years(client, admin_today):
    batch_id = imported(client, admin_today)
    ids = {case_id for case_id, _s, _u in case_rows(client, batch_id=batch_id)}
    headers = auth(admin_today)
    query = {"confirmed_to": TODAY.isoformat(), "include_outside_window": "true"}
    listed = {item["id"] for item in client.get(CASES, headers=headers, params=query).json()["items"]}
    assert ids <= listed
    # Referencia 12/11: la ventana de 10 días incluye los casos importados y el manual del 08/11.
    summary_query = {"confirmed_to": "2026-11-12"}
    active_before = client.get(SUMMARY, headers=headers, params=summary_query).json()["active_in_window"]
    assert active_before > 1
    weeks_before = sum(week["cases"] for week in client.get(WEEKS, headers=headers).json()["items"])
    years_before = client.get(YEARS.format(year=2026), headers=headers).json()["total"]

    assert remove(client, admin_today, batch_id).status_code == 200
    assert not ids & {item["id"] for item in client.get(CASES, headers=headers, params=query).json()["items"]}
    assert client.get(SUMMARY, headers=headers, params=summary_query).json()["active_in_window"] == 1  # sólo el manual
    assert sum(week["cases"] for week in client.get(WEEKS, headers=headers).json()["items"]) == weeks_before - len(ids)
    year = client.get(YEARS.format(year=2026), headers=headers).json()
    assert year["total"] == years_before - len(ids) and not ids & {item["id"] for item in year["items"]}


# ---------------------------------------------------------------- migración

OLD_BATCHES = """
CREATE TABLE case_import_batches (
    id INTEGER PRIMARY KEY, code VARCHAR(40) NOT NULL, status VARCHAR(12) NOT NULL,
    created_by INTEGER NOT NULL REFERENCES usuarios (id),
    CONSTRAINT case_import_batches_status_check CHECK (status IN ('validado', 'importando', 'importado', 'fallido'))
)"""


def test_migration_up_down_on_isolated_sqlite_and_postgresql_sql(tmp_path):
    path = Path(__file__).parents[1] / "migrations/versions/20261209_01_case_import_deletion.py"
    spec = importlib.util.spec_from_file_location("case_import_deletion_migration", path)
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    assert migration.down_revision == "20261201_03"
    engine = create_engine(f"sqlite:///{tmp_path / 'migration.db'}")
    insert = "INSERT INTO case_import_batches (code, status, created_by) VALUES ('{}', '{}', 1)"
    with engine.begin() as connection:
        connection.execute(text("CREATE TABLE usuarios (id INTEGER PRIMARY KEY, email VARCHAR(150) NOT NULL)"))
        connection.execute(text(OLD_BATCHES))
        with Operations.context(MigrationContext.configure(connection)):
            migration.upgrade()
            columns = {column["name"] for column in inspect(connection).get_columns("case_import_batches")}
            assert {"deleted_at", "deleted_by", "deleted_cases"} <= columns
            assert {"deleted_at", "deleted_by", "deleted_cases"} <= {column.name for column in CaseImportBatch.__table__.columns}
            connection.execute(text(insert.format("A", "borrado")))
            with pytest.raises(IntegrityError):
                connection.execute(text(insert.format("B", "inexistente")))
            migration.downgrade()
            assert not {"deleted_at", "deleted_by", "deleted_cases"} & {c["name"] for c in inspect(connection).get_columns("case_import_batches")}
            assert connection.execute(text("SELECT status FROM case_import_batches")).scalar_one() == "importado"
            with pytest.raises(IntegrityError):
                connection.execute(text(insert.format("C", "borrado")))
    engine.dispose()
    output = io.StringIO()
    with Operations.context(MigrationContext.configure(dialect_name="postgresql", opts={"as_sql": True, "output_buffer": output})):
        migration.upgrade()
        migration.downgrade()
    sql = output.getvalue()
    assert "deleted_cases INTEGER" in sql and "'borrado'" in sql and "DROP COLUMN deleted_at" in sql
