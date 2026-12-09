"""Excel SISA ficticio para la Iteración C, con el formato real de SISA. Se genera en memoria con semilla fija.
Nunca se escribe en disco ni en el repo.

Formato: dos hojas. «Revision» tiene el encabezado en la fila 1 y sin valores de coordenadas. «Hoja 1» tiene un título
en la fila 1, el encabezado en la 2, una celda de encabezado vacía y la coordenada combinada «lat, lng» (o «lat; lng»).
La FIS es fecha (datetime) o texto, la SE es número (float) o texto y la clasificación es «CASO CONFIRMADO».

Todo es inventado: domicilios «Calle Ficticia N», identificadores «EVT-FICTICIO-NNNN», grupo «GRUPO-FICTICIO-ZZ» y
localidad «NOTAFICTICIAZZ» (columna no usada: su valor nunca debe llegar a la base). Las coordenadas caen dentro de los
barrios ficticios de test_situation_create.py. Las funciones de la fixture anterior conservan nombre y firma.
"""

import base64
import random
from datetime import date
from io import BytesIO

from openpyxl import Workbook

from app.epi_calendar import EpiCalendarError, epi_week


SEED = 20261201
TITLE = "Reporte SISA ficticio (datos inventados)"
REVISION_SHEET = "Revision"
MAIN_SHEET = "Hoja 1"
REVISION_HEADERS = [
    "Localidad Residencia", "Calle Domicilio", "Departamento Residencia", "Numero Domicilio", "Pais residencia",
    "Provincia residencia", "Id Evento caso", "Grupo etario diagnóstico", "GEORREFERENCIA",
    "Fecha de inicio de síntomas", "Semana Epi FIS", "Provincia viaje", "Sitio de adquisicion", "CLASIFICACION CASO",
    None, "geocod_estado", "geocod_direccion_normalizada", "geocod_calle_oficial", "geocod_calle_id",
    "geocod_metodo_resolucion", "geocod_proveedor", "geocod_precision", "geocod_confianza", "geocod_latitud",
    "geocod_longitud", "geocod_radio_censal", "geocod_fraccion_censal", "geocod_requiere_revision", "geocod_motivo",
    "Fila original", "Archivo de origen", "Motivo pendiente", "Qué confirmar",
]
MAIN_HEADERS = [
    "Localidad Residencia", "Calle Domicilio", "Numero Domicilio", "geocod_latitud_longitud", "Departamento Residencia",
    "Provincia residencia", "Id Evento caso", "Fecha de inicio de síntomas", "Semana Epi FIS", "CLASIFICACION CASO",
    None, "geocod_direccion_normalizada",
]
CALCULATED = "calculada"  # marcador: la SE se calcula con la fecha de la fila
CONFIRMED_LABEL = "CASO CONFIRMADO"
UNREAD_TOKEN = "NOTAFICTICIAZZ"  # Localidad Residencia: columna no usada
GROUP_TOKEN = "GRUPO-FICTICIO-ZZ"  # Grupo etario diagnóstico: identidad, nunca se lee
UNREAD_HEADER = "Localidad Residencia"

# Valores que no deben aparecer en la base, las respuestas, el CSV ni los logs.
EXISTING_CASE = {"latitude": -29.4001234, "longitude": -66.8501234, "confirmed_on": date(2026, 11, 8)}


def event_id(number: int) -> str:
    return f"EVT-FICTICIO-{number:04d}"


def _week(day, week):
    if week != CALCULATED:
        return week
    if day is None:
        return None
    try:
        return float(epi_week(day)[1])
    except EpiCalendarError:
        return None  # fuera del calendario verificado: la fila la rechaza la importación


def _main_row(index: int, *, day, coords, street=None, number=None, address=None, fis_value=None,
              week=CALCULATED, classification=CONFIRMED_LABEL) -> dict:
    """Fila de «Hoja 1». `index` es la posición de datos (0 = fila 3 de Excel)."""
    return {
        UNREAD_HEADER: UNREAD_TOKEN, "Calle Domicilio": street, "Numero Domicilio": number,
        "geocod_latitud_longitud": coords, "Departamento Residencia": "DEPARTAMENTO FICTICIO",
        "Provincia residencia": "PROVINCIA FICTICIA", "Id Evento caso": event_id(index + 1),
        "Fecha de inicio de síntomas": fis_value if fis_value is not None else day,
        "Semana Epi FIS": _week(day, week), "CLASIFICACION CASO": classification,
        "geocod_direccion_normalizada": address,
    }


