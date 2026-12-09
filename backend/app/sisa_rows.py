"""Filas de una carga SISA (Iteración C): normalización de celdas, validación y duplicadas.

Cada celda de una columna de caso se guarda ya normalizada y sin identidad: {"v": valor o null, "bad": motivo o null}.
Así un remapeo revalida sin volver al archivo. Una celda con un dato que no sirve queda con v=null y un motivo fijo
que no repite el valor. El mismo código valida la carga, el remapeo y la confirmación.

Fecha de referencia: la FIS (fecha de inicio de síntomas), por decisión del responsable del 01/12/2026; `confirmed_on`
y `symptoms_on` del caso son ambos la FIS. Si la FIS de una fila está vacía o es un relleno conocido (como «Sin dato»,
«S/D» o «-»), se usa la fecha de toma de muestra (decisión del 09/12/2026): `confirmed_on` es la muestra y
`symptoms_on` queda vacío, sin inventar una FIS.
"""

import math
import re
from datetime import date, datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import situation
from .models import CaseImportRow, ConfirmedCase
from .schemas import clean_anonymous_text
from .situation_schemas import ADDRESS_MAX_LENGTH
from .sisa_columns import CASE_FIELDS, normalize_header


VALID, ERROR, DUPLICATE = "valida", "error", "duplicada"
USED, AVAILABLE = "usada", "disponible"
COORDINATE_DECIMALS = 5
NUMBER_MAX_LENGTH = 10
NUMBER_PATTERN = re.compile(r"[^\W_][\w ./-]*")  # «123», «123 B», «S/N»
DATE_FORMATS = ("%d/%m/%Y", "%Y-%m-%d", "%d-%m-%Y")
CONFIRMED = "confirmado"
CONFIRMED_LABELS = ("caso confirmado", "confirmado")  # normalize_header de los valores aceptados
# normalize_header de los rellenos de fecha que equivalen a «sin dato» (cubre «-», «*Sin dato*» y «S/D»).
DATE_FILLERS = ("", "sin dato", "sin datos", "s d", "sd", "no informado")
SOURCE_FIS, SOURCE_SAMPLE = "fis", "muestra"

COORDINATES_INVALID = "Coordenadas inválidas"
COORDINATES_NOT_NUMERIC = "Coordenadas no numéricas"
NO_COORDINATES = "Sin coordenadas"
NO_LOCATION = "Sin coordenadas ni domicilio"
NO_ADDRESS = "Sin domicilio"
NUMBER_INVALID = f"Número de domicilio no válido: hasta {NUMBER_MAX_LENGTH} caracteres, como «123», «123 B» o «S/N»"
FIS_INVALID = "Fecha de inicio de síntomas inválida"
SAMPLE_INVALID = "Fecha de toma de muestra inválida"
DATE_MISSING = "Sin fecha de inicio de síntomas ni de toma de muestra"
EPI_WEEK_MISMATCH = "La SE FIS no coincide con la fecha"
SAMPLE_WEEK_MISMATCH = "La SE de muestra no coincide con la fecha"
NOT_CONFIRMED = "No es un caso confirmado"
CLASSIFICATION_MISSING = "Sin clasificación"


def _blank(value) -> bool:
    return value is None or (isinstance(value, str) and not value.strip())


def _bad(message: str) -> dict:
    return {"v": None, "bad": message}


def _present(cell: dict | None) -> bool:
    return cell is not None and (cell["v"] is not None or cell["bad"] is not None)


def _value(cell: dict | None):
    return None if cell is None else cell["v"]


def _bad_of(cell: dict | None) -> str | None:
    return None if cell is None else cell["bad"]


def _as_float(value) -> float | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return float(value) if math.isfinite(value) else None
    if isinstance(value, str):
        try:
            number = float(value.strip().replace("−", "-").replace(",", "."))
        except ValueError:
            return None
        return number if math.isfinite(number) else None
    return None


