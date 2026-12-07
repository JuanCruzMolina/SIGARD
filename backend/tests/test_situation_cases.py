"""Situación actual, Iteración A: casos, resumen, clima y auditoría. Datos ficticios; SQLite temporal."""

import json
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from sqlalchemy import func, select

from app import admin_audit
from app.epi_calendar import epi_week, epi_week_bounds
from app.models import ConfirmedCase, ConfirmedCaseAudit, Neighborhood, User, WeeklyWeather
from app.situation_schemas import argentina_today
from situation_fixture import FIXTURE_SOURCE, seed_situation
from test_prevention_content import add_user, auth


BASE = "/api/v1/admin/situation"
CASES, SUMMARY, WEATHER = f"{BASE}/cases", f"{BASE}/summary", f"{BASE}/weather"
REF = date(2026, 11, 22)
CREATED = datetime(2026, 11, 22, 12, 0, tzinfo=timezone.utc)
FICTITIOUS_EMAIL = "usuario@example.test"


def session(client):
    return client.app.state.SessionLocal()


def add_case(client, *, confirmed_on, status="activo", neighborhood_id=None, origin="manual",
             address="Calle Ficticia 1", created_at=CREATED, symptoms_on=None):
    year, number = epi_week(confirmed_on)
    with session(client) as db:
        admin = db.scalar(select(User).where(User.rol == "admin").limit(1))
        case = ConfirmedCase(
            latitude=-29.42, longitude=-66.85, address=address, neighborhood_id=neighborhood_id,
            confirmed_on=confirmed_on, symptoms_on=symptoms_on, epi_year=year, epi_week=number,
            classification="confirmado", origin=origin, status=status, is_fictitious=True,
            created_by=admin.id, created_at=created_at, updated_at=created_at,
        )
        db.add(case)
        db.commit()
        return case.id


def audits_for(client, case_id):
    with session(client) as db:
        rows = db.scalars(select(ConfirmedCaseAudit).where(ConfirmedCaseAudit.case_id == case_id)
                          .order_by(ConfirmedCaseAudit.id)).all()
        return [(row.action, row.actor_id, json.loads(row.changes_json) if row.changes_json else None) for row in rows]


def patch(client, admin, case_id, payload):
    return client.patch(f"{CASES}/{case_id}", headers=auth(admin), json=payload)


def ids_of(body):
    return {item["id"] for item in body["items"]}


# ---------------------------------------------------------------- autorización

def test_every_new_route_rejects_missing_forged_and_non_admin_tokens(client):
    admin = add_user(client)
    viewer = add_user(client, email=FICTITIOUS_EMAIL, role="user")
    case_id = add_case(client, confirmed_on=REF)
    routes = [
        ("GET", CASES, None), ("GET", f"{CASES}/{case_id}", None), ("PATCH", f"{CASES}/{case_id}", {"status": "retirado"}),
        ("GET", SUMMARY, None), ("GET", f"{WEATHER}/2026/47", None),
        ("POST", WEATHER, {"epi_year": 2026, "epi_week": 47, "temp_max": 30, "temp_min": 15, "rain": False, "humidity_mean": 60}),
    ]
    for method, path, body in routes:
        assert client.request(method, path, json=body).status_code == 401, (method, path)
        forged = {"Authorization": "Bearer forged.token.value"}
        assert client.request(method, path, headers=forged, json=body).status_code == 401, (method, path)
        assert client.request(method, path, headers=auth(viewer), json=body).status_code == 403, (method, path)
        assert client.request(method, path, headers=auth(admin), json=body).status_code != 401, (method, path)


# ---------------------------------------------------------------- ventana y período

@pytest.mark.parametrize("window", [7, 13])
def test_window_days_outside_8_to_12_is_422(client, window):
    admin = add_user(client)
    assert client.get(CASES, headers=auth(admin), params={"window_days": window}).status_code == 422


@pytest.mark.parametrize("window", [8, 10, 12])
def test_window_days_inside_the_range_is_accepted(client, window):
    admin = add_user(client)
    body = client.get(CASES, headers=auth(admin), params={"window_days": window}).json()
    assert body["window_days"] == window