def case_rows() -> list[dict]:
    """Filas de datos de «Hoja 1», en orden de archivo: 4 válidas, 2 duplicadas y 11 con error."""
    d = date
    return [
        # Válidas: coordenada combinada con coma; con «−» y «;»; FIS como texto; sin calle (domicilio completo).
        _main_row(0, day=d(2026, 10, 29), coords="-29.445123, -66.895123", street="Calle Ficticia", number=10.0),
        _main_row(1, day=d(2026, 11, 5), coords="−29.445; −66.875", street="Calle Ficticia", number=20.0),
        _main_row(2, day=d(2026, 11, 10), fis_value="10/11/2026", coords="-29.445, -66.855",
                  street="Calle Ficticia", number="30 bis"),
        _main_row(3, day=d(2026, 11, 12), coords="-29.446, -66.894", address="Calle Ficticia 40", week="s/d"),
        # Duplicada dentro del archivo: mismo punto redondeado y misma FIS que la fila 0.
        _main_row(4, day=d(2026, 10, 29), coords="-29.4451231, -66.8951231", street="Calle Ficticia", number=11.0),
        # Duplicada contra la base: mismo punto y FIS que EXISTING_CASE.
        _main_row(5, day=EXISTING_CASE["confirmed_on"], coords="-29.4001234, -66.8501234",
                  street="Calle Ficticia", number=60),
        # Sin coordenadas, con domicilio (la calle empieza con «=»: el CSV lo neutraliza).
        _main_row(6, day=d(2026, 11, 3), coords=None, street="=Calle Ficticia", number=70),
        # Sin coordenadas ni domicilio.
        _main_row(7, day=d(2026, 11, 3), coords=None),
        # FIS posterior a la fecha de la prueba.
        _main_row(8, day=d(2026, 12, 20), coords="-29.445, -66.865", street="Calle Ficticia", number=80),
        # Fuera de la ciudad.
        _main_row(9, day=d(2026, 11, 4), coords="-29.60, -66.85", street="Calle Ficticia", number=81),
        # FIS que no es fecha.
        _main_row(10, day=None, fis_value="31/02/2026", coords="-29.445, -66.865", street="Calle Ficticia",
                  number=82, week=None),
        # FIS antes del calendario verificado.
        _main_row(11, day=d(2019, 6, 1), coords="-29.445, -66.865", street="Calle Ficticia", number=83),
        # SE de la FIS incoherente (la FIS cae en la SE 46 de 2026).
        _main_row(12, day=d(2026, 11, 10), coords="-29.445, -66.865", street="Calle Ficticia", number=84, week=1.0),
        # DNI dentro del domicilio.
        _main_row(13, day=d(2026, 11, 10), coords="-29.445, -66.865", street="Calle Ficticia 12, DNI 99999950"),
        # Coordenada combinada no numérica.
        _main_row(14, day=d(2026, 11, 10), coords="abc; -66.86", street="Calle Ficticia", number=85),
        # Clasificación que no es caso confirmado.
        _main_row(15, day=d(2026, 11, 6), coords="-29.445, -66.865", street="Calle Ficticia", number=86,
                  classification="CASO DESCARTADO"),
        # Sin FIS.
        _main_row(16, day=None, coords="-29.445, -66.865", street="Calle Ficticia", number=87, week=None),
    ]


