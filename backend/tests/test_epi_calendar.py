"""Calendario epidemiológico del backend (ar-snvs-2020-2026-v1): límites anuales y ida-vuelta. Fechas ficticias."""

from datetime import date, timedelta

import pytest

from app.epi_calendar import EpiCalendarError, epi_week, epi_week_bounds


# Límites documentados en docs/official-calendar.md (domingo–sábado).
@pytest.mark.parametrize("value, expected", [
    (date(2019, 12, 29), (2020, 1)),   # SE1/2020 empieza el 29/12/2019
    (date(2020, 1, 4), (2020, 1)),
    (date(2020, 1, 5), (2020, 2)),
    (date(2020, 12, 27), (2020, 53)),  # 2020 tiene 53 semanas
    (date(2021, 1, 2), (2020, 53)),
    (date(2021, 1, 3), (2021, 1)),
    (date(2021, 12, 26), (2021, 52)),
    (date(2022, 1, 1), (2021, 52)),
    (date(2022, 1, 2), (2022, 1)),
    (date(2022, 12, 31), (2022, 52)),
    (date(2023, 1, 1), (2023, 1)),
    (date(2023, 12, 30), (2023, 52)),
    (date(2023, 12, 31), (2024, 1)),
    (date(2024, 12, 28), (2024, 52)),
    (date(2024, 12, 29), (2025, 1)),
    (date(2025, 12, 27), (2025, 52)),
    (date(2025, 12, 28), (2025, 53)),  # 28/12/2025 = SE53/2025
    (date(2026, 1, 3), (2025, 53)),    # 03/01/2026 sigue en SE53/2025
    (date(2026, 1, 4), (2026, 1)),     # 04/01/2026 = SE1/2026
    (date(2026, 1, 10), (2026, 1)),
    (date(2026, 1, 11), (2026, 2)),
    (date(2026, 11, 22), (2026, 47)),
    (date(2026, 12, 27), (2026, 52)),
    (date(2027, 1, 2), (2026, 52)),
])
def test_epi_week_matches_the_validated_calendar(value, expected):
    assert epi_week(value) == expected


@pytest.mark.parametrize("value", [date(2019, 12, 28), date(2027, 1, 3)])
def test_dates_outside_the_verified_years_are_rejected(value):
    with pytest.raises(EpiCalendarError):
        epi_week(value)


def test_datetime_is_rejected_because_the_calendar_works_with_days():
    from datetime import datetime

    with pytest.raises(EpiCalendarError):
        epi_week(datetime(2026, 1, 4, 12, 0))


@pytest.mark.parametrize("year, number, bounds", [
    (2020, 1, (date(2019, 12, 29), date(2020, 1, 4))),
    (2020, 53, (date(2020, 12, 27), date(2021, 1, 2))),
    (2025, 53, (date(2025, 12, 28), date(2026, 1, 3))),
    (2026, 1, (date(2026, 1, 4), date(2026, 1, 10))),
    (2026, 52, (date(2026, 12, 27), date(2027, 1, 2))),
])
def test_bounds_are_sunday_to_saturday(year, number, bounds):
    assert epi_week_bounds(year, number) == bounds


@pytest.mark.parametrize("year, weeks", [(2020, 53), (2021, 52), (2022, 52), (2023, 52), (2024, 52), (2025, 53), (2026, 52)])
def test_week_count_per_year_is_the_verified_one(year, weeks):
    epi_week_bounds(year, weeks)
    with pytest.raises(EpiCalendarError):
        epi_week_bounds(year, weeks + 1)


@pytest.mark.parametrize("year, number", [(2021, 53), (2026, 53), (2019, 1), (2027, 1), (2025, 0)])
def test_invalid_years_and_weeks_are_rejected(year, number):
    with pytest.raises(EpiCalendarError):
        epi_week_bounds(year, number)


def test_round_trip_for_every_date_of_2020_to_2026():
    day = date(2019, 12, 29)  # SE1/2020 empieza aquí; el último día es el sábado de SE52/2026
    while day <= date(2027, 1, 2):
        year, number = epi_week(day)
        start, end = epi_week_bounds(year, number)
        assert start <= day <= end
        assert start.weekday() == 6 and (end - start).days == 6
        assert epi_week(start) == epi_week(end) == (year, number)
        day += timedelta(days=1)


def test_consecutive_years_are_contiguous():
    for year in range(2020, 2026):
        last_week = epi_week_bounds(year, 53 if year in (2020, 2025) else 52)
        assert epi_week_bounds(year + 1, 1)[0] == last_week[1] + timedelta(days=1)
