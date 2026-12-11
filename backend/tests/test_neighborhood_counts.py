"""Mapa por barrio: interruptor, bloques, clases, ítems públicos y vista previa del admin (SPEC publicacion-mapa-barrios).

Datos ficticios generados en cada prueba; SQLite temporal. La fecha de hoy se fija en 01/12/2026 (SE 48, bloque 12).
"""

from contextlib import ExitStack
from datetime import date

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy import select

from app import neighborhood_counts as nc
from app.config import Settings, get_settings
from app.epi_calendar import epi_week, epi_week_bounds
from app.geo_utils import geojson_value
from app.main import create_app
from app.models import ConfirmedCase, Neighborhood, User
from app.public_neighborhood_counts import DISABLED
from test_prevention_content import add_user, auth


PUBLIC = "/api/v1/public/neighborhood-counts"
ADMIN = "/api/v1/admin/situation/public-preview"
TODAY = date(2026, 12, 1)
ENV_KEYS = ("SIGARD_PUBLIC_NEIGHBORHOOD_COUNTS", "SIGARD_PUBLIC_MIN_COUNT")
GEOMETRY = {"type": "MultiPolygon", "coordinates": [[[[-66.86, -29.42], [-66.85, -29.42], [-66.85, -29.41],
                                                      [-66.86, -29.41], [-66.86, -29.42]]]]}


@pytest.fixture(autouse=True)
def fixed_today(monkeypatch):
    monkeypatch.setattr(nc, "argentina_today", lambda: TODAY)
    monkeypatch.delenv("SIGARD_PUBLIC_NEIGHBORHOOD_COUNTS", raising=False)
    monkeypatch.delenv("SIGARD_PUBLIC_MIN_COUNT", raising=False)
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


@pytest.fixture
def make_client(monkeypatch, tmp_path):
    """Cliente con su propia base SQLite y el entorno indicado. Cada llamada crea una app nueva."""
    stack = ExitStack()
    built = []

    def build(**env):
        for key in ENV_KEYS:
            monkeypatch.delenv(key, raising=False)
        for key, value in env.items():
            monkeypatch.setenv(key, value)
        get_settings.cache_clear()
        app = create_app(database_url=f"sqlite:///{tmp_path / f'counts-{len(built)}.db'}", auto_create_schema=True)
        test_client = stack.enter_context(TestClient(app))
        built.append(test_client)
        return test_client

    yield build
    stack.close()
    get_settings.cache_clear()


def session(client):
    return client.app.state.SessionLocal()


def seed_neighborhoods(client, codes_and_names) -> dict[str, int]:
    with session(client) as db:
        ids = {}
        for code, name in codes_and_names:
            row = Neighborhood(code=code, name=name, source="Fuente ficticia de prueba", source_version="test-1",
                               geom=geojson_value(db, GEOMETRY), area_m2=1.0, review_status="ok")
            db.add(row)
            db.flush()
            ids[code] = row.id
        db.commit()
    return ids


def add_cases(client, confirmed_on, count, neighborhood_id=None, status="activo", fictitious=True):
    """Agrega `count` casos ficticios. Sin barrio cuando neighborhood_id es None."""
    year, number = epi_week(confirmed_on)
    with session(client) as db:
        admin_id = db.scalar(select(User.id).where(User.rol == "admin").limit(1))
        for _ in range(count):
            db.add(ConfirmedCase(
                latitude=-29.42, longitude=-66.85, address="Calle Ficticia 1", neighborhood_id=neighborhood_id,
                confirmed_on=confirmed_on, epi_year=year, epi_week=number, classification="confirmado",
                origin="manual", status=status, is_fictitious=fictitious, created_by=admin_id,
            ))
        db.commit()


def admin_client(make_client, **env):
    client = make_client(**env)
    admin = add_user(client)
    return client, auth(admin)


# ---------------------------------------------------------------- interruptor

@pytest.mark.parametrize("value", [None, "", "off", "real", "1", "true", "fixture", "ON", "on "])
def test_only_the_literal_on_enables_publication(make_client, value):
    env = {} if value is None else {"SIGARD_PUBLIC_NEIGHBORHOOD_COUNTS": value}
    client = make_client(**env)
    seed_neighborhoods(client, [("alfa", "Barrio Alfa ficticio")])
    assert client.app.state.public_neighborhood_counts["enabled"] is False
    response = client.get(PUBLIC)
    assert response.status_code == 404 and response.json() == {"detail": DISABLED}


