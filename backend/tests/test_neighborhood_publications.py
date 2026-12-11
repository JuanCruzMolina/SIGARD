"""Publicación del mapa por barrio (SPEC publicacion-mapa-barrios, tarea 1): publicar, leer, actualizar, despublicar,
auditoría, ruta pública, migración y base local existente.

Datos ficticios generados en cada prueba; SQLite temporal. La fecha de hoy se fija en 01/12/2026 (SE 48, bloque 12).
"""

import importlib.util
import json
import os
from datetime import date
from pathlib import Path
import subprocess
import sys

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import create_engine, event, inspect, select, text
from sqlalchemy.exc import IntegrityError

from app import neighborhood_counts as nc
from app.models import ConfirmedCase, NeighborhoodPublication, NeighborhoodPublicationAudit
from app.public_neighborhood_counts import DISABLED
from test_neighborhood_counts import (  # noqa: F401  (fixtures compartidas)
    TODAY,
    add_cases,
    fixed_today,
    make_client,
    seed_neighborhoods,
    session,
)
from test_prevention_content import add_user, auth


BACKEND = Path(__file__).resolve().parents[1]
PUBLIC = "/api/v1/public/neighborhood-counts"
PUBLICATIONS = "/api/v1/admin/situation/publications"
PREVIEW = "/api/v1/admin/situation/public-preview"
ROW_KEYS = {"epi_year", "block", "start", "end", "in_progress", "cases", "unassigned_cases", "publication"}
PUBLIC_KEYS = {"period", "updated_at", "threshold", "show_ranking", "classes", "fictitious", "items", "published_blocks"}
FORBIDDEN_KEYS = {"latitude", "longitude", "lat", "lng", "id", "case_id", "neighborhood_id", "address", "geom",
                  "geometry", "coordinates", "total", "total_cases", "unassigned_cases", "internal_counts",
                  "published_by", "actor_id", "count", "counts"}
PUBLIC_INT_KEYS = {"epi_year", "block", "threshold", "min", "max", "rank", "cases"}


def set_today(monkeypatch, value):
    monkeypatch.setattr(nc, "argentina_today", lambda: value)


@pytest.fixture
def setup(make_client):
    """Publicación encendida, un admin y cuatro barrios ficticios."""
    client = make_client(SIGARD_PUBLIC_NEIGHBORHOOD_COUNTS="on")
    admin = add_user(client)
    ids = seed_neighborhoods(client, [("alfa", "Barrio Alfa"), ("beta", "Barrio Beta"),
                                      ("gamma", "Barrio Gamma"), ("delta", "Barrio Delta")])
    return client, auth(admin), ids, admin


def publish(client, token, epi_year=2026, block=11, show_ranking=True):
    return client.post(PUBLICATIONS, headers=token, json={"epi_year": epi_year, "block": block, "show_ranking": show_ranking})


def row_for(client, token, epi_year, block):
    blocks = client.get(PUBLICATIONS, headers=token).json()["blocks"]
    return next(item for item in blocks if (item["epi_year"], item["block"]) == (epi_year, block))


def audit_actions(client):
    with session(client) as db:
        return [(row.epi_year, row.block, row.action) for row in
                db.scalars(select(NeighborhoodPublicationAudit).order_by(NeighborhoodPublicationAudit.id))]


def walk(node):
    if isinstance(node, dict):
        for key, value in node.items():
            yield key, value
            yield from walk(value)
    elif isinstance(node, list):
        for item in node:
            yield from walk(item)


def assert_public_safe(body, threshold):
    for key, value in walk(body):
        assert key not in FORBIDDEN_KEYS, key
        if isinstance(value, int) and not isinstance(value, bool):
            assert key in PUBLIC_INT_KEYS, (key, value)
            if key == "cases":
                assert value == 0 or value >= threshold, value


# ---------------------------------------------------------------- recorrido completo

