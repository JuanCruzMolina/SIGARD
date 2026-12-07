"""Situación actual, Iteración B: carga manual de un caso y barrio sugerido. Datos ficticios; SQLite temporal."""

import json
from datetime import date

import pytest
from sqlalchemy import func, select

from app import situation
from app.geo_utils import geojson_value
from app.models import ConfirmedCase, ConfirmedCaseAudit, Neighborhood
from test_prevention_content import add_user, auth


BASE = "/api/v1/admin/situation"
CASES, LOCATE, SUMMARY = f"{BASE}/cases", f"{BASE}/neighborhoods/locate", f"{BASE}/summary"
TODAY = date(2026, 11, 24)  # martes de la SE47/2026 (22/11–28/11)
FICTITIOUS_EMAIL = "usuario@example.test"
# Tres barrios ficticios dentro de la ciudad (cuadrados separados) y un punto de prueba en cada uno.
SQUARES = {
    "barrio-alfa": ("Barrio Alfa ficticio", (-66.90, -29.45, -66.89, -29.44)),
    "barrio-beta": ("Barrio Beta ficticio", (-66.88, -29.45, -66.87, -29.44)),
    "barrio-gamma": ("Barrio Gamma ficticio", (-66.86, -29.45, -66.85, -29.44)),
}
CENTERS = {"barrio-alfa": (-29.445, -66.895), "barrio-beta": (-29.445, -66.875), "barrio-gamma": (-29.445, -66.855)}
OUTSIDE_ALL_BUT_CITY = (-29.40, -66.80)  # dentro de la ciudad, en ningún barrio
OUTSIDE_CITY = (-29.60, -66.85)


def session(client):
    return client.app.state.SessionLocal()


def square(west, south, east, north):
    return [[west, south], [east, south], [east, north], [west, north], [west, south]]


def add_neighborhoods(client):
    with session(client) as db:
        for code, (name, (west, south, east, north)) in SQUARES.items():
            geometry = {"type": "MultiPolygon", "coordinates": [[square(west, south, east, north)]]}
            db.add(Neighborhood(
                code=code, name=name, source="Fuente ficticia de prueba", source_version="test-1",
                geom=geojson_value(db, geometry), area_m2=1000.0, review_status="ok",
            ))
        db.commit()
        return {code: db.scalar(select(Neighborhood.id).where(Neighborhood.code == code)) for code in SQUARES}


def case_body(**overrides):
    latitude, longitude = CENTERS["barrio-alfa"]
    body = {
        "latitude": latitude, "longitude": longitude, "address": "Calle Ficticia 10",
        "confirmed_on": TODAY.isoformat(), "classification": "confirmado",
    }
    body.update(overrides)
    return {key: value for key, value in body.items() if value is not None}


def create(client, admin, **overrides):
    return client.post(CASES, headers=auth(admin), json=case_body(**overrides))


def case_count(client):
    with session(client) as db:
        return db.scalar(select(func.count()).select_from(ConfirmedCase))


def audits_for(client, case_id):
    with session(client) as db:
        rows = db.scalars(select(ConfirmedCaseAudit).where(ConfirmedCaseAudit.case_id == case_id)
                          .order_by(ConfirmedCaseAudit.id)).all()
        return [(row.action, row.actor_id, json.loads(row.changes_json) if row.changes_json else None) for row in rows]


def field_errors(response):
    """Mapa campo → mensaje de un 422 con un error por campo."""
    assert response.status_code == 422, response.text
    return {error["loc"][-1]: error["msg"] for error in response.json()["detail"]}


@pytest.fixture
def admin_and_today(client, monkeypatch):
    monkeypatch.setattr(situation, "argentina_today", lambda: TODAY)
    return add_user(client)


# ---------------------------------------------------------------- autorización

def test_create_and_locate_require_admin_token(client):
    admin = add_user(client)
    viewer = add_user(client, email=FICTITIOUS_EMAIL, role="user")
    forged = {"Authorization": "Bearer forged.token.value"}
    for method, path, body, params in (("POST", CASES, case_body(), None), ("GET", LOCATE, None, {"lat": -29.445, "lng": -66.895})):
        assert client.request(method, path, json=body, params=params).status_code == 401, (method, path)
        assert client.request(method, path, headers=forged, json=body, params=params).status_code == 401, (method, path)
        assert client.request(method, path, headers=auth(viewer), json=body, params=params).status_code == 403, (method, path)
        assert client.request(method, path, headers=auth(admin), json=body, params=params).status_code != 401, (method, path)


