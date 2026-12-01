"""Excel SISA en memoria (Iteración C): recepción del archivo, elección de hoja, encabezado y plantilla.

Nunca escribe en disco. El cuerpo multipart se parsea en memoria con python-multipart y el libro se abre desde un
BytesIO. No se usa `UploadFile` de Starlette: en 0.38 vuelca a disco cualquier parte de archivo mayor de 1 MB.
Sólo se leen las celdas de columnas de caso; las de identidad y las no usadas no se leen.
"""

from dataclasses import dataclass
from io import BytesIO
import re

from fastapi import Request
from openpyxl import Workbook, load_workbook
from python_multipart.multipart import MultipartParser, parse_options_header

from .sisa_columns import (
    CASE, COORDINATE_FIELDS, HEADER_SCAN_ROWS, IDENTITY, MIN_HEADER_MATCHES, TEMPLATE_HEADERS, identify,
)


MAX_FILE_BYTES = 10 * 1024 * 1024
# Margen para los encabezados multipart: el límite del archivo se aplica sobre la parte del archivo.
MULTIPART_OVERHEAD_BYTES = 64 * 1024
XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
ACCEPTED_MIME = {XLSX_MIME, "application/octet-stream", "application/zip", "application/x-zip-compressed"}
ZIP_SIGNATURE = b"PK\x03\x04"
SIZE_MESSAGE = "El archivo supera 10 MB; dividilo en archivos más chicos."
# Filas de datos (con algún valor de columna de caso) de la hoja elegida. Un .xlsx comprimido puede traer millones.
MAX_DATA_ROWS = 20_000
ROWS_MESSAGE = "El archivo supera 20.000 filas; dividilo en partes."
CORRUPT_MESSAGE = "No se pudo leer el archivo: no es un .xlsx válido o está dañado."
NO_SHEET_MESSAGE = "No existe la hoja indicada en el archivo."
NO_HEADER_MESSAGE = f"No se reconoce el encabezado SISA en las primeras {HEADER_SCAN_ROWS} filas de ninguna hoja."
TEMPLATE_NAME = "sigard-plantilla-sisa.xlsx"


class ImportFileError(ValueError):
    """Motivo de rechazo del archivo. Mensaje fijo: nunca incluye valores del archivo."""


@dataclass(frozen=True)
class UploadedFile:
    name: str
    data: bytes
    sheet: str | None = None  # hoja pedida en el campo `sheet`; None = elegir automáticamente


@dataclass(frozen=True)
class Column:
    column: int        # índice 1-based en la hoja
    kind: str | None   # CASE, IDENTITY o IGNORED; None si el encabezado no es un alias conocido
    name: str | None   # campo del caso o nombre canónico
    source: str        # nombre canónico (identidad) o encabezado tal como viene (máximo 60 caracteres)


@dataclass(frozen=True)
class SheetSummary:
    name: str
    recognized: bool       # el encabezado SISA se reconoce
    has_coordinates: bool  # además, alguna fila trae un valor en una columna de coordenadas


@dataclass(frozen=True)
class SheetData:
    name: str
    header_row: int
    columns: tuple[Column, ...]
    # (fila de Excel, {columna de caso: valor crudo}); las columnas de identidad no aparecen aquí.
    rows: tuple[tuple[int, dict[int, object]], ...]


@dataclass(frozen=True)
class _Inspected:
    sheet: object
    summary: SheetSummary
    header_row: int | None
    columns: tuple[Column, ...]


def safe_file_name(name: str) -> str:
    """Nombre sin rutas ni caracteres raros, para mostrar y guardar en el lote."""
    base = re.split(r"[\\/]", name)[-1]
    cleaned = re.sub(r"[^A-Za-z0-9 ._()\-]", "_", base).strip(" .")[:120]
    return cleaned or "archivo.xlsx"