def test_in_window_edges_for_windows_of_10_and_8_days(client):
    admin = add_user(client)
    ids = {
        "dia_0": add_case(client, confirmed_on=REF),
        "dia_8": add_case(client, confirmed_on=REF - timedelta(days=8)),
        "dia_9": add_case(client, confirmed_on=REF - timedelta(days=9)),
        "dia_10": add_case(client, confirmed_on=REF - timedelta(days=10)),
        "dia_11": add_case(client, confirmed_on=REF - timedelta(days=11)),
        "posterior": add_case(client, confirmed_on=REF + timedelta(days=1)),
    }
    query = {"confirmed_to": REF.isoformat()}
    default = client.get(CASES, headers=auth(admin), params=query).json()
    assert default["reference_date"] == REF.isoformat() and default["window_days"] == 10
    assert ids_of(default) == {ids["dia_0"], ids["dia_8"], ids["dia_9"], ids["dia_10"]}
    assert all(item["in_window"] for item in default["items"])
    by_id = {item["id"]: item for item in default["items"]}
    assert by_id[ids["dia_10"]]["window_ends_on"] == REF.isoformat()  # día N: la ventana termina en la referencia

    eight = client.get(CASES, headers=auth(admin), params={**query, "window_days": 8}).json()
    assert ids_of(eight) == {ids["dia_0"], ids["dia_8"]}  # día 9 ya queda afuera con ventana de 8

    outside = client.get(CASES, headers=auth(admin), params={**query, "include_outside_window": "true"}).json()
    assert ids_of(outside) == {ids["dia_0"], ids["dia_8"], ids["dia_9"], ids["dia_10"], ids["dia_11"]}
    flags = {item["id"]: item["in_window"] for item in outside["items"]}
    assert flags[ids["dia_11"]] is False and flags[ids["dia_10"]] is True


def test_listing_is_ordered_by_confirmed_on_descending(client):
    admin = add_user(client)
    older = add_case(client, confirmed_on=REF - timedelta(days=5))
    newer = add_case(client, confirmed_on=REF - timedelta(days=1))
    body = client.get(CASES, headers=auth(admin), params={"confirmed_to": REF.isoformat()}).json()
    assert [item["id"] for item in body["items"]] == [newer, older]


def test_epi_week_sets_the_reference_to_its_saturday(client):
    admin = add_user(client)
    body = client.get(CASES, headers=auth(admin), params={"epi_year": 2026, "epi_week": 47}).json()
    assert body["reference_date"] == epi_week_bounds(2026, 47)[1].isoformat() == "2026-11-28"


@pytest.mark.parametrize("params", [
    {"epi_year": 2026},             # año sin semana
    {"epi_week": 47},               # semana sin año
    {"epi_year": 2026, "epi_week": 53},  # 2026 tiene 52 semanas
    {"epi_year": 2019, "epi_week": 1},   # fuera del calendario verificado
    {"epi_year": 2026, "epi_week": 54},  # fuera de 1..53
    {"confirmed_from": "2026-11-20", "confirmed_to": "2026-11-10"},
])
def test_invalid_period_is_422(client, params):
    admin = add_user(client)
    assert client.get(CASES, headers=auth(admin), params=params).status_code == 422


def test_neighborhood_and_status_filters(client):
    admin = add_user(client)
    with session(client) as db:
        neighborhood = Neighborhood(code="fixture-test", name="Barrio ficticio", source=FICTITIOUS_EMAIL,
                                    source_version="test", geom="{}", area_m2=1.0, review_status="ok")
        db.add(neighborhood)
        db.commit()
        neighborhood_id = neighborhood.id
    inside = add_case(client, confirmed_on=REF, neighborhood_id=neighborhood_id)
    other = add_case(client, confirmed_on=REF - timedelta(days=1))
    withdrawn = add_case(client, confirmed_on=REF - timedelta(days=2), status="retirado")
    query = {"confirmed_to": REF.isoformat()}
    assert ids_of(client.get(CASES, headers=auth(admin), params={**query, "neighborhood_id": neighborhood_id}).json()) == {inside}
    default = client.get(CASES, headers=auth(admin), params=query).json()
    assert ids_of(default) == {inside, other}
    retired = client.get(CASES, headers=auth(admin), params={**query, "status": "retirado"}).json()
    assert ids_of(retired) == {withdrawn}
    assert client.get(CASES, headers=auth(admin), params={**query, "status": "todos"}).status_code == 422


