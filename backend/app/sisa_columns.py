"""Alias de encabezados de los Excel SISA (Iteración C). Sólo nombres: ningún valor de datos vive en este módulo.

Formato real de SISA (01/12/2026): dos hojas, «Revision» (sin coordenadas) y «Hoja 1» (con `geocod_latitud_longitud`).
Las categorías son:
- caso: se leen y alimentan un campo del caso (`CASE_ALIASES`);
- identidad: nunca se leen; su nombre canónico queda en `ignored_columns` (`IDENTITY_ALIASES`);
- ignorada: se reconocen para detectar el encabezado y no se usan (`IGNORED_ALIASES`). Las columnas no reconocidas
  tampoco se leen.
Portado de `ml/src/sigard_ml/official/settings.py` (normalize_header e identify), sin importar ML.
"""

import re
import unicodedata


HEADER_SCAN_ROWS = 50
MIN_HEADER_MATCHES = 3

# Campos del caso que se leen del archivo (el orden es el de validación).
CASE_FIELDS = (
    "latitude", "longitude", "coordinates", "street", "street_number", "address",
    "symptoms_on", "epi_week_fis", "sampled_on", "epi_week_sample", "classification",
)
# Campos que pueden aportar coordenadas (separadas o combinadas).
COORDINATE_FIELDS = ("latitude", "longitude", "coordinates")

CASE_ALIASES = {
    "latitude": ("latitud", "latitude", "lat", "latitud aproximada", "geocod latitud"),
    "longitude": ("longitud", "longitude", "lon", "lng", "longitud aproximada", "geocod longitud"),
    # Columna combinada «lat, lng» o «lat; lng»: se usa cuando la fila no trae latitud y longitud separadas.
    "coordinates": (
        "geocod latitud longitud", "latitud longitud", "lat long", "georreferencia", "coordenadas", "coordenada",
    ),
    "street": ("calle domicilio", "calle", "calle residencia"),
    "street_number": ("numero domicilio", "altura"),
    # Domicilio completo: sólo se usa si la fila no tiene calle.
    "address": ("domicilio", "direccion", "domicilio residencia", "domicilio corregido", "geocod direccion normalizada"),
    # FIS: fecha de referencia de los casos importados (decisión del 01/12/2026); si la fila no la tiene se usa la
    # fecha de toma de muestra (decisión del 09/12/2026).
    "symptoms_on": ("fecha inicio sintomas", "fecha de inicio de sintomas", "fis"),
    # SE de la FIS: sólo se compara con la calculada; un texto no numérico se ignora.
    "epi_week_fis": ("semana epi fis", "semana epidemiologica fis", "semana epidemiologica", "semana epi"),
    # Fecha de toma de muestra: respaldo por fila cuando la FIS está vacía o es un relleno conocido.
    "sampled_on": ("fecha toma muestra", "fecha de toma de muestra", "fecha muestra"),
    "epi_week_sample": ("semana epidemiologica muestra", "semana epi muestra"),
    "classification": ("clasificacion caso", "clasificacion", "clasificacion del caso"),
}

# Identidad y datos sensibles: nunca se leen. Sólo su nombre canónico queda en `ignored_columns`.
IDENTITY_ALIASES = {
    "apellido": ("apellido", "apellidos", "apellido y nombre", "apellidos y nombres"),
    "nombre": ("nombre", "nombres"),
    "dni": ("dni", "documento", "nro documento", "numero documento", "nro de documento", "nrodoc", "nrodocumento"),
    "telefono": ("telefono", "celular", "tel"),
    "fecha de nacimiento": ("fecha nacimiento", "fecha de nacimiento"),
    "correo": ("correo", "correo electronico", "email", "mail"),
    "id evento caso": (
        "id evento caso", "id evento", "id de evento", "id caso", "id notificacion", "codigo evento",
        "nombre evento", "grupo evento", "evento",
    ),
    "grupo etario diagnostico": ("grupo etario diagnostico", "grupo etario"),
}

# Reconocidas pero no usadas: no se leen y se listan en `unused_columns`.
IGNORED_ALIASES = {
    "clasificacion": ("clasificacion manual", "clasificacion final", "clasificacion algoritmo", "clasificacion automatica"),
    "provincia": ("provincia residencia", "provincia de residencia", "provincia", "provincia viaje"),
    "departamento": ("departamento residencia", "departamento de residencia", "departamento"),
    "localidad": ("localidad residencia", "localidad de residencia", "localidad"),
    "pais": ("pais residencia", "pais"),
    "sitio de adquisicion": ("sitio de adquisicion", "sitio adquisicion"),
    # La referencia es la FIS: la confirmación y la notificación no se usan en la importación.
    "fecha de confirmacion": ("fecha confirmacion", "fecha de confirmacion", "fecha apertura", "fecha de apertura"),
    "fecha de notificacion": ("fecha notificacion", "fecha de notificacion"),
    "edad": ("edad", "edad actual"),
    "sexo": ("sexo", "sexo legal"),
    "fecha de actualizacion": ("fecha ultima actualizacion", "fecha actualizacion", "fecha de actualizacion"),
    "precision de geocodificacion": ("precision geocodificacion",),
    "estado de geocodificacion": ("estado geocodificacion", "geocod estado"),
}

# Encabezados de la plantilla descargable, en orden: sólo columnas de caso, sin identidad.
TEMPLATE_HEADERS = (
    "Calle Domicilio", "Numero Domicilio", "geocod_latitud", "geocod_longitud",
    "Fecha de inicio de síntomas", "Semana Epi FIS", "CLASIFICACION CASO",
)

CASE = "caso"
IDENTITY = "identidad"
IGNORED = "ignorada"


def normalize_header(value) -> str:
    text = unicodedata.normalize("NFKD", str(value or "")).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", " ", text.lower()).strip()


def _lookup() -> dict[str, tuple[str, str]]:
    table: dict[str, tuple[str, str]] = {}
    for kind, catalog in ((CASE, CASE_ALIASES), (IDENTITY, IDENTITY_ALIASES), (IGNORED, IGNORED_ALIASES)):
        for name, aliases in catalog.items():
            for alias in aliases:
                key = normalize_header(alias)
                if key in table:
                    raise RuntimeError("Alias SISA repetido en el catálogo")
                table[key] = (kind, name)
    return table


_TABLE = _lookup()


def identify(value) -> tuple[str, str] | None:
    """(categoría, nombre canónico) del encabezado, o None si no es un alias conocido."""
    return _TABLE.get(normalize_header(value))