def test_create_and_locate_answer_no_store(client, admin_and_today):
    add_neighborhoods(client)
    response = create(client, admin_and_today)
    assert response.headers.get("cache-control") == "no-store"
    located = client.get(LOCATE, headers=auth(admin_and_today), params={"lat": -29.445, "lng": -66.895})
    assert located.headers.get("cache-control") == "no-store"


# ---------------------------------------------------------------- creación

def test_create_computes_epi_week_and_neighborhood_and_audits_the_actor(client, admin_and_today):
    ids = add_neighborhoods(client)
    response = create(client, admin_and_today)
    assert response.status_code == 201, response.text
    created = response.json()
    assert (created["epi_year"], created["epi_week"]) == (2026, 47)
    assert created["neighborhood"] == {"id": ids["barrio-alfa"], "name": "Barrio Alfa ficticio"}
    assert created["origin"] == "manual" and created["status"] == "activo" and created["is_fictitious"] is False
    assert created["classification"] == "confirmado" and created["batch_code"] is None
    assert created["symptoms_on"] is None and created["notified_on"] is None
    audits = audits_for(client, created["id"])
    assert len(audits) == 1
    action, actor_id, changes = audits[0]
    assert action == "create" and actor_id == admin_and_today.id
    assert changes["epi_week_source"] == "calculada"
    assert changes["to"]["confirmed_on"] == "2026-11-24" and changes["to"]["address"] == "Calle Ficticia 10"
    assert changes["to"]["neighborhood_id"] == ids["barrio-alfa"] and changes["to"]["status"] == "activo"
    assert "latitude" not in changes["to"] and "longitude" not in changes["to"]


def test_create_with_a_coherent_manual_epi_week_is_accepted_and_audited_as_manual(client, admin_and_today):
    add_neighborhoods(client)
    response = create(client, admin_and_today, epi_year=2026, epi_week=47, symptoms_on="2026-11-20", notified_on="2026-11-24")
    assert response.status_code == 201, response.text
    created = response.json()
    assert (created["epi_year"], created["epi_week"]) == (2026, 47)
    assert created["symptoms_on"] == "2026-11-20" and created["notified_on"] == "2026-11-24"
    assert audits_for(client, created["id"])[0][2]["epi_week_source"] == "manual"


def test_create_with_an_incoherent_epi_week_is_422_on_the_field(client, admin_and_today):
    response = create(client, admin_and_today, epi_year=2026, epi_week=46)
    assert field_errors(response) == {"epi_week": "La semana epidemiológica indicada no contiene la fecha de confirmación"}
    assert case_count(client) == 0


@pytest.mark.parametrize("pair, field", [({"epi_year": 2026}, "epi_week"), ({"epi_week": 47}, "epi_year")])
def test_epi_year_and_epi_week_must_come_together(client, admin_and_today, pair, field):
    errors = field_errors(create(client, admin_and_today, **pair))
    assert field in errors and "juntos" in errors[field]
    assert case_count(client) == 0


def test_epi_week_outside_the_verified_calendar_is_422(client, admin_and_today):
    errors = field_errors(create(client, admin_and_today, epi_year=2030, epi_week=1))
    assert "epi_year" in errors


def test_create_outside_the_city_is_422_on_latitude_and_longitude(client, admin_and_today):
    errors = field_errors(create(client, admin_and_today, latitude=OUTSIDE_CITY[0], longitude=OUTSIDE_CITY[1]))
    assert errors == {"latitude": "Fuera de la ciudad", "longitude": "Fuera de la ciudad"}
    assert case_count(client) == 0


def test_future_confirmation_date_is_422_on_confirmed_on(client, admin_and_today):
    errors = field_errors(create(client, admin_and_today, confirmed_on="2026-11-25"))
    assert errors == {"confirmed_on": "La fecha no puede ser futura"}


def test_symptoms_after_confirmation_is_422_on_symptoms_on(client, admin_and_today):
    errors = field_errors(create(client, admin_and_today, symptoms_on="2026-11-25"))
    assert errors == {"symptoms_on": "La fecha de síntomas no puede ser posterior a la confirmación"}