def test_case_detail_returns_404_and_is_audited_on_view(client):
    admin = add_user(client)
    assert client.get(f"{CASES}/999999", headers=auth(admin)).status_code == 404
    case_id = add_case(client, confirmed_on=REF - timedelta(days=3), symptoms_on=REF - timedelta(days=5))
    body = client.get(f"{CASES}/{case_id}", headers=auth(admin)).json()
    assert body["symptoms_on"] == (REF - timedelta(days=5)).isoformat() and body["classification"] == "confirmado"
    assert {"notified_on", "status", "created_at", "updated_at", "is_fictitious"} <= set(body)
    assert audits_for(client, case_id) == [("view_detail", admin.id, None)]


# ---------------------------------------------------------------- PATCH

@pytest.mark.parametrize("payload", [
    {},
    {"origin": "excel_sisa"},
    {"latitude": -29.4},
    {"nombre": "Ana"},
    {"address": "Contacto juan@example.test"},
    {"address": "Teléfono 3804 123 456"},
    {"address": "DNI 12345678"},
    {"address": None},
    {"address": "   "},
    {"status": None},
    {"confirmed_on": None},
    {"epi_year": 2026},
    {"epi_week": 47},
    {"epi_year": 2019, "epi_week": 1},
    {"confirmed_on": "2019-12-28"},
    {"confirmed_on": (argentina_today() + timedelta(days=1)).isoformat()},
    {"symptoms_on": (argentina_today() + timedelta(days=1)).isoformat()},
    {"symptoms_on": (REF + timedelta(days=1)).isoformat()},  # posterior a la confirmación (REF - 3)
    {"neighborhood_id": 999999},
    {"status": "eliminado"},
])
def test_patch_rejects_invalid_changes_with_422(client, payload):
    admin = add_user(client)
    case_id = add_case(client, confirmed_on=REF - timedelta(days=3))
    assert patch(client, admin, case_id, payload).status_code == 422


def test_patch_withdraw_hides_the_case_and_is_audited_with_from_to(client):
    admin = add_user(client)
    case_id = add_case(client, confirmed_on=REF - timedelta(days=1))
    query = {"confirmed_to": REF.isoformat()}
    assert case_id in ids_of(client.get(CASES, headers=auth(admin), params=query).json())

    response = patch(client, admin, case_id, {"status": "retirado"})
    assert response.status_code == 200 and response.json()["status"] == "retirado"
    assert case_id not in ids_of(client.get(CASES, headers=auth(admin), params=query).json())
    assert case_id in ids_of(client.get(CASES, headers=auth(admin), params={**query, "status": "retirado"}).json())

    assert patch(client, admin, case_id, {"status": "activo"}).status_code == 200
    assert case_id in ids_of(client.get(CASES, headers=auth(admin), params=query).json())

    history = audits_for(client, case_id)
    assert history == [
        ("withdraw", admin.id, {"status": {"from": "activo", "to": "retirado"}}),
        ("update", admin.id, {"status": {"from": "retirado", "to": "activo"}}),
    ]


def test_patch_address_and_confirmation_date_recalculate_epi_week_and_audit_changes(client):
    admin = add_user(client)
    case_id = add_case(client, confirmed_on=REF - timedelta(days=1))
    response = patch(client, admin, case_id, {"address": "Calle Ficticia 200", "confirmed_on": "2026-01-10"})
    body = response.json()
    assert response.status_code == 200
    assert body["address"] == "Calle Ficticia 200" and body["confirmed_on"] == "2026-01-10"
    assert (body["epi_year"], body["epi_week"]) == (2026, 1)
    ((action, actor, changes),) = audits_for(client, case_id)[-1:]
    assert action == "update" and actor == admin.id
    assert changes["address"] == {"from": "Calle Ficticia 1", "to": "Calle Ficticia 200"}
    assert changes["confirmed_on"] == {"from": (REF - timedelta(days=1)).isoformat(), "to": "2026-01-10"}
    assert changes["epi_week"]["to"] == 1


def test_patch_without_effective_change_writes_nothing(client):
    admin = add_user(client)
    case_id = add_case(client, confirmed_on=REF - timedelta(days=1))
    assert patch(client, admin, case_id, {"status": "activo"}).status_code == 200
    assert [action for action, _, _ in audits_for(client, case_id)] == []


def test_patch_missing_case_is_404(client):
    admin = add_user(client)
    assert patch(client, admin, 999999, {"status": "retirado"}).status_code == 404