def _as_int(value) -> int | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, float) and value.is_integer():
        return int(value)
    if isinstance(value, str) and value.strip().isdigit():
        return int(value.strip())
    return None


def _as_date(value) -> date | None:
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    if isinstance(value, str):
        for pattern in DATE_FORMATS:
            try:
                return datetime.strptime(value.strip(), pattern).date()
            except ValueError:
                continue
    return None


def _text_cell(value) -> dict:
    """Domicilio o calle: texto limpio y de hasta ADDRESS_MAX_LENGTH caracteres."""
    try:
        cleaned = clean_anonymous_text(value if isinstance(value, str) else str(value)) or ""
    except ValueError as error:
        return _bad(str(error))
    if not cleaned:
        return {"v": None, "bad": None}
    if len(cleaned) > ADDRESS_MAX_LENGTH:
        return _bad(f"La dirección admite hasta {ADDRESS_MAX_LENGTH} caracteres")
    return {"v": cleaned, "bad": None}


def _coordinates_cell(value) -> dict:
    """«lat, lng» o «lat; lng», con «−» o «-» como signo. Con «;» la coma es decimal."""
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return _bad(COORDINATES_INVALID)
    text = str(value).replace("−", "-").strip()
    parts = [part.strip() for part in text.split(";" if ";" in text else ",")]
    if len(parts) != 2:
        return _bad(COORDINATES_INVALID)
    latitude, longitude = _as_float(parts[0]), _as_float(parts[1])
    if latitude is None or longitude is None:
        return _bad(COORDINATES_INVALID)
    return {"v": [latitude, longitude], "bad": None}


def _street_number_cell(value) -> dict:
    """Número de calle: hasta NUMBER_MAX_LENGTH caracteres alfanuméricos y sin datos personales. Lo que no cumple no
    se guarda: queda sólo el motivo, sin el valor crudo (un teléfono o un DNI en esta columna nunca llega a staging)."""
    if isinstance(value, bool):
        return _bad(NUMBER_INVALID)
    if isinstance(value, float) and value.is_integer():
        value = int(value)
    try:
        cleaned = clean_anonymous_text(str(value)) or ""
    except ValueError as error:
        return _bad(str(error))
    if not cleaned:
        return {"v": None, "bad": None}
    if len(cleaned) > NUMBER_MAX_LENGTH or not NUMBER_PATTERN.fullmatch(cleaned):
        return _bad(NUMBER_INVALID)
    return {"v": cleaned, "bad": None}


def _date_cell(value, invalid: str) -> dict:
    """Fecha ISO; un relleno conocido es «sin dato» (v=null, sin motivo); otro texto que no es fecha da `invalid`."""
    day = _as_date(value)
    if day is not None:
        return {"v": day.isoformat(), "bad": None}
    if isinstance(value, str) and normalize_header(value) in DATE_FILLERS:
        return {"v": None, "bad": None}
    return _bad(invalid)


def _classification_cell(value) -> dict:
    if normalize_header(value) in CONFIRMED_LABELS:
        return {"v": CONFIRMED, "bad": None}
    return _bad(NOT_CONFIRMED)


def normalize_cell(field: str, value) -> dict:
    """Valor normalizado de una celda de un campo del caso. Los valores crudos no se guardan."""
    if _blank(value):
        return {"v": None, "bad": None}
    if field in ("latitude", "longitude"):
        number = _as_float(value)
        return _bad(COORDINATES_NOT_NUMERIC) if number is None else {"v": number, "bad": None}
    if field == "coordinates":
        return _coordinates_cell(value)
    if field in ("street", "address"):
        return _text_cell(value)
    if field == "street_number":
        return _street_number_cell(value)
    if field == "symptoms_on":
        return _date_cell(value, FIS_INVALID)
    if field == "sampled_on":
        return _date_cell(value, SAMPLE_INVALID)
    if field in ("epi_week_fis", "epi_week_sample"):
        # Un texto no numérico se ignora (sin error): la SE se calcula con la fecha.
        return {"v": _as_int(value), "bad": None}
    if field == "classification":
        return _classification_cell(value)
    raise ValueError(f"Campo SISA desconocido: {field}")