def test_publish_read_edit_update_and_withdraw(setup, monkeypatch):
    client, token, ids, admin = setup
    add_cases(client, date(2026, 10, 15), 7, neighborhood_id=ids["alfa"])
    add_cases(client, date(2026, 10, 16), 2, neighborhood_id=ids["beta"])
    add_cases(client, date(2026, 10, 16), 1)  # sin barrio

    response = publish(client, token, show_ranking=False)
    assert response.status_code == 200, response.text
    row = response.json()
    assert set(row) == ROW_KEYS
    assert row["epi_year"] == 2026 and row["block"] == 11 and row["in_progress"] is False
    assert (row["cases"], row["unassigned_cases"]) == (9, 1)
    assert row["publication"]["through"] == "2026-11-07" and row["publication"]["show_ranking"] is False
    assert row["publication"]["outdated"] is False

    public = client.get(PUBLIC)
    assert public.status_code == 200 and public.headers["cache-control"] == "no-cache"
    body = public.json()
    assert set(body) == PUBLIC_KEYS
    assert body["period"] == {"type": "block", "epi_year": 2026, "block": 11, "start": "2026-10-11",
                              "end": "2026-11-07", "through": "2026-11-07", "partial": False}
    assert body["show_ranking"] is False and body["fictitious"] is True and body["threshold"] == 5
    assert body["published_blocks"] == [{"epi_year": 2026, "block": 11}]
    assert [(i["name"], i["cases"], i["rank"]) for i in body["items"]] == [
        ("Barrio Alfa", 7, 1), ("Barrio Beta", None, 2), ("Barrio Delta", 0, 3), ("Barrio Gamma", 0, 4)]
    assert_public_safe(body, 5)

    # Editar un caso: la foto pública no cambia y el admin ve cambios sin publicar.
    with session(client) as db:
        case = db.scalar(select(ConfirmedCase).where(ConfirmedCase.neighborhood_id == ids["alfa"]).limit(1))
        case_id = case.id
    edit = client.patch(f"/api/v1/admin/situation/cases/{case_id}", headers=token, json={"status": "retirado"})
    assert edit.status_code == 200, edit.text
    assert client.get(PUBLIC).json()["items"] == body["items"]
    assert row_for(client, token, 2026, 11)["publication"]["outdated"] is True

    # Actualizar: la foto cambia, se guarda el nuevo interruptor y deja de estar desactualizada.
    updated = publish(client, token, show_ranking=True).json()
    assert updated["publication"]["outdated"] is False and updated["publication"]["show_ranking"] is True
    after = client.get(PUBLIC).json()
    assert [(i["name"], i["cases"]) for i in after["items"]][:2] == [("Barrio Alfa", 6), ("Barrio Beta", None)]
    assert after["show_ranking"] is True

    # Despublicar.
    withdrawn = client.delete(f"{PUBLICATIONS}/2026/11", headers=token)
    assert withdrawn.status_code == 200 and withdrawn.json()["publication"] is None
    assert set(withdrawn.json()) == ROW_KEYS and withdrawn.json()["cases"] == 8
    assert client.get(PUBLIC).status_code == 404
    assert client.delete(f"{PUBLICATIONS}/2026/11", headers=token).status_code == 404

    assert audit_actions(client) == [(2026, 11, "publish"), (2026, 11, "update"), (2026, 11, "withdraw")]
    with session(client) as db:
        assert {row.actor_id for row in db.scalars(select(NeighborhoodPublicationAudit))} == {admin.id}
        assert db.scalar(select(NeighborhoodPublication)) is None


def test_changing_a_hidden_count_from_2_to_3_is_not_outdated(setup):
    client, token, ids, _admin = setup
    add_cases(client, date(2026, 10, 15), 2, neighborhood_id=ids["beta"])
    add_cases(client, date(2026, 10, 15), 4, neighborhood_id=ids["alfa"])
    add_cases(client, date(2026, 10, 15), 9, neighborhood_id=ids["gamma"])
    publish(client, token)
    before = client.get(PUBLIC).json()["items"]
    add_cases(client, date(2026, 10, 16), 1, neighborhood_id=ids["beta"])
    assert row_for(client, token, 2026, 11)["publication"]["outdated"] is False
    preview = client.get(PREVIEW, headers=token, params={"epi_year": 2026, "block": 11}).json()
    assert preview["items"] == before
    add_cases(client, date(2026, 10, 16), 2, neighborhood_id=ids["beta"])  # llega al umbral: ahora sí cambia
    assert row_for(client, token, 2026, 11)["publication"]["outdated"] is True