def test_audit_summary_for_cases_lists_field_names_and_statuses_only(client):
    admin = add_user(client)
    case_id = add_case(client, confirmed_on=REF - timedelta(days=1))
    patch(client, admin, case_id, {"address": "Calle Ficticia 777", "status": "retirado"})
    with session(client) as db:
        audit_ids = db.scalars(select(ConfirmedCaseAudit.id).where(ConfirmedCaseAudit.case_id == case_id)).all()
        rows = [SimpleNamespace(category="casos", id=audit_id) for audit_id in audit_ids]
        result = admin_audit.details(db, rows, None)
    assert "casos" in admin_audit.ACTIONS and "withdraw" in admin_audit.ACTIONS["casos"]
    (target, summary), = [value for key, value in result.items() if key[0] == "casos"]
    assert target == {"case_id": case_id}
    assert summary["changed_fields"] == ["address", "status"]
    assert summary["status_from"] == "activo" and summary["status_to"] == "retirado"
    assert "Calle Ficticia 777" not in json.dumps(list(result.values()), ensure_ascii=False)


# ---------------------------------------------------------------- resumen

def test_summary_is_coherent_with_the_fixture(client):
    admin = add_user(client)
    with session(client) as db:
        seed_situation(db, reference=REF)
    summary = client.get(SUMMARY, headers=auth(admin), params={"confirmed_to": REF.isoformat()}).json()
    listing = client.get(CASES, headers=auth(admin), params={"confirmed_to": REF.isoformat()}).json()
    with session(client) as db:
        active = db.scalars(select(ConfirmedCase).where(ConfirmedCase.status == "activo",
                                                        ConfirmedCase.confirmed_on >= REF - timedelta(days=10),
                                                        ConfirmedCase.confirmed_on <= REF)).all()
        neighborhoods_total = db.scalar(select(func.count()).select_from(Neighborhood))
        last = db.scalars(select(ConfirmedCase).order_by(ConfirmedCase.created_at.desc(), ConfirmedCase.id.desc())).first()
        same_minute = [row for row in db.scalars(select(ConfirmedCase)).all()
                       if row.origin == last.origin and row.created_at.replace(second=0, microsecond=0)
                       == last.created_at.replace(second=0, microsecond=0)]
    assert summary["active_in_window"] == len(active) == listing["total"]
    assert summary["neighborhoods_with_cases"] == len({row.neighborhood_id for row in active if row.neighborhood_id})
    assert summary["neighborhoods_total"] == neighborhoods_total == 4
    year, number = epi_week(REF)
    start, end = epi_week_bounds(year, number)
    assert summary["current_epi_week"] == {"epi_year": year, "epi_week": number, "start": start.isoformat(), "end": end.isoformat()}
    assert summary["last_load"]["origin"] == last.origin
    assert datetime.fromisoformat(summary["last_load"]["at"]) == last.created_at.replace(tzinfo=timezone.utc)
    assert summary["last_load"]["rows"] == (len(same_minute) if last.origin == "excel_sisa" else None)


def test_summary_without_cases_has_no_last_load(client):
    admin = add_user(client)
    summary = client.get(SUMMARY, headers=auth(admin), params={"confirmed_to": REF.isoformat()}).json()
    assert summary["active_in_window"] == 0 and summary["last_load"] is None
    assert summary["neighborhoods_with_cases"] == 0


def test_manual_last_load_has_no_row_count(client):
    admin = add_user(client)
    add_case(client, confirmed_on=REF, origin="manual")
    summary = client.get(SUMMARY, headers=auth(admin), params={"confirmed_to": REF.isoformat()}).json()
    assert summary["last_load"]["origin"] == "manual" and summary["last_load"]["rows"] is None


def test_fixture_is_fictitious_and_has_30_cases_with_mixed_origins(client):
    add_user(client)
    with session(client) as db:
        seed_situation(db, reference=REF)
        cases = db.scalars(select(ConfirmedCase)).all()
        assert len(cases) == 30 and all(case.is_fictitious for case in cases)
        assert {case.origin for case in cases} == {"manual", "excel_sisa"}
        assert all(REF - timedelta(days=27) <= case.confirmed_on <= REF for case in cases)
        assert all(case.address.startswith("Calle Ficticia ") for case in cases)
        neighborhoods = db.scalars(select(Neighborhood)).all()
        assert all(item.source == FIXTURE_SOURCE for item in neighborhoods)
        assert db.scalar(select(func.count()).select_from(WeeklyWeather)) == 2
        again = seed_situation(db, reference=REF)  # idempotente
        assert db.scalar(select(func.count()).select_from(ConfirmedCase)) == 30 and again["cases"] == 30