class _PartCollector:
    """Callbacks de python-multipart: reúnen cada parte (encabezados y datos) en memoria."""

    def __init__(self) -> None:
        self.parts: list[tuple[dict[bytes, bytes], bytes]] = []
        self._reset()

    def _reset(self) -> None:
        self._headers: dict[bytes, bytes] = {}
        self._field = bytearray()
        self._value = bytearray()
        self._data = bytearray()

    def on_part_begin(self) -> None:
        self._reset()

    def on_header_field(self, data: bytes, start: int, end: int) -> None:
        self._field += data[start:end]

    def on_header_value(self, data: bytes, start: int, end: int) -> None:
        self._value += data[start:end]

    def on_header_end(self) -> None:
        self._headers[bytes(self._field).lower()] = bytes(self._value)
        self._field = bytearray()
        self._value = bytearray()

    def on_headers_finished(self) -> None:
        pass

    def on_part_data(self, data: bytes, start: int, end: int) -> None:
        self._data += data[start:end]

    def on_part_end(self) -> None:
        self.parts.append((self._headers, bytes(self._data)))


async def read_upload(request: Request) -> UploadedFile:
    """Lee los campos `file` y `sheet` del formulario multipart en memoria y valida el archivo."""
    mime, options = parse_options_header(request.headers.get("content-type", "").encode("latin-1"))
    if mime.lower() != b"multipart/form-data" or b"boundary" not in options:
        raise ImportFileError("Enviá el archivo como formulario multipart, en el campo «file».")
    body = bytearray()
    async for chunk in request.stream():
        body += chunk
        if len(body) > MAX_FILE_BYTES + MULTIPART_OVERHEAD_BYTES:
            raise ImportFileError(SIZE_MESSAGE)
    collector = _PartCollector()
    parser = MultipartParser(options[b"boundary"], {
        "on_part_begin": collector.on_part_begin,
        "on_header_field": collector.on_header_field,
        "on_header_value": collector.on_header_value,
        "on_header_end": collector.on_header_end,
        "on_headers_finished": collector.on_headers_finished,
        "on_part_data": collector.on_part_data,
        "on_part_end": collector.on_part_end,
    })
    try:
        parser.write(bytes(body))
        parser.finalize()
    except Exception:
        raise ImportFileError("El formulario multipart está mal formado.") from None
    upload, sheet = None, None
    for headers, data in collector.parts:
        _, params = parse_options_header(headers.get(b"content-disposition", b""))
        if params.get(b"name") == b"file" and b"filename" in params and upload is None:
            name = params[b"filename"].decode("utf-8", "replace")
            content_type = headers.get(b"content-type", b"").decode("latin-1")
            upload = _checked(name, content_type, data)
        elif params.get(b"name") == b"sheet" and b"filename" not in params:
            sheet = data.decode("utf-8", "replace").strip() or None
    if upload is None:
        raise ImportFileError("Falta el archivo: enviá un .xlsx en el campo «file».")
    return UploadedFile(upload.name, upload.data, sheet)


def _checked(name: str, content_type: str, data: bytes) -> UploadedFile:
    if not name.lower().endswith(".xlsx"):
        raise ImportFileError("Formato no admitido: subí un archivo .xlsx.")
    if content_type.split(";")[0].strip().lower() not in ACCEPTED_MIME:
        raise ImportFileError("Tipo de archivo no admitido: se espera un .xlsx.")
    if not data:
        raise ImportFileError("El archivo está vacío.")
    if len(data) > MAX_FILE_BYTES:
        raise ImportFileError(SIZE_MESSAGE)
    if not data.startswith(ZIP_SIGNATURE):
        raise ImportFileError("El archivo no es un .xlsx válido.")
    return UploadedFile(safe_file_name(name), data)


def _is_blank(value) -> bool:
    return value is None or (isinstance(value, str) and not value.strip())


def _find_header(sheet) -> tuple[int, tuple] | None:
    for number, values in enumerate(sheet.iter_rows(max_row=HEADER_SCAN_ROWS, values_only=True), start=1):
        recognized = {identify(value) for value in values} - {None}
        if len(recognized) >= MIN_HEADER_MATCHES:
            return number, tuple(values)
    return None


def describe_columns(values: tuple) -> list[Column]:
    """Una entrada por columna con encabezado. Las celdas de encabezado vacías se saltean."""
    columns = []
    for index, value in enumerate(values, start=1):
        if _is_blank(value):
            continue
        header = str(value).strip()[:60]
        found = identify(value)
        if found is None:
            columns.append(Column(index, None, None, header))
        else:
            kind, name = found
            columns.append(Column(index, kind, name, name if kind == IDENTITY else header))
    return columns