def test_threshold_change_marks_outdated_and_public_keeps_the_stored_threshold(setup):
    client, token, ids, _admin = setup
    add_cases(client, date(2026, 10, 15), 6, neighborhood_id=ids["alfa"])
    publish(client, token)
    client.app.state.public_neighborhood_counts["min_count"] = 8
    body = client.get(PUBLIC).json()
    assert body["threshold"] == 5 and body["classes"] == nc.count_classes(5)
    assert body["items"][0]["cases"] == 6 and body["items"][0]["class"] == "5-10"
    assert row_for(client, token, 2026, 11)["publication"]["outdated"] is True


# ---------------------------------------------------------------- bloques

def test_block_in_progress_is_partial_and_only_the_end_of_the_block_marks_outdated(setup, monkeypatch):
    client, token, ids, _admin = setup
    add_cases(client, date(2026, 11, 20), 5, neighborhood_id=ids["alfa"])
    row = publish(client, token, block=12).json()
    assert row["in_progress"] is True and row["publication"]["through"] == "2026-12-01"
    period = client.get(PUBLIC).json()["period"]
    assert period["through"] == "2026-12-01" and period["partial"] is True and period["end"] == "2026-12-05"
    set_today(monkeypatch, date(2026, 12, 4))
    assert row_for(client, token, 2026, 12)["publication"]["outdated"] is False
    set_today(monkeypatch, date(2026, 12, 6))
    assert row_for(client, token, 2026, 12)["publication"]["outdated"] is True
    publish(client, token, block=12)
    assert client.get(PUBLIC).json()["period"]["partial"] is False


def test_block_13_includes_week_53(setup):
    client, token, ids, _admin = setup
    add_cases(client, date(2026, 1, 2), 5, neighborhood_id=ids["delta"])   # SE 53 de 2025
    add_cases(client, date(2026, 1, 4), 9, neighborhood_id=ids["delta"])   # SE 1 de 2026: otro bloque
    row = publish(client, token, epi_year=2025, block=13).json()
    assert (row["start"], row["end"], row["cases"]) == ("2025-11-30", "2026-01-03", 5)
    body = client.get(PUBLIC, params={"epi_year": 2025, "block": 13}).json()
    assert body["items"][0] == {"code": "delta", "name": "Barrio Delta", "class": "5-10", "cases": 5, "rank": 1}


@pytest.mark.parametrize("payload, status", [
    ({"epi_year": 2026, "block": 13, "show_ranking": True}, 422),   # todavía no empezó
    ({"epi_year": 2027, "block": 1, "show_ranking": True}, 422),    # fuera del calendario
    ({"epi_year": 2026, "block": 14, "show_ranking": True}, 422),
    ({"epi_year": 2026, "block": 11}, 422),
    ({"epi_year": 2026, "block": 11, "show_ranking": True, "threshold": 1}, 422),
])
def test_invalid_publications_are_rejected(setup, payload, status):
    client, token, _ids, _admin = setup
    assert client.post(PUBLICATIONS, headers=token, json=payload).status_code == status
    assert audit_actions(client) == []