# ---------------------------------------------------------------- clima

WEATHER_BODY = {"epi_year": 2026, "epi_week": 47, "temp_max": 30.0, "temp_min": 16.0, "rain": True,
                "rain_days": 3, "humidity_mean": 70.0}


def test_weather_is_404_until_loaded_and_upserts_one_row_per_week(client):
    admin = add_user(client)
    assert client.get(f"{WEATHER}/2026/47", headers=auth(admin)).status_code == 404

    created = client.post(WEATHER, headers=auth(admin), json=WEATHER_BODY)
    assert created.status_code == 200, created.text
    body = created.json()
    assert body["temp_mean"] == 23.0  # (30 + 16) / 2 redondeado a 1 decimal
    assert body["source"] == "Pendiente de definir"
    assert (body["start"], body["end"]) == ("2026-11-22", "2026-11-28")

    updated = client.post(WEATHER, headers=auth(admin), json={**WEATHER_BODY, "temp_max": 31.0, "temp_mean": 24.0,
                                                              "source": "Fuente ficticia"})
    assert updated.status_code == 200 and updated.json()["temp_max"] == 31.0
    assert client.get(f"{WEATHER}/2026/47", headers=auth(admin)).json()["source"] == "Fuente ficticia"

    with session(client) as db:
        assert db.scalar(select(func.count()).select_from(WeeklyWeather).where(WeeklyWeather.epi_week == 47)) == 1
        rows = db.scalars(select(ConfirmedCaseAudit).where(ConfirmedCaseAudit.action == "weather_upsert")
                          .order_by(ConfirmedCaseAudit.id)).all()
        assert [row.case_id for row in rows] == [None, None]
        first, second = [json.loads(row.changes_json) for row in rows]
        assert first["created"] is True and first["epi_year"] == 2026 and first["epi_week"] == 47
        assert second["created"] is False and second["changes"]["temp_max"] == {"from": 30.0, "to": 31.0}
        assert set(second["changes"]) == {"temp_max", "temp_mean", "source"}
        assert all(row.actor_id == admin.id for row in rows)


@pytest.mark.parametrize("change", [
    {"temp_min": 35.0},                        # mínima mayor que la máxima
    {"temp_mean": 31.0},                       # media fuera de rango
    {"humidity_mean": 101.0},
    {"rain_days": 8},
    {"temp_max": 60.0},
    {"temp_min": -25.0},
    {"epi_week": 53},                          # 2026 tiene 52 semanas
    {"epi_year": 2019},
    {"epi_week": 0},
    {"source": ""},
    {"source": "Contacto 3804 123 456"},
    {"foo": 1},
    {"temp_max": float("nan")},
])
def test_weather_validations_return_422(client, change):
    admin = add_user(client)
    response = client.post(WEATHER, headers=auth(admin), json={**WEATHER_BODY, **change})
    assert response.status_code == 422, (change, response.text)


# ---------------------------------------------------------------- verificación independiente (Iteración A)

def test_every_new_route_answers_no_store(client):
    admin = add_user(client)
    case_id = add_case(client, confirmed_on=REF)
    client.post(WEATHER, headers=auth(admin), json=WEATHER_BODY)
    routes = [
        ("GET", CASES, None), ("GET", f"{CASES}/{case_id}", None), ("PATCH", f"{CASES}/{case_id}", {"status": "retirado"}),
        ("GET", SUMMARY, {"confirmed_to": REF.isoformat()}), ("GET", f"{WEATHER}/2026/47", None),
        ("POST", WEATHER, {**WEATHER_BODY, "humidity_mean": 71.0}), ("GET", f"{BASE}/neighborhoods", None),
    ]
    for method, path, body in routes:
        params = body if method == "GET" else None
        json_body = body if method != "GET" else None
        for headers in ({}, auth(admin)):
            response = client.request(method, path, headers=headers, params=params, json=json_body)
            assert response.headers.get("cache-control") == "no-store", (method, path, response.status_code)