def providers_of(mapping: list[dict]) -> dict[str, int]:
    """Columna que provee cada campo del caso (sólo las columnas en uso)."""
    return {entry["target"]: entry["column"] for entry in mapping if entry["status"] == USED}


def _cells_for(cells: dict, providers: dict[str, int]) -> dict[str, dict | None]:
    return {field: cells.get(str(providers[field])) if field in providers else None for field in CASE_FIELDS}


def _location(by_field: dict) -> tuple[tuple[float, float] | None, str | None]:
    """((lat, lng), None) o (None, motivo). Con (None, None) la fila no trae coordenadas.
    Separadas si la fila trae latitud y longitud; si no, la columna combinada."""
    latitude, longitude, combined = by_field["latitude"], by_field["longitude"], by_field["coordinates"]
    if _present(latitude) and _present(longitude):
        bad = _bad_of(latitude) or _bad_of(longitude)
        if bad:
            return None, bad
        return (_value(latitude), _value(longitude)), None
    if _present(combined):
        if combined["bad"]:
            return None, combined["bad"]
        return tuple(combined["v"]), None
    return None, _bad_of(latitude) or _bad_of(longitude)


def _address(by_field: dict) -> tuple[str | None, str | None]:
    """(domicilio, motivo). Calle y número se concatenan; si no hay calle, vale el domicilio completo."""
    street, number, address = by_field["street"], by_field["street_number"], by_field["address"]
    if _present(street):
        if street["bad"]:
            return None, street["bad"]
        if _bad_of(number):
            return None, _bad_of(number)
        text = " ".join(part for part in (_value(street), _value(number)) if part)
    else:
        if _bad_of(address):
            return None, _bad_of(address)
        text = _value(address)
    if not text:
        return None, None
    try:
        cleaned = clean_anonymous_text(text) or ""
    except ValueError as error:
        return None, str(error)
    if len(cleaned) > ADDRESS_MAX_LENGTH:
        return None, f"La dirección admite hasta {ADDRESS_MAX_LENGTH} caracteres"
    return cleaned, None


def _reference(by_field: dict) -> tuple[str | None, str | None, str | None]:
    """(fecha ISO, origen, motivo) de la fecha de referencia de una fila.
    Una FIS con dato que no sirve no tiene respaldo; la muestra sólo entra si la FIS no trae valor."""
    fis, sample = by_field["symptoms_on"], by_field["sampled_on"]
    if _bad_of(fis):
        return None, None, _bad_of(fis)
    if _value(fis) is not None:
        return _value(fis), SOURCE_FIS, None
    if _bad_of(sample):
        return None, None, _bad_of(sample)
    if _value(sample) is not None:
        return _value(sample), SOURCE_SAMPLE, None
    return None, None, None