def _revision_rows() -> list[dict]:
    """Tres filas de «Revision»: con identidad buscable y sin ningún valor de coordenadas."""
    rows = []
    for index in range(3):
        day = date(2026, 11, 2 + index)
        rows.append({
            "Localidad Residencia": UNREAD_TOKEN, "Calle Domicilio": "Calle Ficticia", "Numero Domicilio": 5 + index,
            "Departamento Residencia": "DEPARTAMENTO FICTICIO", "Pais residencia": "PAIS FICTICIO",
            "Provincia residencia": "PROVINCIA FICTICIA", "Id Evento caso": event_id(101 + index),
            "Grupo etario diagnóstico": GROUP_TOKEN, "GEORREFERENCIA": None,
            "Fecha de inicio de síntomas": day, "Semana Epi FIS": _week(day, CALCULATED),
            "Provincia viaje": "PROVINCIA VIAJE FICTICIA", "Sitio de adquisicion": "SITIO FICTICIO",
            "CLASIFICACION CASO": CONFIRMED_LABEL, "geocod_direccion_normalizada": f"Calle Ficticia {5 + index}",
            "geocod_latitud": None, "geocod_longitud": None, "Qué confirmar": "REVISAR-FICTICIO",
        })
    return rows


# Identidad y datos que no deben llegar a la base ni a las respuestas.
IDENTITY_TOKENS = (
    *(event_id(number) for number in range(1, len(case_rows()) + 1)),
    *(event_id(number) for number in (101, 102, 103)),
    GROUP_TOKEN,
    UNREAD_TOKEN,
)

# Conteos esperados de «Hoja 1» completa (sin remapeo).
EXPECTED_COUNTS = {"rows_read": 17, "rows_valid": 4, "rows_error": 11, "rows_duplicate": 2}
# Motivo esperado por fila de Excel (la primera fila de datos de «Hoja 1» es la 3).
EXPECTED_REASONS = {
    7: "Repetida dentro del archivo",
    8: "Ya cargada en la base",
    9: "Sin coordenadas",
    10: "Sin coordenadas ni domicilio",
    11: "La fecha no puede ser futura",
    12: "Fuera de la ciudad",
    13: "Fecha de inicio de síntomas inválida",
    14: "La fecha es anterior al calendario epidemiológico validado (desde el 29/12/2019)",
    15: "La SE FIS no coincide con la fecha",
    16: "No incluyas DNI: el reporte debe ser anónimo",
    17: "Coordenadas inválidas",
    18: "No es un caso confirmado",
    19: "Sin fecha de inicio de síntomas ni de toma de muestra",
}


def _as_text(sheet) -> None:
    """openpyxl trata un texto que empieza con «=» como fórmula; aquí es texto literal (domicilio con «=»)."""
    for row in sheet.iter_rows():
        for cell in row:
            if isinstance(cell.value, str) and cell.value.startswith("="):
                cell.data_type = "s"


def _write(sheet, headers: list, rows: list[dict]) -> None:
    sheet.append(headers)
    for row in rows:
        sheet.append([row.get(header) if header is not None else None for header in headers])


def build_workbook(padding_rows: int = 0) -> bytes:
    """Libro completo con el formato real: «Revision» (sin coordenadas) y «Hoja 1» (con coordenadas combinadas).
    `padding_rows` agrega filas de relleno en «Hoja 1», sólo en la columna no usada (así no cuentan como filas leídas),
    para superar 1 MB sin datos."""
    workbook = Workbook()
    revision = workbook.active
    revision.title = REVISION_SHEET
    _write(revision, REVISION_HEADERS, _revision_rows())
    main = workbook.create_sheet(MAIN_SHEET)
    main.append([TITLE])
    _write(main, MAIN_HEADERS, case_rows())
    rng = random.Random(SEED)
    for _ in range(padding_rows):
        blob = base64.b64encode(rng.randbytes(22_500)).decode("ascii")  # 30 000 caracteres
        main.append([blob if header == UNREAD_HEADER else None for header in MAIN_HEADERS])
    for sheet in (revision, main):
        _as_text(sheet)
    stream = BytesIO()
    workbook.save(stream)
    workbook.close()
    return stream.getvalue()


def table_workbook(headers: list, rows: list[list]) -> bytes:
    """Planilla mínima con encabezados y filas dadas (para los casos de 422 y de precedencia)."""
    workbook = Workbook()
    sheet = workbook.active
    sheet.append(headers)
    for row in rows:
        sheet.append(row)
    _as_text(sheet)
    stream = BytesIO()
    workbook.save(stream)
    workbook.close()
    return stream.getvalue()