def test_publications_list_blocks_from_newest_with_cases_published_and_current(setup):
    client, token, ids, _admin = setup
    add_cases(client, date(2026, 3, 10), 3, neighborhood_id=ids["alfa"])   # bloque 3
    add_cases(client, date(2026, 6, 10), 2)                                  # bloque 6, sólo sin barrio
    add_cases(client, date(2026, 5, 10), 4, neighborhood_id=ids["alfa"], status="retirado")  # no cuenta
    publish(client, token, block=9)
    body = client.get(PUBLICATIONS, headers=token).json()
    assert body["enabled"] is True and body["threshold"] == 5
    keys = [(item["block"], item["in_progress"], item["cases"], item["unassigned_cases"]) for item in body["blocks"]]
    assert keys == [(12, True, 0, 0), (9, False, 0, 0), (6, False, 0, 2), (3, False, 3, 0)]
    assert [item["publication"] is not None for item in body["blocks"]] == [False, True, False, False]


def test_publications_after_the_verified_calendar_answer_200_without_current_block(setup, monkeypatch):
    client, token, ids, _admin = setup
    add_cases(client, date(2026, 10, 15), 6, neighborhood_id=ids["alfa"])
    publish(client, token)
    set_today(monkeypatch, date(2027, 1, 10))
    response = client.get(PUBLICATIONS, headers=token)
    assert response.status_code == 200
    blocks = response.json()["blocks"]
    assert [(item["epi_year"], item["block"]) for item in blocks] == [(2026, 11)]
    assert blocks[0]["in_progress"] is False and blocks[0]["publication"]["outdated"] is False


def test_publications_list_uses_few_queries(setup):
    client, token, ids, _admin = setup
    for month in range(1, 12):
        add_cases(client, date(2026, month, 10), 1, neighborhood_id=ids["alfa"])
    for block in (2, 5, 8, 11):
        publish(client, token, block=block)
    statements = []
    engine = client.app.state.engine
    listener = lambda *args: statements.append(args[2])  # noqa: E731
    event.listen(engine, "before_cursor_execute", listener)
    try:
        assert len(client.get(PUBLICATIONS, headers=token).json()["blocks"]) >= 11
    finally:
        event.remove(engine, "before_cursor_execute", listener)
    business = [sql for sql in statements if "usuarios" not in sql]
    assert len(business) <= 3, business


# ---------------------------------------------------------------- ruta pública

def test_public_defaults_to_the_latest_publication_and_lists_published_blocks(setup):
    client, token, ids, _admin = setup
    add_cases(client, date(2026, 10, 15), 6, neighborhood_id=ids["alfa"])
    publish(client, token, epi_year=2025, block=13)
    publish(client, token, block=3)
    publish(client, token, block=11)
    body = client.get(PUBLIC).json()
    assert (body["period"]["epi_year"], body["period"]["block"]) == (2026, 11)
    assert body["published_blocks"] == [{"epi_year": 2026, "block": 11}, {"epi_year": 2026, "block": 3},
                                        {"epi_year": 2025, "block": 13}]
    assert client.get(PUBLIC, params={"epi_year": 2026, "block": 3}).json()["period"]["block"] == 3
    assert client.get(PUBLIC, params={"epi_year": 2026, "block": 4}).status_code == 404


@pytest.mark.parametrize("query", [
    {"epi_year": 2026}, {"block": 11}, {"epi_year": 2026, "block": 0}, {"epi_year": 2026, "block": 14},
    {"period": "week", "epi_year": 2026, "epi_week": 44}, {"bogus": "1"},
])
def test_public_invalid_parameters_answer_422(setup, query):
    client, token, _ids, _admin = setup
    publish(client, token)
    assert client.get(PUBLIC, params=query).status_code == 422


def test_public_without_publications_is_404(setup):
    client, _token, _ids, _admin = setup
    assert client.get(PUBLIC).status_code == 404


def test_public_reads_only_the_stored_snapshot(setup, monkeypatch):
    client, token, ids, _admin = setup
    add_cases(client, date(2026, 10, 15), 6, neighborhood_id=ids["alfa"])
    publish(client, token)

    def forbidden(*_args, **_kwargs):
        raise AssertionError("la ruta pública no debe calcular casos")

    monkeypatch.setattr(nc, "block_cases", forbidden)
    statements = []
    engine = client.app.state.engine
    listener = lambda *args: statements.append(args[2])  # noqa: E731
    event.listen(engine, "before_cursor_execute", listener)
    try:
        response = client.get(PUBLIC)
    finally:
        event.remove(engine, "before_cursor_execute", listener)
    assert response.status_code == 200
    assert statements and not any("confirmed_cases" in sql for sql in statements)
    assert "published_by" not in response.text and "usuarios" not in " ".join(statements)