def evaluate(db: Session, cells: dict, providers: dict[str, int], today: date) -> tuple[str, str | None, dict | None]:
    """Estado, motivo y datos del caso de una fila. Sin efectos en la base."""
    by_field = _cells_for(cells, providers)
    address, problem = _address(by_field)
    if problem:
        return ERROR, problem, None
    location, problem = _location(by_field)
    if location is None:
        if problem:
            return ERROR, problem, None
        return ERROR, (NO_COORDINATES if address else NO_LOCATION), None
    if address is None:
        return ERROR, NO_ADDRESS, None
    reference, source, problem = _reference(by_field)
    if problem:
        return ERROR, problem, None
    if reference is None:
        return ERROR, DATE_MISSING, None
    classification = by_field["classification"]  # sin columna, se asume confirmado
    if _bad_of(classification):
        return ERROR, _bad_of(classification), None
    if classification is not None and _value(classification) is None:
        return ERROR, CLASSIFICATION_MISSING, None
    day = date.fromisoformat(reference)
    errors, facts = situation.case_rules(
        db, latitude=location[0], longitude=location[1], address=address,
        confirmed_on=day, symptoms_on=day if source == SOURCE_FIS else None, notified_on=None, epi_year=None, epi_week=None,
        neighborhood_id=None, today=today,
    )
    if errors:
        return ERROR, errors[0][1], None
    from_fis = source == SOURCE_FIS
    reported = _value(by_field["epi_week_fis" if from_fis else "epi_week_sample"])
    if reported is not None and reported != facts["epi_week"]:
        return ERROR, (EPI_WEEK_MISMATCH if from_fis else SAMPLE_WEEK_MISMATCH), None
    facts["reference_source"] = source  # no se guarda en confirmed_cases
    return VALID, None, facts


def _dedup_key(facts: dict) -> tuple:
    return (round(facts["latitude"], COORDINATE_DECIMALS), round(facts["longitude"], COORDINATE_DECIMALS), facts["confirmed_on"])


def existing_keys(db: Session) -> set:
    """Clave de duplicada (punto redondeado a 5 decimales y fecha) de los casos activos: un caso retirado
    (p. ej. de una carga borrada) no cuenta, así el archivo se puede volver a subir."""
    rows = db.execute(
        select(ConfirmedCase.latitude, ConfirmedCase.longitude, ConfirmedCase.confirmed_on).where(ConfirmedCase.status == "activo")
    ).all()
    return {(round(latitude, COORDINATE_DECIMALS), round(longitude, COORDINATE_DECIMALS), day) for latitude, longitude, day in rows}


def classify(db: Session, rows: list[CaseImportRow], providers: dict[str, int], today: date, existing: set) -> list[tuple[CaseImportRow, dict]]:
    """Asigna estado, motivo y barrio a cada fila, en orden de archivo. Devuelve las válidas con sus datos."""
    seen: set = set()
    valid = []
    for row in sorted(rows, key=lambda item: item.source_row):
        status, reason, facts = evaluate(db, row.cells_json, providers, today)
        if status == VALID:
            key = _dedup_key(facts)
            if key in existing:
                status, reason = DUPLICATE, "Ya cargada en la base"
            elif key in seen:
                status, reason = DUPLICATE, "Repetida dentro del archivo"
            else:
                seen.add(key)
                valid.append((row, facts))
        row.status, row.reason = status, reason
        row.neighborhood_id = facts["neighborhood_id"] if status == VALID else None
    return valid


def reference_source_of(row: CaseImportRow, providers: dict[str, int]) -> str | None:
    """Origen («fis» o «muestra») de la fecha de referencia de una fila del staging, o None si no tiene."""
    return _reference(_cells_for(row.cells_json, providers))[1]


def row_view(row: CaseImportRow, providers: dict[str, int], neighborhood_names: dict[int, str]) -> dict:
    """Vista de una fila para la pantalla: sólo campos del caso, nunca columnas de identidad.
    `symptoms_on` es la FIS o null; `reference_date` y `reference_source` son la fecha usada y su origen."""
    by_field = _cells_for(row.cells_json, providers)
    location, _problem = _location(by_field)
    address, _problem = _address(by_field)
    reference, source, _problem = _reference(by_field)
    neighborhood = None
    if row.neighborhood_id in neighborhood_names:
        neighborhood = {"id": row.neighborhood_id, "name": neighborhood_names[row.neighborhood_id]}
    return {
        "source_row": row.source_row, "status": row.status, "reason": row.reason,
        "latitude": location[0] if location else None, "longitude": location[1] if location else None,
        "address": address, "symptoms_on": _value(by_field["symptoms_on"]), "neighborhood": neighborhood,
        "reference_date": reference, "reference_source": source,
    }