def test_disabled_publication_answers_404_before_validating_parameters(make_client):
    client = make_client()
    response = client.get(PUBLIC, params={"period": "mensual", "bogus": "1"})
    assert response.status_code == 404 and response.json() == {"detail": DISABLED}


def test_disabled_publication_answers_404_without_opening_a_database_session(make_client):
    """El 404 de la publicación apagada llega antes de cualquier acceso a la base (get_db no se resuelve)."""
    from app.database import get_db

    client = make_client(SIGARD_PUBLIC_NEIGHBORHOOD_COUNTS="fixture")

    def no_database():
        raise AssertionError("con la publicación apagada no debe abrirse la base")
        yield  # pragma: no cover

    client.app.dependency_overrides[get_db] = no_database
    response = client.get(PUBLIC, params={"epi_year": 2026, "block": 11})
    assert response.status_code == 404 and response.json() == {"detail": DISABLED}


def test_environment_on_enables_and_threshold_is_read_from_settings(make_client):
    client = make_client(SIGARD_PUBLIC_NEIGHBORHOOD_COUNTS="on", SIGARD_PUBLIC_MIN_COUNT="8")
    assert client.app.state.public_neighborhood_counts == {"enabled": True, "min_count": 8}


@pytest.mark.parametrize("value", ["1", "2", "51", "abc"])
def test_min_count_outside_3_to_50_is_rejected_by_settings(monkeypatch, value):
    # Con U=2, «Menos de 2» equivale a exactamente 1 caso: el mínimo publicable es 3.
    monkeypatch.setenv("SIGARD_PUBLIC_MIN_COUNT", value)
    with pytest.raises(ValidationError):
        Settings(secret_key="x" * 40)


def test_fixture_mode_is_retired():
    for name in ("FLAG_FIXTURE", "FIXTURE_NOTICE", "FIXTURE_COUNTS", "PENDING", "fixture_counts", "week_period",
                 "resolve_period", "last_closed_block", "admin_preview_payload"):
        assert not hasattr(nc, name), name


# ---------------------------------------------------------------- bloques y calendario

def test_blocks_cover_each_epi_year_once_and_week_53_joins_block_13():
    for year in (2020, 2024, 2025):
        covered = []
        for block in range(1, 14):
            covered += nc.block_period(year, block).weeks
        expected = list(range(1, 54)) if year in (2020, 2025) else list(range(1, 53))
        assert covered == expected, year
    last_2025 = nc.block_period(2025, 13)
    assert 53 in last_2025.weeks and last_2025.start == date(2025, 11, 30) and last_2025.end == date(2026, 1, 3)
    last_2024 = nc.block_period(2024, 13)
    assert 53 not in last_2024.weeks and last_2024.end == date(2024, 12, 28)


def test_year_border_has_no_gap_and_no_overlap():
    assert nc.block_period(2025, 13).end == date(2026, 1, 3)
    assert nc.block_period(2026, 1).start == date(2026, 1, 4)
    assert nc.block_period(2026, 1).end == epi_week_bounds(2026, 4)[1] == date(2026, 1, 31)


@pytest.mark.parametrize("day, expected", [
    (date(2026, 12, 1), (2026, 12)),   # SE 48
    (date(2026, 1, 4), (2026, 1)),     # primera SE de 2026
    (date(2025, 12, 28), (2025, 13)),  # SE 53 de 2025: bloque 13
    (date(2026, 1, 3), (2025, 13)),    # último día de la SE 53
    (date(2027, 1, 2), (2026, 13)),    # último día del calendario validado
])
def test_block_of_a_date_and_week_53(day, expected):
    assert nc.block_of(day) == expected
    assert (nc.current_block(day).epi_year, nc.current_block(day).block) == expected


def test_current_block_outside_the_verified_calendar_is_none():
    assert nc.current_block(date(2027, 1, 3)) is None
    assert nc.current_block(date(2027, 1, 10)) is None