@pytest.mark.parametrize("confirmed_on, expected", [
    ("2025-12-27", [2025, 52]),
    ("2025-12-28", [2025, 53]),  # borde anual documentado
    ("2026-01-03", [2025, 53]),
    ("2026-01-04", [2026, 1]),
])
def test_patch_confirmed_on_recalculates_the_validated_epi_week_at_the_2025_2026_edge(client, confirmed_on, expected):
    admin = add_user(client)
    case_id = add_case(client, confirmed_on=REF - timedelta(days=1))
    body = patch(client, admin, case_id, {"confirmed_on": confirmed_on}).json()
    assert [body["epi_year"], body["epi_week"]] == expected


def test_reference_on_the_last_day_of_2025_week_53_lists_cases_of_both_years(client):
    admin = add_user(client)
    december = add_case(client, confirmed_on=date(2025, 12, 28))
    january = add_case(client, confirmed_on=date(2026, 1, 3))
    body = client.get(CASES, headers=auth(admin), params={"epi_year": 2025, "epi_week": 53}).json()
    assert body["reference_date"] == "2026-01-03"
    by_id = {item["id"]: item for item in body["items"]}
    assert set(by_id) == {december, january}
    assert [by_id[december]["epi_year"], by_id[december]["epi_week"]] == [2025, 53]
    assert [by_id[january]["epi_year"], by_id[january]["epi_week"]] == [2025, 53]


def test_summary_counts_only_active_cases_in_window_and_their_neighborhoods(client):
    admin = add_user(client)
    with session(client) as db:
        rows = [Neighborhood(code=f"fixture-v{index}", name=f"Barrio ficticio {index}", source=FIXTURE_SOURCE,
                             source_version="test", geom="{}", area_m2=1.0, review_status="ok") for index in range(3)]
        db.add_all(rows)
        db.commit()
        first, second, third = [row.id for row in rows]
    add_case(client, confirmed_on=REF, neighborhood_id=first)
    add_case(client, confirmed_on=REF - timedelta(days=10), neighborhood_id=first)      # día N: cuenta
    add_case(client, confirmed_on=REF - timedelta(days=11), neighborhood_id=second)     # día N+1: no
    add_case(client, confirmed_on=REF - timedelta(days=2), neighborhood_id=third, status="retirado")
    add_case(client, confirmed_on=REF - timedelta(days=3))                              # sin barrio
    summary = client.get(SUMMARY, headers=auth(admin), params={"confirmed_to": REF.isoformat()}).json()
    assert summary["active_in_window"] == 3
    assert summary["neighborhoods_with_cases"] == 1 and summary["neighborhoods_total"] == 3


def test_withdraw_writes_actor_and_detail_view_does_not_copy_the_address(client):
    admin = add_user(client)
    case_id = add_case(client, confirmed_on=REF, address="Calle Ficticia 4321")
    client.get(f"{CASES}/{case_id}", headers=auth(admin))
    patch(client, admin, case_id, {"status": "retirado"})
    with session(client) as db:
        rows = db.scalars(select(ConfirmedCaseAudit).where(ConfirmedCaseAudit.case_id == case_id)).all()
    assert [row.action for row in rows] == ["view_detail", "withdraw"]
    assert all(row.actor_id == admin.id for row in rows)
    assert all("Calle Ficticia 4321" not in (row.changes_json or "") for row in rows)


def test_weather_upsert_without_changes_does_not_write_audit(client):
    admin = add_user(client)
    assert client.post(WEATHER, headers=auth(admin), json=WEATHER_BODY).status_code == 200
    assert client.post(WEATHER, headers=auth(admin), json=WEATHER_BODY).status_code == 200
    with session(client) as db:
        actions = db.scalars(select(ConfirmedCaseAudit.action)).all()
        assert actions == ["weather_upsert"]
        assert db.scalar(select(func.count()).select_from(WeeklyWeather)) == 1


def test_fixture_is_deterministic_for_the_same_seed(client, tmp_path):
    add_user(client)
    with session(client) as db:
        seed_situation(db, reference=REF)
        first = [(c.latitude, c.longitude, c.address, c.confirmed_on, c.origin, c.status)
                 for c in db.scalars(select(ConfirmedCase).order_by(ConfirmedCase.id)).all()]
        db.query(ConfirmedCase).delete()
        db.query(WeeklyWeather).delete()
        db.commit()
        seed_situation(db, reference=REF)
        second = [(c.latitude, c.longitude, c.address, c.confirmed_on, c.origin, c.status)
                  for c in db.scalars(select(ConfirmedCase).order_by(ConfirmedCase.id)).all()]
    assert first == second and len(first) == 30


