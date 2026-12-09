"""Situación actual: semanas epidemiológicas con casos y casos de un año. Datos ficticios; SQLite temporal."""

from datetime import date

from test_situation_cases import add_case
from test_prevention_content import add_user, auth


WEEKS = "/api/v1/admin/situation/weeks"
YEARS = "/api/v1/admin/situation/years/{year}/cases"
YEAR_ITEM_KEYS = {"id", "latitude", "longitude", "neighborhood", "confirmed_on", "epi_year", "epi_week", "origin", "is_fictitious"}


# ---------------------------------------------------------------- autorización y cabeceras

def test_both_routes_reject_missing_forged_and_non_admin_tokens_and_are_no_store(client):
    admin = add_user(client)
    viewer = add_user(client, email="viewer@example.test", role="user")
    add_case(client, confirmed_on=date(2026, 11, 22))
    for path in (WEEKS, YEARS.format(year=2026)):
        assert client.get(path).status_code == 401, path
        assert client.get(path, headers={"Authorization": "Bearer forged.token.value"}).status_code == 401, path
        assert client.get(path, headers=auth(viewer)).status_code == 403, path
        response = client.get(path, headers=auth(admin))
        assert response.status_code == 200, path
        assert response.headers["Cache-Control"] == "no-store", path


# ---------------------------------------------------------------- semanas con casos

def test_withdrawn_cases_are_not_counted_nor_listed(client):
    admin = add_user(client)
    add_case(client, confirmed_on=date(2026, 11, 22))
    withdrawn = add_case(client, confirmed_on=date(2026, 11, 22), status="retirado")
    weeks = client.get(WEEKS, headers=auth(admin)).json()["items"]
    assert weeks == [{"epi_year": 2026, "epi_week": 47, "start": "2026-11-22", "end": "2026-11-28", "cases": 1}]
    listed = client.get(YEARS.format(year=2026), headers=auth(admin)).json()
    assert withdrawn not in {item["id"] for item in listed["items"]}
    assert listed["total"] == 1


def test_epi_week_boundaries_follow_the_calendar_not_the_calendar_year(client):
    admin = add_user(client)
    add_case(client, confirmed_on=date(2023, 12, 31))  # SE1/2024
    add_case(client, confirmed_on=date(2025, 12, 28))  # SE53/2025
    items = client.get(WEEKS, headers=auth(admin)).json()["items"]
    assert [(i["epi_year"], i["epi_week"]) for i in items] == [(2025, 53), (2024, 1)]
    assert {(i["epi_year"], i["epi_week"], i["cases"]) for i in items} == {(2025, 53, 1), (2024, 1, 1)}
    assert client.get(YEARS.format(year=2024), headers=auth(admin)).json()["total"] == 1
    assert client.get(YEARS.format(year=2025), headers=auth(admin)).json()["total"] == 1


def test_weeks_are_ordered_descending_and_bounds_are_sunday_to_saturday(client):
    admin = add_user(client)
    add_case(client, confirmed_on=date(2026, 11, 22))
    add_case(client, confirmed_on=date(2026, 11, 23))
    add_case(client, confirmed_on=date(2026, 2, 1))
    add_case(client, confirmed_on=date(2025, 12, 28))
    items = client.get(WEEKS, headers=auth(admin)).json()["items"]
    assert [(i["epi_year"], i["epi_week"]) for i in items] == [(2026, 47), (2026, 5), (2025, 53)]
    assert [i["cases"] for i in items] == [2, 1, 1]
    for item in items:
        start, end = date.fromisoformat(item["start"]), date.fromisoformat(item["end"])
        assert start.weekday() == 6 and end.weekday() == 5  # domingo y sábado
        assert (end - start).days == 6
    assert items[0]["start"] == "2026-11-22" and items[0]["end"] == "2026-11-28"


def test_no_cases_returns_empty_items(client):
    admin = add_user(client)
    assert client.get(WEEKS, headers=auth(admin)).json() == {"items": []}


def test_sum_of_cases_per_week_matches_year_total(client):
    admin = add_user(client)
    dates = [date(2026, 1, 5), date(2026, 1, 6), date(2026, 3, 10), date(2026, 11, 22),
             date(2026, 11, 25), date(2025, 12, 28), date(2025, 6, 1)]
    for day in dates:
        add_case(client, confirmed_on=day)
    add_case(client, confirmed_on=date(2026, 3, 10), status="retirado")
    weeks = client.get(WEEKS, headers=auth(admin)).json()["items"]
    for year in (2025, 2026):
        expected = client.get(YEARS.format(year=year), headers=auth(admin)).json()["total"]
        assert sum(i["cases"] for i in weeks if i["epi_year"] == year) == expected


# ---------------------------------------------------------------- casos de un año

def test_year_cases_contract_keys_order_and_no_address(client):
    admin = add_user(client)
    older = add_case(client, confirmed_on=date(2026, 3, 10), address="Calle Ficticia 1")
    newer = add_case(client, confirmed_on=date(2026, 11, 22), address="Calle Ficticia 2")
    body = client.get(YEARS.format(year=2026), headers=auth(admin)).json()
    assert set(body) == {"epi_year", "total", "items"} and body["epi_year"] == 2026 and body["total"] == 2
    assert [item["id"] for item in body["items"]] == [newer, older]
    for item in body["items"]:
        assert set(item) == YEAR_ITEM_KEYS
        assert "address" not in item and "in_window" not in item and "window_ends_on" not in item
        assert item["neighborhood"] is None and item["is_fictitious"] is True


def test_year_cases_uses_epi_year_and_excludes_withdrawn(client):
    admin = add_user(client)
    kept = add_case(client, confirmed_on=date(2023, 12, 31))
    add_case(client, confirmed_on=date(2023, 12, 31), status="retirado")
    body = client.get(YEARS.format(year=2024), headers=auth(admin)).json()
    assert [item["id"] for item in body["items"]] == [kept]
    assert body["items"][0]["epi_year"] == 2024 and body["items"][0]["epi_week"] == 1


def test_valid_year_without_cases_returns_200_empty(client):
    admin = add_user(client)
    response = client.get(YEARS.format(year=2022), headers=auth(admin))
    assert response.status_code == 200
    assert response.json() == {"epi_year": 2022, "total": 0, "items": []}


def test_years_outside_the_calendar_return_422(client):
    admin = add_user(client)
    for year in (2019, 2027):
        response = client.get(YEARS.format(year=year), headers=auth(admin))
        assert response.status_code == 422, year
        assert "calendario" in response.json()["detail"] or "epidemiológico" in response.json()["detail"]
