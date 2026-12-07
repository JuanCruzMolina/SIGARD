"""Conteos por barrio (Situación actual, Iteración D): flag, períodos, clases, contrato público y vista previa.

Datos ficticios generados en cada prueba; SQLite temporal. La fecha de hoy se fija en 01/12/2026.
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
PUBLIC_INT_KEYS = {"epi_year", "block", "epi_week", "threshold", "min", "max", "rank"}
ADMIN_INT_KEYS = PUBLIC_INT_KEYS | {"unassigned_cases"}
FORBIDDEN_KEYS = {"count", "counts", "total", "n", "value", "cases", "latitude", "longitude", "lat", "lng",
                  "case_id", "id", "neighborhood_id", "address", "geom", "geometry", "coordinates", "unassigned_cases"}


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


def add_cases(client, confirmed_on, count, neighborhood_id=None, status="activo"):
    """Agrega `count` casos ficticios. Sin barrio cuando neighborhood_id es None."""
    year, number = epi_week(confirmed_on)
    with session(client) as db:
        admin_id = db.scalar(select(User.id).where(User.rol == "admin").limit(1))
        for _ in range(count):
            db.add(ConfirmedCase(
                latitude=-29.42, longitude=-66.85, address="Calle Ficticia 1", neighborhood_id=neighborhood_id,
                confirmed_on=confirmed_on, epi_year=year, epi_week=number, classification="confirmado",
                origin="manual", status=status, is_fictitious=True, created_by=admin_id,
            ))
        db.commit()


def admin_client(make_client, **env):
    client = make_client(**env)
    admin = add_user(client)
    return client, auth(admin)


def walk(node, parent=None):
    """Recorre el JSON y devuelve (clave padre, clave, valor) de cada entrada de diccionario."""
    if isinstance(node, dict):
        for key, value in node.items():
            yield parent, key, value
            yield from walk(value, key)
    elif isinstance(node, list):
        for item in node:
            yield from walk(item, parent)


def assert_no_exact_counts(body, allowed_int_keys, forbidden=FORBIDDEN_KEYS):
    for _parent, key, value in walk(body):
        assert key not in forbidden, f"clave no permitida: {key}"
        if isinstance(value, int) and not isinstance(value, bool):
            assert key in allowed_int_keys, f"entero fuera de contrato: {key}={value}"


# ---------------------------------------------------------------- flag

@pytest.mark.parametrize("value", [None, "", "off", "real", "1", "true", "FIXTURE", "fixture "])
def test_flag_other_than_literal_fixture_is_disabled(make_client, value):
    env = {} if value is None else {"SIGARD_PUBLIC_NEIGHBORHOOD_COUNTS": value}
    client = make_client(**env)
    seed_neighborhoods(client, [("alfa", "Barrio Alfa ficticio")])
    assert client.app.state.public_neighborhood_counts["mode"] is None
    response = client.get(PUBLIC)
    assert response.status_code == 404 and response.json() == {"detail": DISABLED}


def test_disabled_flag_answers_404_before_validating_parameters(make_client):
    client = make_client()
    response = client.get(PUBLIC, params={"period": "mensual", "bogus": "1"})
    assert response.status_code == 404 and response.json() == {"detail": DISABLED}


def test_environment_fixture_enables_and_threshold_is_read_from_settings(make_client):
    client = make_client(SIGARD_PUBLIC_NEIGHBORHOOD_COUNTS="fixture", SIGARD_PUBLIC_MIN_COUNT="8")
    assert client.app.state.public_neighborhood_counts == {"mode": "fixture", "min_count": 8}


@pytest.mark.parametrize("value", ["1", "2", "51", "abc"])
def test_min_count_outside_3_to_50_is_rejected_by_settings(monkeypatch, value):
    # Con U=2, «Menos de 2» equivale a exactamente 1 caso: el mínimo publicable es 3.
    monkeypatch.setenv("SIGARD_PUBLIC_MIN_COUNT", value)
    with pytest.raises(ValidationError):
        Settings(secret_key="x" * 40)


def test_fixture_without_neighborhoods_is_404(make_client):
    client = make_client(SIGARD_PUBLIC_NEIGHBORHOOD_COUNTS="fixture")
    assert client.get(PUBLIC).status_code == 404


# ---------------------------------------------------------------- fixture pública

def test_fixture_is_fictitious_deterministic_and_never_reads_cases(make_client, monkeypatch):
    client = make_client(SIGARD_PUBLIC_NEIGHBORHOOD_COUNTS="fixture")
    add_user(client)
    seed_neighborhoods(client, [("alfa", "Barrio Alfa ficticio"), ("beta", "Barrio Beta ficticio")])
    add_cases(client, date(2026, 10, 15), 30)  # sin barrio: no deben influir

    def forbidden(*_args):
        raise AssertionError("la fixture pública no debe leer casos")

    monkeypatch.setattr(nc, "case_counts", forbidden)
    first = client.get(PUBLIC)
    second = client.get(PUBLIC)
    assert first.status_code == 200
    assert {k: v for k, v in first.json().items() if k != "updated_at"} == \
        {k: v for k, v in second.json().items() if k != "updated_at"}
    body = first.json()
    assert body["fictitious"] is True and body["notice"] == "Datos ficticios de demostración"
    assert body["period"] == {"type": "block", "epi_year": 2026, "block": 11,
                              "start": "2026-10-11", "end": "2026-11-07"}
    assert set(body) == {"period", "updated_at", "threshold", "classes", "fictitious", "notice", "items"}
    assert first.headers["cache-control"] == "public, max-age=300"
    assert {item["code"] for item in body["items"]} == {"alfa", "beta"}
    assert all(set(item) == {"code", "name", "class", "rank"} for item in body["items"])


def test_fixture_counts_do_not_depend_on_real_cases(make_client):
    client = make_client(SIGARD_PUBLIC_NEIGHBORHOOD_COUNTS="fixture")
    add_user(client)
    ids = seed_neighborhoods(client, [("alfa", "Barrio Alfa ficticio"), ("beta", "Barrio Beta ficticio")])
    params = {"period": "week", "epi_year": 2026, "epi_week": 42}
    without_cases = client.get(PUBLIC, params=params).json()
    add_cases(client, date(2026, 10, 15), 40, neighborhood_id=ids["alfa"])
    add_cases(client, date(2026, 10, 16), 3, neighborhood_id=ids["beta"])
    with_cases = client.get(PUBLIC, params=params).json()
    assert [(i["code"], i["class"]) for i in without_cases["items"]] == [(i["code"], i["class"]) for i in with_cases["items"]]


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


def test_week_53_period_uses_calendar_dates():
    period = nc.week_period(2025, 53)
    assert (period.start, period.end, period.weeks) == (date(2025, 12, 28), date(2026, 1, 3), (53,))


@pytest.mark.parametrize("today, expected", [
    (date(2026, 12, 1), (2026, 11)),  # SE48 en curso: el bloque 12 todavía no cerró
    (date(2026, 1, 4), (2025, 13)),   # primera SE de 2026
    (date(2026, 1, 31), (2025, 13)),  # el sábado de SE4 todavía es el día en curso
    (date(2026, 2, 1), (2026, 1)),    # el bloque 1 ya cerró
])
def test_default_is_last_closed_block(today, expected):
    period = nc.last_closed_block(today)
    assert (period.epi_year, period.number) == expected


def test_default_period_for_december_2026_is_block_11():
    period = nc.resolve_period(TODAY, period=None, epi_year=None, block=None, epi_week=None)
    assert period.start == epi_week_bounds(2026, 41)[0] and period.end == epi_week_bounds(2026, 44)[1]


def test_block_that_has_not_closed_is_rejected():
    with pytest.raises(nc.PeriodError, match="todavía no cerró"):
        nc.resolve_period(date(2026, 1, 31), period="block", epi_year=2026, block=1, epi_week=None)
    with pytest.raises(nc.PeriodError, match="todavía no cerró"):
        nc.resolve_period(date(2026, 1, 31), period="week", epi_year=2026, block=None, epi_week=4)


@pytest.mark.parametrize("query", [
    {"period": "week"},
    {"period": "week", "epi_year": 2026},
    {"period": "week", "epi_year": 2026, "epi_week": 45, "block": 12},
    {"epi_year": 2026, "block": 11, "epi_week": 44},
    {"epi_year": 2026},
    {"block": 11},
    {"epi_year": 2026, "block": 0},
    {"epi_year": 2026, "block": 14},
    {"period": "week", "epi_year": 2026, "epi_week": 54},
    {"period": "monthly", "epi_year": 2026, "block": 11},
    {"epi_year": 2027, "block": 1},
    {"epi_year": 2019, "block": 1},
    {"epi_year": 2026, "block": 12},                      # bloque en curso
    {"period": "week", "epi_year": 2026, "epi_week": 48},  # SE en curso
    {"bogus": "1"},
    {"epi_year": 2026, "block": 11, "bogus": "x"},
])
def test_invalid_period_parameters_answer_422(make_client, query):
    client = make_client(SIGARD_PUBLIC_NEIGHBORHOOD_COUNTS="fixture")
    seed_neighborhoods(client, [("alfa", "Barrio Alfa ficticio")])
    assert client.get(PUBLIC, params=query).status_code == 422


def test_valid_period_shapes_for_block_and_week(make_client):
    client = make_client(SIGARD_PUBLIC_NEIGHBORHOOD_COUNTS="fixture")
    seed_neighborhoods(client, [("alfa", "Barrio Alfa ficticio")])
    block = client.get(PUBLIC, params={"epi_year": 2025, "block": 13}).json()
    assert block["period"] == {"type": "block", "epi_year": 2025, "block": 13, "start": "2025-11-30", "end": "2026-01-03"}
    week = client.get(PUBLIC, params={"period": "week", "epi_year": 2025, "epi_week": 53}).json()
    assert week["period"] == {"type": "week", "epi_year": 2025, "epi_week": 53, "start": "2025-12-28", "end": "2026-01-03"}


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


@pytest.mark.parametrize("threshold", [5, 8, 12, 25])
def test_admin_preview_classes_follow_threshold_and_never_expose_counts(make_client, threshold):
    client, token = admin_client(make_client)
    client.app.state.public_neighborhood_counts["min_count"] = threshold
    counts = sorted(EXPECTED_CLASSES[threshold])
    ids = seed_neighborhoods(client, [(f"b{n:02d}", f"Barrio {n:02d}") for n in counts])
    for n in counts:
        if n:
            add_cases(client, date(2026, 10, 15), n, neighborhood_id=ids[f"b{n:02d}"])
    response = client.get(ADMIN, headers=token)
    assert response.status_code == 200
    body = response.json()
    by_name = {item["name"]: item["class"] for item in body["items"]}
    for n in counts:
        assert by_name[f"Barrio {n:02d}"] == EXPECTED_CLASSES[threshold][n], (threshold, n)
    assert body["threshold"] == threshold
    assert_no_exact_counts(body, ADMIN_INT_KEYS, forbidden=FORBIDDEN_KEYS - {"unassigned_cases"})


# ---------------------------------------------------------------- ranking

def test_ranking_orders_by_class_descending_then_name():
    classes = nc.count_classes(5)
    rows = [("c1", "Zeta", "sin_casos"), ("c2", "Beta", "21+"), ("c3", "alfa", "5-10"),
            ("c4", "Gamma", "21+"), ("c5", "delta", "menos_del_umbral"), ("c6", "Épsilon", "11-20")]
    items = nc.ranked_items(rows, classes)
    assert [item["name"] for item in items] == ["Beta", "Gamma", "Épsilon", "alfa", "delta", "Zeta"]
    assert [item["rank"] for item in items] == [1, 2, 3, 4, 5, 6]


# ---------------------------------------------------------------- vista previa del admin

def test_admin_preview_requires_admin_token_even_with_bad_parameters(make_client):
    client = make_client()
    assert client.get(ADMIN).status_code == 401
    assert client.get(ADMIN, params={"period": "mensual"}).status_code == 401
    assert client.get(ADMIN, headers={"Authorization": "Bearer forged.token.value"}).status_code == 401


def test_admin_preview_uses_internal_cases_and_reports_unassigned(make_client):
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
    add_cases(client, date(2026, 9, 30), 1)                                  # sin barrio fuera del período

    response = client.get(ADMIN, headers=token)
    assert response.status_code == 200 and response.headers["cache-control"] == "no-store"
    body = response.json()
    assert body["published"] is False and body["flag"] == "off"
    assert body["unassigned_cases"] == 2
    assert [p["code"] for p in body["pending"]] == [
        "autorizacion_ministerio", "umbral_definitivo", "poblacion_minima", "licencia_dgeyc", "postgis_sin_verificar"]
    assert [(i["name"], i["class"], i["rank"]) for i in body["items"]] == [
        ("Barrio Delta", "21+", 1), ("Barrio Gamma", "5-10", 2), ("Barrio Beta", "menos_del_umbral", 3),
        ("Barrio Alfa", "sin_casos", 4)]
    assert body["period"]["type"] == "block" and body["period"]["block"] == 11
    assert_no_exact_counts(body, ADMIN_INT_KEYS, forbidden=FORBIDDEN_KEYS - {"unassigned_cases"})


def test_admin_preview_marks_fictitious_only_for_counted_fictitious_cases(make_client):
    client, token = admin_client(make_client)
    ids = seed_neighborhoods(client, [("alfa", "Barrio Alfa")])
    preview = lambda: client.get(ADMIN, headers=token).json()["fictitious"]  # noqa: E731
    assert preview() is False                                                   # sin casos
    add_cases(client, date(2026, 10, 15), 1)                                    # ficticio sin barrio: no cuenta
    assert preview() is False
    with session(client) as db:                                                 # caso real (no ficticio) con barrio
        admin_id = db.scalar(select(User.id).where(User.rol == "admin").limit(1))
        db.add(ConfirmedCase(
            latitude=-29.42, longitude=-66.85, address="Calle Ficticia 2", neighborhood_id=ids["alfa"],
            confirmed_on=date(2026, 10, 15), epi_year=epi_week(date(2026, 10, 15))[0], epi_week=epi_week(date(2026, 10, 15))[1],
            classification="confirmado",
            origin="manual", status="activo", is_fictitious=False, created_by=admin_id,
        ))
        db.commit()
    assert preview() is False
    add_cases(client, date(2026, 10, 15), 1, neighborhood_id=ids["alfa"])      # ficticio con barrio: cuenta
    assert preview() is True


def test_admin_preview_flag_reflects_fixture_mode(make_client):
    client, token = admin_client(make_client, SIGARD_PUBLIC_NEIGHBORHOOD_COUNTS="fixture")
    assert client.get(ADMIN, headers=token).json()["flag"] == "fixture"


def test_admin_preview_week_period_shape(make_client):
    client, token = admin_client(make_client)
    body = client.get(ADMIN, headers=token, params={"period": "week", "epi_year": 2025, "epi_week": 53}).json()
    assert body["period"] == {"type": "week", "epi_year": 2025, "epi_week": 53,
                              "start": "2025-12-28", "end": "2026-01-03"}


# ---------------------------------------------------------------- contrato público

@pytest.mark.parametrize("query", [{}, {"epi_year": 2025, "block": 13}, {"period": "week", "epi_year": 2026, "epi_week": 30}])
def test_public_response_has_no_exact_counts_coordinates_or_ids(make_client, query):
    client = make_client(SIGARD_PUBLIC_NEIGHBORHOOD_COUNTS="fixture", SIGARD_PUBLIC_MIN_COUNT="8")
    add_user(client)
    ids = seed_neighborhoods(client, [("alfa", "Barrio Alfa ficticio"), ("beta", "Barrio Beta ficticio")])
    add_cases(client, date(2026, 10, 15), 3, neighborhood_id=ids["alfa"])
    response = client.get(PUBLIC, params=query)
    assert response.status_code == 200
    body = response.json()
    assert_no_exact_counts(body, PUBLIC_INT_KEYS)
    assert body["threshold"] == 8
    assert {c["code"] for c in body["classes"]} >= {item["class"] for item in body["items"]}
    assert "latitude" not in response.text and "case_id" not in response.text


# ---------------------------------------------------------------- regresiones del verificador (Iteración D)

def test_disabled_flag_answers_404_without_opening_a_database_session(make_client):
    """El 404 del flag apagado llega antes de cualquier acceso a la base (get_db no se resuelve)."""
    from app.database import get_db

    client = make_client(SIGARD_PUBLIC_NEIGHBORHOOD_COUNTS="real")

    def no_database():
        raise AssertionError("con el flag apagado no debe abrirse la base")
        yield  # pragma: no cover

    client.app.dependency_overrides[get_db] = no_database
    response = client.get(PUBLIC, params={"epi_year": 2026, "block": 11})
    assert response.status_code == 404 and response.json() == {"detail": DISABLED}
    assert "cache-control" not in {key.lower() for key in response.headers} or \
        "public" not in response.headers.get("cache-control", "")


def test_public_ranking_inside_a_class_follows_name_not_hidden_counts(make_client):
    """`rank` no agrega información: dentro de una misma clase el orden es alfabético, no por conteo."""
    client = make_client(SIGARD_PUBLIC_NEIGHBORHOOD_COUNTS="fixture")
    seed_neighborhoods(client, [(f"n{i:02d}", f"Barrio {chr(65 + i)} ficticio") for i in range(20)])
    body = client.get(PUBLIC).json()
    order = {item["code"]: index for index, item in enumerate(body["classes"])}
    items = body["items"]
    assert [item["rank"] for item in items] == list(range(1, len(items) + 1))
    for previous, current in zip(items, items[1:]):
        assert order[previous["class"]] >= order[current["class"]]
        if previous["class"] == current["class"]:
            assert previous["name"].casefold() <= current["name"].casefold()


def test_default_period_after_verified_calendar_is_422_not_500(make_client, monkeypatch):
    """Después del 02/01/2027 (fin del calendario validado) el período por defecto responde 422, no un error interno."""
    monkeypatch.setattr(nc, "argentina_today", lambda: date(2027, 1, 3))
    client, token = admin_client(make_client, SIGARD_PUBLIC_NEIGHBORHOOD_COUNTS="fixture")
    seed_neighborhoods(client, [("alfa", "Barrio Alfa ficticio")])
    assert client.get(PUBLIC).status_code == 422
    assert client.get(ADMIN, headers=token).status_code == 422


def test_last_day_of_verified_calendar_defaults_to_block_12_of_2026():
    """2026 tiene 52 SE: el bloque 13 (SE 49–52) termina el 02/01/2027 y todavía no cerró ese día."""
    period = nc.last_closed_block(date(2027, 1, 2))
    assert (period.epi_year, period.number, period.end) == (2026, 12, date(2026, 12, 5))


@pytest.mark.parametrize("today", [date(2025, 12, 28), date(2026, 1, 3), date(2020, 12, 30)])
def test_default_period_during_week_53_is_the_previous_closed_block(today):
    period = nc.last_closed_block(today)
    assert (period.epi_year, period.number) == (today.year if today.month == 12 else today.year - 1, 12)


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
    # Sin casos = 0; Menos de U = 1..U-1; las bandas siguen sin huecos ni solapes y la última no tiene tope.
    expected_min = 0
    for item in classes:
        assert item["min"] == expected_min, (threshold, item)
        if item["max"] is None:
            assert item is classes[-1], (threshold, item)
            break
        expected_min = item["max"] + 1
    else:
        pytest.fail(f"U={threshold}: la última clase debe ser abierta (sin tope)")
    assert classes[-1]["max"] is None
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
