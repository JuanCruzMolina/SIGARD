"""Semana epidemiológica argentina, calendario `ar-snvs-2020-2026-v1`.

Portado de `ml/src/sigard_ml/official/calendar_rules.py` (regla validada, ver docs/official-calendar.md).
No importa nada de ML: si el calendario cambia, se actualizan ambos a la vez con una nueva versión.

Semanas domingo–sábado. Sólo se admiten los años verificados 2020–2026; fuera de ese rango se rechaza
(no se extrapola). Ejemplos: 28/12/2025–03/01/2026 = SE53/2025; 04/01/2026 = SE1/2026.
"""

from datetime import date, timedelta


CALENDAR_VERSION = "ar-snvs-2020-2026-v1"

# (año epidemiológico, inicio de la SE1 (domingo), cantidad de semanas) según docs/official-calendar.md.
VERIFIED_YEARS = (
    (2020, date(2019, 12, 29), 53),
    (2021, date(2021, 1, 3), 52),
    (2022, date(2022, 1, 2), 52),
    (2023, date(2023, 1, 1), 52),
    (2024, date(2023, 12, 31), 52),
    (2025, date(2024, 12, 29), 53),
    (2026, date(2026, 1, 4), 52),
)


class EpiCalendarError(ValueError):
    """Fecha o semana epidemiológica fuera del calendario verificado."""


def _limit_text(value: date) -> str:
    return value.strftime("%d/%m/%Y")


def epi_week(value: date) -> tuple[int, int]:
    """(año epidemiológico, semana) que contiene la fecha."""
    if type(value) is not date:
        raise EpiCalendarError("Se requiere una fecha sin hora")
    for year, start, weeks in VERIFIED_YEARS:
        if start <= value < start + timedelta(weeks=weeks):
            return year, (value - start).days // 7 + 1
    if value > verified_until():
        raise EpiCalendarError(
            f"La fecha es posterior al calendario epidemiológico validado (hasta el {_limit_text(verified_until())}); "
            "falta incorporar el calendario oficial 2027"
        )
    raise EpiCalendarError(f"La fecha es anterior al calendario epidemiológico validado (desde el {_limit_text(VERIFIED_YEARS[0][1])})")


def epi_week_bounds(epi_year: int, epi_week_number: int) -> tuple[date, date]:
    """(inicio domingo, fin sábado) de la semana epidemiológica indicada."""
    if type(epi_year) is not int or type(epi_week_number) is not int:
        raise EpiCalendarError("Año o semana epidemiológica inválidos")
    for year, start, weeks in VERIFIED_YEARS:
        if year == epi_year:
            if not 1 <= epi_week_number <= weeks:
                raise EpiCalendarError(f"El año {epi_year} tiene {weeks} semanas epidemiológicas")
            first_day = start + timedelta(weeks=epi_week_number - 1)
            return first_day, first_day + timedelta(days=6)
    if epi_year > VERIFIED_YEARS[-1][0]:
        raise EpiCalendarError(
            f"El año epidemiológico {epi_year} es posterior al calendario validado (hasta el {_limit_text(verified_until())}); "
            "falta incorporar el calendario oficial 2027"
        )
    raise EpiCalendarError(f"El año epidemiológico {epi_year} es anterior al calendario validado (desde 2020)")


def verified_until() -> date:
    """Último día del calendario verificado (sábado de la última SE del último año verificado)."""
    _year, start, weeks = VERIFIED_YEARS[-1]
    return start + timedelta(weeks=weeks) - timedelta(days=1)