# Hallazgos de la verificación de la Iteración A (corregidos; regresiones).

def test_current_epi_week_uses_today_as_reference(client, monkeypatch):
    from app import situation
    today = date(2026, 11, 24)  # martes de la SE47/2026 (22–28/11)
    monkeypatch.setattr(situation, "argentina_today", lambda: today)
    admin = add_user(client)
    still_open = add_case(client, confirmed_on=today - timedelta(days=9))  # ventana de 10 días: abierta hasta el 25/11
    body = client.get(CASES, headers=auth(admin), params={"epi_year": 2026, "epi_week": 47}).json()
    assert body["reference_date"] == today.isoformat()
    assert still_open in ids_of(body)
    summary = client.get(SUMMARY, headers=auth(admin), params={"epi_year": 2026, "epi_week": 47}).json()
    assert summary["reference_date"] == today.isoformat() and summary["active_in_window"] == 1


def test_past_epi_week_keeps_its_saturday_as_reference(client, monkeypatch):
    from app import situation
    monkeypatch.setattr(situation, "argentina_today", lambda: date(2026, 12, 1))
    admin = add_user(client)
    body = client.get(CASES, headers=auth(admin), params={"epi_year": 2026, "epi_week": 47}).json()
    assert body["reference_date"] == "2026-11-28"


def test_patch_rejects_an_epi_week_inconsistent_with_confirmed_on(client):
    admin = add_user(client)
    case_id = add_case(client, confirmed_on=REF)  # domingo 22/11/2026 = SE47/2026
    response = patch(client, admin, case_id, {"epi_year": 2024, "epi_week": 5})
    assert response.status_code == 422
    assert "no contiene la fecha de confirmación" in response.json()["detail"]
    assert patch(client, admin, case_id, {"epi_year": 2026, "epi_week": 47}).status_code == 200  # consistente
    assert patch(client, admin, case_id, {"epi_year": 2026, "epi_week": 1}).status_code == 422  # la existente no cabe


def test_patch_checks_the_new_confirmed_on_against_the_sent_epi_week(client):
    admin = add_user(client)
    case_id = add_case(client, confirmed_on=REF - timedelta(days=1))
    assert patch(client, admin, case_id, {"epi_year": 2026, "epi_week": 1, "confirmed_on": "2026-01-10"}).status_code == 200
    assert patch(client, admin, case_id, {"epi_year": 2026, "epi_week": 1, "confirmed_on": "2026-03-10"}).status_code == 422


def test_summary_without_filters_keeps_working_after_the_verified_calendar(client, monkeypatch):
    from app import situation
    from app.epi_calendar import CALENDAR_VERSION
    today = date(2027, 1, 3)  # primer día sin calendario verificado (el último es el sábado 02/01/2027)
    monkeypatch.setattr(situation, "argentina_today", lambda: today)
    admin = add_user(client)
    still_open = add_case(client, confirmed_on=today - timedelta(days=2))
    response = client.get(SUMMARY, headers=auth(admin))
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["current_epi_week"] is None
    assert body["calendar_limit"] == {"verified_until": "2027-01-02", "version": CALENDAR_VERSION} == {
        "verified_until": "2027-01-02", "version": "ar-snvs-2020-2026-v1"}
    assert body["reference_date"] == today.isoformat() and body["active_in_window"] == 1
    cases = client.get(CASES, headers=auth(admin))
    assert cases.status_code == 200 and still_open in ids_of(cases.json())


def test_summary_inside_the_calendar_reports_the_limit_too(client):
    admin = add_user(client)
    body = client.get(SUMMARY, headers=auth(admin), params={"confirmed_to": REF.isoformat()}).json()
    assert body["calendar_limit"]["verified_until"] == "2027-01-02"
    assert body["current_epi_week"]["epi_week"] == 47


def test_weather_mean_is_clamped_to_the_range_after_rounding(client):
    admin = add_user(client)
    body = client.post(WEATHER, headers=auth(admin), json={**WEATHER_BODY, "temp_max": 20.05, "temp_min": 20.05}).json()
    assert body["temp_mean"] == 20.05 and body["temp_min"] <= body["temp_mean"] <= body["temp_max"]