def test_future_notification_date_is_422_on_notified_on(client, admin_and_today):
    assert set(field_errors(create(client, admin_and_today, notified_on="2026-11-25"))) == {"notified_on"}


@pytest.mark.parametrize("address", [
    "Calle Ficticia 12345678",  # 8 dígitos: DNI
    "Calle Ficticia, tel 11 2345 6789",  # teléfono
    "Calle Ficticia 10 x@ejemplo.test",  # correo
    "   ",  # vacía tras limpiar
    "Calle Ficticia " + "x" * 150,  # más de 160 caracteres
])
def test_address_with_personal_data_or_wrong_size_is_422_on_address(client, admin_and_today, address):
    assert set(field_errors(create(client, admin_and_today, address=address))) == {"address"}
    assert case_count(client) == 0


@pytest.mark.parametrize("identity_field", [
    {"apellido": "Ficticio"}, {"nombre": "Ficticio"}, {"dni": "00000000"}, {"documento": "00000000"},
    {"telefono": "0000000000"}, {"fecha_nacimiento": "1990-01-01"}, {"is_fictitious": True}, {"origin": "excel_sisa"},
    {"campo_desconocido": 1},
])
def test_identity_or_unknown_fields_are_rejected_with_422(client, admin_and_today, identity_field):
    assert create(client, admin_and_today, **identity_field).status_code == 422
    assert case_count(client) == 0


def test_classification_other_than_confirmado_is_422(client, admin_and_today):
    assert create(client, admin_and_today, classification="probable").status_code == 422


def test_confirmed_on_beyond_the_verified_calendar_is_422_with_the_limit(client, admin_and_today, monkeypatch):
    monkeypatch.setattr(situation, "argentina_today", lambda: date(2027, 1, 5))
    errors = field_errors(create(client, admin_and_today, confirmed_on="2027-01-03"))
    assert set(errors) == {"confirmed_on"}
    assert "02/01/2027" in errors["confirmed_on"] and "calendario oficial 2027" in errors["confirmed_on"]


def test_unknown_neighborhood_is_422_on_neighborhood_id(client, admin_and_today):
    assert set(field_errors(create(client, admin_and_today, neighborhood_id=999_999))) == {"neighborhood_id"}


def test_neighborhood_sent_by_the_client_wins_over_the_suggestion(client, admin_and_today):
    ids = add_neighborhoods(client)
    response = create(client, admin_and_today, neighborhood_id=ids["barrio-gamma"])
    assert response.status_code == 201 and response.json()["neighborhood"]["id"] == ids["barrio-gamma"]


def test_point_outside_every_neighborhood_is_created_without_neighborhood(client, admin_and_today):
    add_neighborhoods(client)
    response = create(client, admin_and_today, latitude=OUTSIDE_ALL_BUT_CITY[0], longitude=OUTSIDE_ALL_BUT_CITY[1])
    assert response.status_code == 201, response.text
    assert response.json()["neighborhood"] is None


@pytest.mark.parametrize("name", list(CENTERS))
def test_suggested_neighborhood_is_the_polygon_that_contains_the_point(client, admin_and_today, name):
    ids = add_neighborhoods(client)
    latitude, longitude = CENTERS[name]
    response = create(client, admin_and_today, latitude=latitude, longitude=longitude)
    assert response.status_code == 201, response.text
    assert response.json()["neighborhood"]["id"] == ids[name]


# ---------------------------------------------------------------- barrio sugerido (locate)

@pytest.mark.parametrize("name", list(CENTERS))
def test_locate_returns_the_neighborhood_that_contains_the_point(client, admin_and_today, name):
    add_neighborhoods(client)
    latitude, longitude = CENTERS[name]
    body = client.get(LOCATE, headers=auth(admin_and_today), params={"lat": latitude, "lng": longitude}).json()
    assert body["inside_city"] is True
    assert body["neighborhood"]["code"] == name and body["neighborhood"]["review_status"] == "ok"
    assert set(body["neighborhood"]) == {"id", "code", "name", "review_status"}


def test_locate_inside_the_city_but_outside_every_neighborhood_is_null(client, admin_and_today):
    add_neighborhoods(client)
    body = client.get(LOCATE, headers=auth(admin_and_today),
                      params={"lat": OUTSIDE_ALL_BUT_CITY[0], "lng": OUTSIDE_ALL_BUT_CITY[1]}).json()
    assert body == {"neighborhood": None, "inside_city": True}