def _has_coordinate_headers(columns) -> bool:
    return any(column.kind == CASE and column.name in COORDINATE_FIELDS for column in columns)


def _has_coordinate_values(sheet, header_row: int, columns) -> bool:
    """Sólo mira si hay celdas no vacías en las columnas de coordenadas; nunca devuelve sus valores."""
    indexes = [column.column for column in columns if column.kind == CASE and column.name in COORDINATE_FIELDS]
    for values in sheet.iter_rows(min_row=header_row + 1, values_only=True):
        if any(index - 1 < len(values) and not _is_blank(values[index - 1]) for index in indexes):
            return True
    return False


def _inspect(sheet) -> _Inspected:
    found = _find_header(sheet)
    if found is None:
        return _Inspected(sheet, SheetSummary(sheet.title, False, False), None, ())
    header_row, values = found
    columns = tuple(describe_columns(values))
    has_values = _has_coordinate_headers(columns) and _has_coordinate_values(sheet, header_row, columns)
    return _Inspected(sheet, SheetSummary(sheet.title, True, has_values), header_row, columns)


def _choose(inspected: list[_Inspected], requested: str | None) -> _Inspected:
    """Hoja pedida. Si no, la primera con coordenadas con valores; luego la primera con coordenadas en el
    encabezado y, por último, la primera con encabezado reconocido."""
    if requested is not None:
        match = next((item for item in inspected if item.summary.name == requested), None)
        if match is None:
            raise ImportFileError(NO_SHEET_MESSAGE)
        if match.header_row is None:
            raise ImportFileError("No se reconoce el encabezado SISA en la hoja indicada.")
        return match
    candidates = [
        next((item for item in inspected if item.summary.has_coordinates), None),
        next((item for item in inspected if item.header_row and _has_coordinate_headers(item.columns)), None),
        next((item for item in inspected if item.header_row is not None), None),
    ]
    chosen = next((item for item in candidates if item is not None), None)
    if chosen is None:
        raise ImportFileError(NO_HEADER_MESSAGE)
    return chosen


def _sheet_data(item: _Inspected) -> SheetData:
    case_columns = [column.column for column in item.columns if column.kind == CASE]
    rows = []
    first = item.header_row + 1
    for excel_row, values in enumerate(item.sheet.iter_rows(min_row=first, values_only=True), start=first):
        cells = {column: values[column - 1] if column - 1 < len(values) else None for column in case_columns}
        if all(_is_blank(value) for value in cells.values()):
            continue
        if len(rows) == MAX_DATA_ROWS:  # corta en la fila siguiente al tope: no se recorre el resto de la hoja
            raise ImportFileError(ROWS_MESSAGE)
        rows.append((excel_row, cells))
    return SheetData(item.summary.name, item.header_row, item.columns, tuple(rows))


def read_sheets(data: bytes, requested: str | None = None) -> tuple[tuple[SheetSummary, ...], SheetData]:
    """Resumen de todas las hojas y los datos de la hoja elegida. Errores con mensaje fijo, sin valores del archivo."""
    try:
        workbook = load_workbook(BytesIO(data), read_only=True, data_only=True)
    except Exception:
        raise ImportFileError(CORRUPT_MESSAGE) from None
    try:
        inspected = [_inspect(sheet) for sheet in workbook.worksheets]
        chosen = _choose(inspected, requested)
        return tuple(item.summary for item in inspected), _sheet_data(chosen)
    except ImportFileError:
        raise
    except Exception:
        raise ImportFileError(CORRUPT_MESSAGE) from None
    finally:
        workbook.close()


def build_template() -> bytes:
    """Plantilla con los encabezados aceptados (sólo columnas de caso, sin identidad), generada en memoria."""
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "SISA"
    sheet.append(list(TEMPLATE_HEADERS))
    stream = BytesIO()
    workbook.save(stream)
    workbook.close()
    return stream.getvalue()