@pytest.mark.parametrize("threshold", [3, 5, 8])
def test_public_response_and_snapshot_never_hold_counts_below_the_threshold(setup, threshold):
    client, token, ids, _admin = setup
    client.app.state.public_neighborhood_counts["min_count"] = threshold
    for code, count in zip(("alfa", "beta", "gamma", "delta"), (1, 2, threshold - 1, threshold + 4)):
        add_cases(client, date(2026, 10, 15), count, neighborhood_id=ids[code])
    add_cases(client, date(2026, 10, 15), 3)
    publish(client, token)
    response = client.get(PUBLIC)
    body = response.json()
    assert_public_safe(body, threshold)
    assert "latitude" not in response.text and "Calle Ficticia" not in response.text
    hidden = [item["name"] for item in body["items"] if item["cases"] is None]
    assert hidden == sorted(hidden)
    with session(client) as db:
        stored = db.scalar(select(NeighborhoodPublication)).items_json
    assert stored == body["items"]
    assert_public_safe(stored, threshold)


# ---------------------------------------------------------------- interruptor y autorización

def test_publication_disabled_conflicts_on_publish_but_allows_withdraw(make_client):
    client = make_client(SIGARD_PUBLIC_NEIGHBORHOOD_COUNTS="on")
    admin = add_user(client)
    token = auth(admin)
    ids = seed_neighborhoods(client, [("alfa", "Barrio Alfa")])
    add_cases(client, date(2026, 10, 15), 6, neighborhood_id=ids["alfa"])
    assert publish(client, token).status_code == 200
    client.app.state.public_neighborhood_counts["enabled"] = False
    response = publish(client, token)
    assert response.status_code == 409
    assert client.get(PUBLIC).status_code == 404
    listing = client.get(PUBLICATIONS, headers=token).json()
    assert listing["enabled"] is False
    assert client.get(PREVIEW, headers=token).status_code == 200
    assert client.delete(f"{PUBLICATIONS}/2026/11", headers=token).status_code == 200
    assert audit_actions(client) == [(2026, 11, "publish"), (2026, 11, "withdraw")]


def test_publish_without_neighborhoods_is_409(make_client):
    client = make_client(SIGARD_PUBLIC_NEIGHBORHOOD_COUNTS="on")
    token = auth(add_user(client))
    assert publish(client, token).status_code == 409


def test_admin_routes_answer_401_without_token_and_403_without_admin_role(setup):
    client, _token, _ids, _admin = setup
    user = add_user(client, email="user@example.test", role="user")
    calls = [("GET", PUBLICATIONS, None), ("POST", PUBLICATIONS, {"epi_year": 2026, "block": 11, "show_ranking": True}),
             ("DELETE", f"{PUBLICATIONS}/2026/11", None), ("GET", PREVIEW, None)]
    for method, path, payload in calls:
        assert client.request(method, path, json=payload).status_code == 401, (method, path)
        assert client.request(method, path, json=payload, headers=auth(user)).status_code == 403, (method, path)
    assert audit_actions(client) == []


# ---------------------------------------------------------------- migración y base local existente

def load_migration():
    path = BACKEND / "migrations/versions/20261211_01_neighborhood_publications.py"
    spec = importlib.util.spec_from_file_location("neighborhood_publications_migration", path)
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    return migration