def test_started_block_accepts_history_and_the_block_in_progress_but_not_the_future():
    assert nc.started_block(2026, 11, TODAY).end == date(2026, 11, 7)
    in_progress = nc.started_block(2026, 12, TODAY)
    assert nc.through_of(in_progress, TODAY) == TODAY < in_progress.end
    with pytest.raises(nc.PeriodError, match="todavía no empezó"):
        nc.started_block(2026, 13, TODAY)
    with pytest.raises(ValueError):
        nc.started_block(2027, 1, TODAY)
    with pytest.raises(nc.PeriodError):
        nc.started_block(2026, 14, TODAY)


# ---------------------------------------------------------------- clases y umbral

EXPECTED_CLASSES = {
    5: {0: "sin_casos", 1: "menos_del_umbral", 4: "menos_del_umbral", 5: "5-10", 10: "5-10",
        11: "11-20", 20: "11-20", 21: "21+"},
    8: {0: "sin_casos", 1: "menos_del_umbral", 7: "menos_del_umbral", 8: "8-10", 10: "8-10",
        11: "11-20", 20: "11-20", 21: "21+"},
    12: {0: "sin_casos", 1: "menos_del_umbral", 10: "menos_del_umbral", 11: "menos_del_umbral",
         12: "12-20", 20: "12-20", 21: "21+"},
    25: {0: "sin_casos", 1: "menos_del_umbral", 10: "menos_del_umbral", 20: "menos_del_umbral",
         21: "menos_del_umbral", 24: "menos_del_umbral", 25: "25+"},
}


@pytest.mark.parametrize("threshold", sorted(EXPECTED_CLASSES))
def test_classes_for_each_threshold(threshold):
    classes = nc.count_classes(threshold)
    assert [c["code"] for c in classes][:2] == ["sin_casos", "menos_del_umbral"]
    assert classes[1]["label"] == f"Menos de {threshold}"
    for count, code in EXPECTED_CLASSES[threshold].items():
        assert nc.class_of(count, classes) == code, (threshold, count)


def test_classes_partition_every_count_without_gaps():
    for threshold in range(2, 51):
        classes = nc.count_classes(threshold)
        for count in range(0, 120):
            nc.class_of(count, classes)  # lanza si queda un hueco
        assert classes[-1]["max"] is None


def test_no_class_at_or_above_threshold_reveals_an_exact_count():
    for threshold in range(3, 51):
        for item in nc.count_classes(threshold):
            if item["code"] in ("sin_casos", "menos_del_umbral"):
                continue
            assert item["max"] is None or item["max"] > item["min"], (threshold, item)


@pytest.mark.parametrize("threshold", range(3, 51))
def test_classes_are_contiguous_without_gaps_or_overlaps(threshold):
    classes = nc.count_classes(threshold)
    assert [c["code"] for c in classes[:2]] == ["sin_casos", "menos_del_umbral"]
    expected_min = 0
    for item in classes:
        assert item["min"] == expected_min, (threshold, item)
        if item["max"] is None:
            assert item is classes[-1], (threshold, item)
            break
        expected_min = item["max"] + 1
    else:
        pytest.fail(f"U={threshold}: la última clase debe ser abierta (sin tope)")
    assert classes[1]["max"] == threshold - 1
    assert all(c["max"] is None or c["max"] > c["min"] for c in classes[2:]), threshold


@pytest.mark.parametrize(("threshold", "codes"), [
    (3, ["sin_casos", "menos_del_umbral", "3-10", "11-20", "21+"]),
    (10, ["sin_casos", "menos_del_umbral", "10-20", "21+"]),
    (20, ["sin_casos", "menos_del_umbral", "20+"]),
    (25, ["sin_casos", "menos_del_umbral", "25+"]),
])
def test_singular_bands_are_merged_into_the_next_class(threshold, codes):
    assert [c["code"] for c in nc.count_classes(threshold)] == codes


# ---------------------------------------------------------------- ítems públicos