@pytest.mark.parametrize("change", [
    {"rain": False, "rain_days": 2},   # sin lluvia no hay días con lluvia
    {"rain": True, "rain_days": 0},    # si llovió, al menos un día (o null)
])
def test_weather_rain_days_must_agree_with_rain(client, change):
    admin = add_user(client)
    assert client.post(WEATHER, headers=auth(admin), json={**WEATHER_BODY, **change}).status_code == 422


def test_weather_rain_without_days_or_dry_with_zero_days_are_accepted(client):
    admin = add_user(client)
    assert client.post(WEATHER, headers=auth(admin), json={**WEATHER_BODY, "rain_days": None}).status_code == 200
    assert client.post(WEATHER, headers=auth(admin), json={**WEATHER_BODY, "rain": False, "rain_days": 0}).status_code == 200


def test_weather_from_fixture_is_served_for_both_weeks(client):
    admin = add_user(client)
    with session(client) as db:
        weeks = seed_situation(db, reference=REF)["weeks"]
    for year, number in weeks:
        body = client.get(f"{WEATHER}/{year}/{number}", headers=auth(admin)).json()
        assert body["source"] == "Fixture ficticia (no oficial)"
        assert body["temp_min"] <= body["temp_mean"] <= body["temp_max"]


# Hallazgos de la segunda verificación de la Iteración A (corregidos; regresiones).

def test_confirmed_to_in_the_future_is_capped_to_today(client, monkeypatch):
    from app import situation
    today = date(2026, 11, 24)
    monkeypatch.setattr(situation, "argentina_today", lambda: today)
    admin = add_user(client)
    still_open = add_case(client, confirmed_on=today - timedelta(days=7))  # ventana de 10 días: abierta hasta el 27/11
    query = {"confirmed_to": (today + timedelta(days=5)).isoformat()}
    body = client.get(CASES, headers=auth(admin), params=query).json()
    assert body["reference_date"] == today.isoformat()
    assert still_open in ids_of(body) and body["items"][0]["in_window"] is True
    summary = client.get(SUMMARY, headers=auth(admin), params=query).json()
    assert summary["reference_date"] == today.isoformat() and summary["active_in_window"] == 1
    assert summary["current_epi_week"]["epi_week"] == 47


def test_confirmed_from_in_the_future_is_422_with_a_clear_message(client, monkeypatch):
    from app import situation
    monkeypatch.setattr(situation, "argentina_today", lambda: date(2026, 11, 24))
    admin = add_user(client)
    response = client.get(CASES, headers=auth(admin), params={"confirmed_from": "2026-11-25"})
    assert response.status_code == 422
    assert response.json()["detail"] == "La fecha Desde no puede ser posterior a hoy"
    assert client.get(SUMMARY, headers=auth(admin), params={"confirmed_from": "2026-11-24"}).status_code == 200


def test_future_epi_week_collapses_to_today_instead_of_being_rejected(client, monkeypatch):
    from app import situation
    today = date(2026, 12, 1)  # SE48/2026: la SE50 pedida es futura
    monkeypatch.setattr(situation, "argentina_today", lambda: today)
    admin = add_user(client)
    body = client.get(CASES, headers=auth(admin), params={"epi_year": 2026, "epi_week": 50})
    assert body.status_code == 200 and body.json()["reference_date"] == today.isoformat()
    summary = client.get(SUMMARY, headers=auth(admin), params={"epi_year": 2026, "epi_week": 50}).json()
    assert summary["reference_date"] == today.isoformat() and summary["current_epi_week"]["epi_week"] == 48


def test_patch_after_the_verified_calendar_is_422_and_names_the_limit(client, monkeypatch):
    from app import situation_schemas
    monkeypatch.setattr(situation_schemas, "argentina_today", lambda: date(2027, 1, 5))
    admin = add_user(client)
    case_id = add_case(client, confirmed_on=date(2026, 12, 30))
    response = patch(client, admin, case_id, {"confirmed_on": "2027-01-03"})
    assert response.status_code == 422
    assert "02/01/2027" in response.json()["detail"] and "calendario oficial 2027" in response.json()["detail"]
    response = patch(client, admin, case_id, {"epi_year": 2027, "epi_week": 1})
    assert response.status_code == 422 and "02/01/2027" in response.json()["detail"]
    assert patch(client, admin, case_id, {"confirmed_on": "2026-12-31"}).status_code == 200  # dentro del calendario