def test_locate_outside_the_city_is_200_with_inside_city_false(client, admin_and_today):
    add_neighborhoods(client)
    response = client.get(LOCATE, headers=auth(admin_and_today), params={"lat": OUTSIDE_CITY[0], "lng": OUTSIDE_CITY[1]})
    assert response.status_code == 200
    assert response.json() == {"neighborhood": None, "inside_city": False}


def test_locate_rejects_coordinates_outside_the_globe(client, admin_and_today):
    assert client.get(LOCATE, headers=auth(admin_and_today), params={"lat": 91, "lng": 0}).status_code == 422


# ---------------------------------------------------------------- reflejo en listados y resumen

def test_created_case_appears_in_the_list_and_the_summary_with_manual_origin(client, admin_and_today):
    add_neighborhoods(client)
    created = create(client, admin_and_today).json()

    listed = client.get(CASES, headers=auth(admin_and_today)).json()
    item = next(item for item in listed["items"] if item["id"] == created["id"])
    assert item["in_window"] is True and item["origin"] == "manual" and item["is_fictitious"] is False
    assert item["window_ends_on"] == "2026-12-04"

    detail = client.get(f"{CASES}/{created['id']}", headers=auth(admin_and_today))
    assert detail.status_code == 200 and detail.json()["address"] == "Calle Ficticia 10"

    summary = client.get(SUMMARY, headers=auth(admin_and_today)).json()
    assert summary["active_in_window"] == 1
    assert summary["neighborhoods_with_cases"] == 1
    assert summary["last_load"]["origin"] == "manual" and summary["last_load"]["rows"] is None


# ---------------------------------------------------------------- regresión del verificador (Iteración B)

@pytest.mark.parametrize("identity_field, value", [("dni", "00000017"), ("apellido", "Apellidoficticio"), ("telefono", "0000000099")])
def test_rejected_identity_values_are_not_echoed_nor_audited(client, admin_and_today, identity_field, value):
    response = create(client, admin_and_today, **{identity_field: value})
    assert response.status_code == 422
    assert value not in response.text and identity_field not in response.text
    with session(client) as db:
        assert db.scalar(select(func.count()).select_from(ConfirmedCaseAudit)) == 0


def test_personal_data_in_the_address_is_not_echoed_and_leaves_no_trace(client, admin_and_today):
    response = create(client, admin_and_today, address="Calle Ficticia 10, DNI 30111222")
    assert set(field_errors(response)) == {"address"}
    assert "30111222" not in response.text
    with session(client) as db:
        assert db.scalar(select(func.count()).select_from(ConfirmedCaseAudit)) == 0
    assert case_count(client) == 0


def test_last_verified_calendar_day_is_accepted(client, admin_and_today, monkeypatch):
    monkeypatch.setattr(situation, "argentina_today", lambda: date(2027, 1, 5))
    response = create(client, admin_and_today, confirmed_on="2027-01-02")
    assert response.status_code == 201, response.text
    assert response.json()["epi_year"] == 2026


def test_symptoms_on_the_confirmation_day_is_accepted(client, admin_and_today):
    response = create(client, admin_and_today, symptoms_on=TODAY.isoformat())
    assert response.status_code == 201, response.text


def test_confirmation_today_in_argentina_is_accepted(client, admin_and_today):
    assert create(client, admin_and_today, confirmed_on=TODAY.isoformat()).status_code == 201


@pytest.mark.parametrize("params", [{"lat": -29.445}, {"lng": -66.895}, {"lat": "x", "lng": -66.895}])
def test_locate_requires_both_numeric_coordinates(client, admin_and_today, params):
    assert client.get(LOCATE, headers=auth(admin_and_today), params=params).status_code == 422


def test_outside_city_with_a_sent_neighborhood_is_still_422_and_not_saved(client, admin_and_today):
    ids = add_neighborhoods(client)
    errors = field_errors(create(client, admin_and_today, latitude=OUTSIDE_CITY[0], longitude=OUTSIDE_CITY[1],
                                 neighborhood_id=ids["barrio-alfa"]))
    assert set(errors) == {"latitude", "longitude"}
    assert case_count(client) == 0