def test_public_items_order_counts_then_hidden_by_name_then_empty():
    neighborhoods = [(1, "c1", "Zeta"), (2, "c2", "Beta"), (3, "c3", "alfa"), (4, "c4", "Gamma"),
                     (5, "c5", "delta"), (6, "c6", "Épsilon"), (7, "c7", "Ómicron"), (8, "c8", "Alfa")]
    counts = {2: 21, 3: 5, 4: 21, 5: 4, 6: 11, 7: 1, 8: 3}
    items = nc.public_items(neighborhoods, counts, 5)
    assert [(item["name"], item["cases"], item["class"]) for item in items] == [
        ("Beta", 21, "21+"), ("Gamma", 21, "21+"), ("Épsilon", 11, "11-20"), ("alfa", 5, "5-10"),
        ("Alfa", None, "menos_del_umbral"), ("delta", None, "menos_del_umbral"), ("Ómicron", None, "menos_del_umbral"),
        ("Zeta", 0, "sin_casos")]
    assert [item["rank"] for item in items] == list(range(1, 9))
    assert all(set(item) == {"code", "name", "class", "cases", "rank"} for item in items)


@pytest.mark.parametrize("threshold", [3, 5, 8, 12, 25])
def test_public_items_never_carry_a_count_below_the_threshold(threshold):
    neighborhoods = [(n, f"b{n:02d}", f"Barrio {n:02d}") for n in range(0, 30)]
    items = nc.public_items(neighborhoods, {n: n for n in range(0, 30)}, threshold)
    for item in items:
        assert item["cases"] is None or item["cases"] == 0 or item["cases"] >= threshold, item
    hidden = [item["name"] for item in items if item["cases"] is None]
    assert hidden == sorted(hidden, key=str.casefold) and len(hidden) == threshold - 1


def test_hidden_neighborhoods_keep_their_order_when_their_count_changes():
    neighborhoods = [(1, "a", "Barrio A"), (2, "b", "Barrio B"), (3, "c", "Barrio C")]
    before = nc.public_items(neighborhoods, {1: 3, 2: 2, 3: 9}, 5)
    after = nc.public_items(neighborhoods, {1: 3, 2: 3, 3: 9}, 5)
    assert before == after


# ---------------------------------------------------------------- vista previa del admin

def test_admin_preview_requires_admin_token_even_with_bad_parameters(make_client):
    client = make_client()
    assert client.get(ADMIN).status_code == 401
    assert client.get(ADMIN, params={"period": "mensual"}).status_code == 401
    assert client.get(ADMIN, headers={"Authorization": "Bearer forged.token.value"}).status_code == 401
    user = add_user(client, email="user@example.test", role="user")
    assert client.get(ADMIN, headers=auth(user)).status_code == 403


def test_admin_preview_uses_internal_cases_and_reports_exact_counts_only_for_the_team(make_client):
    client, token = admin_client(make_client)
    ids = seed_neighborhoods(client, [("alfa", "Barrio Alfa"), ("beta", "Barrio Beta"),
                                      ("gamma", "Barrio Gamma"), ("delta", "Barrio Delta")])
    add_cases(client, date(2026, 10, 15), 4, neighborhood_id=ids["beta"])
    add_cases(client, date(2026, 10, 11), 2, neighborhood_id=ids["gamma"])   # inicio del bloque
    add_cases(client, date(2026, 11, 7), 2, neighborhood_id=ids["gamma"])    # fin del bloque
    add_cases(client, date(2026, 10, 20), 1, neighborhood_id=ids["gamma"])
    add_cases(client, date(2026, 10, 20), 1, neighborhood_id=ids["gamma"], status="retirado")
    add_cases(client, date(2026, 10, 10), 1, neighborhood_id=ids["gamma"])  # antes del bloque
    add_cases(client, date(2026, 11, 8), 1, neighborhood_id=ids["gamma"])   # después del bloque
    add_cases(client, date(2026, 10, 15), 21, neighborhood_id=ids["delta"])
    add_cases(client, date(2026, 10, 15), 2)                                  # sin barrio: cuenta aparte
    add_cases(client, date(2026, 10, 15), 1, status="retirado")              # sin barrio y retirado: no cuenta

    response = client.get(ADMIN, headers=token, params={"epi_year": 2026, "block": 11})
    assert response.status_code == 200 and response.headers["cache-control"] == "no-store"
    body = response.json()
    assert set(body) == {"period", "updated_at", "threshold", "show_ranking", "classes", "fictitious", "items",
                         "total_cases", "unassigned_cases", "internal_counts"}
    assert body["period"] == {"type": "block", "epi_year": 2026, "block": 11, "start": "2026-10-11",
                              "end": "2026-11-07", "through": "2026-11-07", "partial": False}
    assert body["show_ranking"] is True and body["fictitious"] is True
    assert (body["total_cases"], body["unassigned_cases"]) == (30, 2)
    assert body["internal_counts"] == [{"code": "delta", "name": "Barrio Delta", "cases": 21},
                                       {"code": "gamma", "name": "Barrio Gamma", "cases": 5},
                                       {"code": "beta", "name": "Barrio Beta", "cases": 4}]
    assert [(i["name"], i["class"], i["cases"], i["rank"]) for i in body["items"]] == [
        ("Barrio Delta", "21+", 21, 1), ("Barrio Gamma", "5-10", 5, 2), ("Barrio Beta", "menos_del_umbral", None, 3),
        ("Barrio Alfa", "sin_casos", 0, 4)]