def test_migration_up_down_on_isolated_sqlite(tmp_path):
    migration = load_migration()
    assert (migration.revision, migration.down_revision) == ("20261211_01", "20261209_02")
    engine = create_engine(f"sqlite:///{tmp_path / 'migration.db'}")
    publication = ("INSERT INTO neighborhood_publications (epi_year, block, through, threshold, show_ranking, fictitious,"
                   " items_json, published_by, published_at) VALUES (2026, {block}, '2026-11-07', 5, 1, 1, '[]', 1,"
                   " '2026-12-01 12:00:00')")
    audit = ("INSERT INTO neighborhood_publication_audit (epi_year, block, actor_id, action, created_at)"
             " VALUES (2026, 11, 1, '{action}', '2026-12-01 12:00:00')")
    with engine.begin() as connection:
        connection.execute(text("CREATE TABLE usuarios (id INTEGER PRIMARY KEY, email VARCHAR(120))"))
        connection.execute(text("INSERT INTO usuarios (email) VALUES ('admin@example.test')"))
        with Operations.context(MigrationContext.configure(connection)):
            migration.upgrade()
        connection.execute(text(publication.format(block=11)))
        connection.execute(text(audit.format(action="publish")))
        for statement in (publication.format(block=11), publication.format(block=14), audit.format(action="otra")):
            with pytest.raises(IntegrityError):
                with connection.begin_nested():
                    connection.execute(text(statement))
    inspector = inspect(engine)
    assert {"neighborhood_publications", "neighborhood_publication_audit"} <= set(inspector.get_table_names())
    assert "ix_neighborhood_publication_audit_created_at" in {
        index["name"] for index in inspector.get_indexes("neighborhood_publication_audit")}
    with engine.begin() as connection:
        with Operations.context(MigrationContext.configure(connection)):
            migration.downgrade()
    assert inspect(engine).get_table_names() == ["usuarios"]
    engine.dispose()


EXISTING_DB = """
import json
from pathlib import Path
import sqlite3
import sys

sys.path.insert(0, {backend!r})
from sqlalchemy import create_engine
from app import database, models

db_path = Path({db_path!r})
NEW = {{"neighborhood_publications", "neighborhood_publication_audit"}}
engine = create_engine(f"sqlite:///{{db_path.as_posix()}}")
database.Base.metadata.create_all(engine, tables=[t for t in database.Base.metadata.sorted_tables if t.name not in NEW])
with database.build_session_factory(engine)() as db:
    db.add(models.User(email="admin@example.test", password_hash="hash-ficticio-no-utilizable", rol="admin"))
    db.commit()
engine.dispose()


def snapshot():
    connection = sqlite3.connect(db_path)
    try:
        schema = dict(connection.execute("SELECT name, sql FROM sqlite_master").fetchall())
        users = connection.execute("SELECT email, rol FROM usuarios").fetchall()
        return schema, users
    finally:
        connection.close()


before_schema, before_users = snapshot()
from app import alerts_local
app = alerts_local.build_app(db_path.resolve())
app.state.engine.dispose()
after_schema, after_users = snapshot()
print(json.dumps({{
    "added": sorted(set(after_schema) - set(before_schema)),
    "unchanged": all(after_schema[name] == sql for name, sql in before_schema.items()),
    "users_kept": before_users == after_users and len(after_users) == 1,
    "enabled": app.state.public_neighborhood_counts["enabled"],
}}))
"""


def test_existing_local_sqlite_gets_both_tables_on_start_without_touching_the_others(tmp_path):
    db_path = (tmp_path / "existing-local.sqlite3").resolve()
    script = EXISTING_DB.format(backend=str(BACKEND), db_path=str(db_path))
    env = {**os.environ, "SIGARD_PUBLIC_NEIGHBORHOOD_COUNTS": "off"}
    result = subprocess.run(
        [sys.executable, "-I", "-B", "-c", script], capture_output=True, text=True, cwd=str(BACKEND.parent), env=env,
        creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
    )
    assert result.returncode == 0, result.stderr[-2000:]
    data = json.loads(result.stdout.strip().splitlines()[-1])
    assert {"neighborhood_publication_audit", "neighborhood_publications"} <= set(data["added"])
    assert all("neighborhood_publication" in name for name in data["added"]), data["added"]
    assert data["unchanged"] is True and data["users_kept"] is True
    assert data["enabled"] is True