def test_admin_preview_defaults_to_the_block_in_progress(make_client):
    client, token = admin_client(make_client)
    seed_neighborhoods(client, [("alfa", "Barrio Alfa")])
    body = client.get(ADMIN, headers=token).json()
    assert body["period"] == {"type": "block", "epi_year": 2026, "block": 12, "start": "2026-11-08",
                              "end": "2026-12-05", "through": "2026-12-01", "partial": True}
    assert body["fictitious"] is False and body["internal_counts"] == []


def test_admin_preview_marks_fictitious_only_for_counted_fictitious_cases(make_client):
    client, token = admin_client(make_client)
    ids = seed_neighborhoods(client, [("alfa", "Barrio Alfa")])
    preview = lambda: client.get(ADMIN, headers=token, params={"epi_year": 2026, "block": 11}).json()["fictitious"]  # noqa: E731
    assert preview() is False
    add_cases(client, date(2026, 10, 15), 1)                                    # ficticio sin barrio: no cuenta
    assert preview() is False
    add_cases(client, date(2026, 10, 15), 1, neighborhood_id=ids["alfa"], fictitious=False)
    assert preview() is False
    add_cases(client, date(2026, 10, 15), 1, neighborhood_id=ids["alfa"])      # ficticio con barrio: cuenta
    assert preview() is True


@pytest.mark.parametrize("query", [
    {"epi_year": 2026},
    {"block": 11},
    {"epi_year": 2026, "block": 0},
    {"epi_year": 2026, "block": 14},
    {"epi_year": 2026, "block": 13},          # todavía no empezó
    {"epi_year": 2027, "block": 1},
    {"epi_year": 2019, "block": 1},
    {"period": "week", "epi_year": 2026, "epi_week": 45},
    {"epi_year": 2026, "block": 11, "bogus": "x"},
])
def test_admin_preview_invalid_parameters_answer_422(make_client, query):
    client, token = admin_client(make_client)
    assert client.get(ADMIN, headers=token, params=query).status_code == 422


def test_admin_preview_week_53_joins_block_13(make_client):
    client, token = admin_client(make_client)
    ids = seed_neighborhoods(client, [("alfa", "Barrio Alfa")])
    add_cases(client, date(2026, 1, 2), 6, neighborhood_id=ids["alfa"])  # SE 53 de 2025
    body = client.get(ADMIN, headers=token, params={"epi_year": 2025, "block": 13}).json()
    assert body["period"]["start"] == "2025-11-30" and body["period"]["end"] == "2026-01-03"
    assert body["total_cases"] == 6 and body["items"][0]["cases"] == 6


def test_admin_preview_outside_the_verified_calendar_without_parameters_is_422(make_client, monkeypatch):
    monkeypatch.setattr(nc, "argentina_today", lambda: date(2027, 1, 10))
    client, token = admin_client(make_client)
    assert client.get(ADMIN, headers=token).status_code == 422
    assert client.get(ADMIN, headers=token, params={"epi_year": 2026, "block": 13}).status_code == 200
