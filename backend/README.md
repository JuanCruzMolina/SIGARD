# API de SIGARD

## Demostración de tesis sin infraestructura persistente

`npm.cmd --prefix frontend run dev:demo` coordina Vite y `app/demo_local.py`
en 127.0.0.1:8766. Reutiliza usuarios, roles, reportes y auditoría existentes;
adjunta `app/demo_workspace.py` únicamente a la factory descartable, con
consulta/CSV/alertas ficticios y dos tablas SQLite de estado/auditoría. Todas
esas rutas requieren administrador validado por la API; no existen en la app
productiva. No se cargan modelos o fuentes sanitarias privadas ni `.env`.

Consultar [cierre funcional](../docs/cierre-funcional-tesis.md) y
[ejecución de demo](../frontend/README.md#demostración-integral-descartable).
Para este prototipo no se ejecuta la cadena Docker/PostGIS descrita para otros
entornos. El runner aislado usa una ruta de fixtures nueva por ejecución para
conservar carpetas históricas y evitar conflictos de permisos.

FastAPI expone el alta anónima, seguimiento público y administración protegida
de reportes ciudadanos. Los reportes se almacenan en `citizen_reports`, sin
reutilizar tablas epidemiológicas.

La consulta retrospectiva A/B tiene un [launcher de investigación exclusivamente
local](../docs/experimental-spatial-local.md). El arranque habitual no registra
sus rutas; no habilitarla en Docker ni en despliegues públicos.

**Integración descartable verificada (etapa 17):** PostgreSQL 17.5/PostGIS 3.5.2,
cadena Alembic completa reversible, cuentas/concurrencia, reportes y geometrías
ficticias. Ver [procedimiento y límites](#ensayo-postgresqlpostgis-descartable--etapa-17).
Esto no despliega la API persistente ni modifica `npm.cmd --prefix frontend run dev`.

Histórico (archivado): el mapa local A/B consultaba agregados sin autenticación en una
instancia FastAPI fija `127.0.0.1:8765`. Desde F2 (22/11/2026) ese lanzador fue retirado y
el único módulo predictivo activo se sirve en la API administrativa local (8767) sólo con
sesión de administrador; ver `docs/predictive-module-final.md` («Decisión F2»).

La API local (`app/alerts_local.py`, modos `serve`, `session` y `create-admin`) crea el esquema con el ORM, que no agrega
columnas a tablas ya existentes: al iniciar, `upgrade_local_schema` ejecuta la migración `20261209_01_case_import_deletion`
sobre un SQLite previo al que le falten las columnas del borrado de cargas, sin perder filas. Es idempotente.

El panel local de análisis reutiliza esa instancia con dos consultas GET de
sólo lectura: `/api/v1/research/spatial/evaluation` proyecta las seis métricas
comparativas A/B ya guardadas por partición, y
`/api/v1/research/spatial/history/{radio_censal}` devuelve los scores congelados
de un radio en las semanas disponibles. Conservan las mismas comprobaciones
de integridad, acceso loopback, Origin, marcador local y `no-store`. No cargan
modelos ni recalculan métricas. La ausencia de métricas autorizadas produce 404;
un artefacto incompatible produce 503. El contrato público no cambia. Ver el
[contrato experimental](../docs/experimental-spatial-results-contract.md).

## Puesta en marcha

La configuración Docker se está incorporando por etapas y se documenta en
[`docs/docker-development.md`](../docs/docker-development.md). Las variables
privadas se definen exclusivamente en el `.env` de la raíz, creado a partir de
`.env.example` y nunca versionado.

El orden previsto es iniciar PostgreSQL/PostGIS, ejecutar las migraciones con
Alembic y después iniciar Uvicorn sin registro de acceso. Las migraciones y la
retención se ejecutarán como trabajos independientes creados desde la misma
imagen del backend.

`AUTO_CREATE_SCHEMA=true` se reserva para desarrollo con una base vacía. En
producción se usan las migraciones. `CORS_ORIGINS` acepta orígenes separados por
coma y no debe usar comodines.

## Endpoints

```text
GET   /
GET   /health
GET   /health/ready
GET   /api/v1/public/weeks
GET   /api/v1/public/predictions/{cutoff_date}
GET   /api/v1/public/territorial-context
GET   /api/v1/public/experimental-spatial-history/{cutoff_date}
GET   /api/v1/public/metadata
GET   /api/v1/public/activity          (404 salvo autorización privada; ver docs/actividad-registrada-publica.md)
GET   /api/v1/public/prevention
GET   /api/v1/public/neighborhoods
GET   /api/v1/public/neighborhood-counts (404 salvo SIGARD_PUBLIC_NEIGHBORHOOD_COUNTS=on y un bloque publicado)
POST  /api/v1/citizen-reports
GET   /api/v1/citizen-reports/status/{tracking_code}
POST  /api/v1/geocoding/address
POST  /api/v1/admin/session
GET   /api/v1/admin/users
POST  /api/v1/admin/users
POST  /api/v1/admin/users/{id}/deactivate
POST  /api/v1/admin/users/{id}/password
GET   /api/v1/admin/citizen-reports
GET   /api/v1/admin/citizen-reports/export.csv
GET   /api/v1/admin/citizen-reports/{id}
PATCH /api/v1/admin/citizen-reports/{id}
GET   /api/v1/admin/prevention
POST  /api/v1/admin/prevention
PATCH /api/v1/admin/prevention/{id}
POST  /api/v1/admin/prevention/{id}/publish
POST  /api/v1/admin/prevention/{id}/unpublish
GET   /api/v1/admin/prevention/{id}/history
GET   /api/v1/admin/situation/neighborhoods
GET   /api/v1/admin/situation/neighborhoods/locate
GET   /api/v1/admin/situation/cases
POST  /api/v1/admin/situation/cases
GET   /api/v1/admin/situation/cases/{case_id}
PATCH /api/v1/admin/situation/cases/{case_id}
GET   /api/v1/admin/situation/weeks                    # semanas epidemiológicas con casos activos y su cantidad
GET   /api/v1/admin/situation/years/{epi_year}/cases   # casos activos de un año epidemiológico, sin dirección
GET   /api/v1/admin/situation/summary
GET   /api/v1/admin/situation/weather/{epi_year}/{epi_week}
POST  /api/v1/admin/situation/weather
POST  /api/v1/admin/situation/imports/preview
GET   /api/v1/admin/situation/imports
GET   /api/v1/admin/situation/imports/template.xlsx
GET   /api/v1/admin/situation/imports/{batch_id}
PATCH /api/v1/admin/situation/imports/{batch_id}/mapping
POST  /api/v1/admin/situation/imports/{batch_id}/confirm
GET   /api/v1/admin/situation/imports/{batch_id}/errors.csv
GET   /api/v1/admin/situation/imports/{batch_id}/withdrawal
DELETE /api/v1/admin/situation/imports/{batch_id}
GET   /api/v1/admin/situation/public-preview
GET   /api/v1/admin/situation/publications
POST  /api/v1/admin/situation/publications
DELETE /api/v1/admin/situation/publications/{epi_year}/{block}
```

Los endpoints epidemiológicos públicos leen exclusivamente el lote marcado
como `published`. Ese lote se carga fuera del proceso web mediante:

```powershell
docker compose -f compose.yaml run --rm publication-import
```

El importador valida alineación temporal, 263 radios, niveles relativos,
geometrías y ausencia de campos privados. La operación es transaccional e
idempotente; no entrena modelos ni modifica las fuentes.

La búsqueda de dirección requiere un consentimiento separado en el frontend y
se realiza desde la API: OpenStreetMap recibe el texto buscado y la IP del
servidor, nunca la IP del ciudadano. La consulta pública de estado nunca
devuelve texto, dirección ni coordenadas. Los
endpoints administrativos requieren JWT y rol `admin`, responden con
`Cache-Control: no-store` y registran cambios/exportaciones en auditoría.

La bandeja y `GET /api/v1/admin/citizen-reports/export.csv` admiten los mismos
filtros opcionales `category`, `status`, `neighborhood`, `date_from` y `date_to`.
Las fechas mantienen días UTC inclusivos; un rango invertido devuelve 422.
CSV exporta todos los resultados filtrados, sin paginación, y audita su cantidad;
sin filtros conserva la exportación completa. Requiere JWT/rol administrador.
El alta y la búsqueda de dirección validan longitud después de normalizar espacios;
un texto vacío normalizado no se persiste ni se consulta al geocodificador.

### Barrios (Situación actual, Iteración 0)

`GET /api/v1/public/neighborhoods` devuelve la delimitación aproximada de los barrios como
FeatureCollection con `metadata` (fuente, aviso y versión). Sólo incluye `code`, `name`,
`review_status` y la geometría; responde 404 si no hay barrios cargados.
`GET /api/v1/admin/situation/neighborhoods` (admin) devuelve la lista y el mismo GeoJSON.
Ninguna de las dos contiene casos ni coordenadas de casos.

Para cargar la capa en la base de `DATABASE_URL`, con la migración aplicada (`--create-schema` sólo en desarrollo local):

```powershell
cd backend
.\.venv\Scripts\python.exe -B -m app.neighborhood_import ..\frontend\public\data\barrios_la_rioja_2025.geojson
```

La importación valida todo el archivo antes de escribir y es idempotente por `code`. Procedencia y
límites de la digitalización: [docs/barrios-dgeyc-2025.md](../docs/barrios-dgeyc-2025.md).

### Publicación del mapa por barrio

Código: `app/neighborhood_counts.py` (bloques, clases, cálculo y fotos), `app/public_neighborhood_counts.py` (ruta
pública) y las rutas admin de `app/situation.py`. Migración `20261211_01` (`neighborhood_publications`,
`neighborhood_publication_audit`). Decisiones: `docs/specs/publicacion-mapa-barrios.md`.

- **Interruptor.** `SIGARD_PUBLIC_NEIGHBORHOOD_COUNTS`, apagado por defecto. Sólo el literal `on` habilita publicar y
  servir las fotos; cualquier otro valor, incluido `fixture`, deja la ruta pública en 404 y `POST /publications` en 409.
  `alerts_local.py` (`npm run dev`) lo fija en `on` sin leer el entorno. El modo `fixture` (conteos inventados) se retiró.
- **Umbral.** `SIGARD_PUBLIC_MIN_COUNT`, entero de 3 a 50 (5 por defecto). Fuera de ese rango la aplicación no arranca.
- **Bloques.** 4 SE fijas sin solapamiento; el bloque 13 incluye la SE 53 si el año la tiene. Fechas del calendario
  `ar-snvs-2020-2026-v1`. Se publica un bloque histórico o el que está en curso (`through` = el menor entre hoy en
  Argentina y el fin del bloque; `partial` si es anterior al fin); uno que todavía no empezó responde 422.
- **Cálculo.** Casos `activo` con barrio, por `confirmed_on`. Ítem `{code, name, class, cases, rank}`: `cases` es la
  cantidad desde el umbral, 0 sin casos y `null` entre 1 y U−1. Orden: cantidad descendente y nombre; después los
  `null` sólo por nombre y código (el orden no delata su cantidad); al final los de 0 casos. No se publica el total de
  la ciudad.
- **Admin** (`get_current_admin`, `Cache-Control: no-store`).
  - `GET /publications` → `{enabled, threshold, blocks}`: bloques con casos activos, los publicados y el actual, del
    más reciente al más antiguo, con `cases` (con barrio), `unassigned_cases` y `publication` (`null` o
    `{published_at, through, show_ranking, outdated}`). `outdated` si al republicar cambiarían los ítems, el umbral, la
    marca de ficticio o el paso de parcial a completo. Fuera del calendario validado responde sin bloque actual.
  - `POST /publications` `{epi_year, block, show_ranking}` → crea o reemplaza la foto. 409 con la publicación apagada
    o sin barrios cargados.
  - `DELETE /publications/{epi_year}/{block}` → despublica; 404 si no estaba publicado. Funciona también apagada.
  - `GET /public-preview[?epi_year&block]` → la respuesta pública con los datos actuales (sin parámetros, el bloque
    en curso) más `total_cases`, `unassigned_cases` e `internal_counts` exactos, sólo para el equipo.
  - Publicar, actualizar y despublicar dejan una fila en `neighborhood_publication_audit` en la misma transacción.
- **Pública.** `GET /api/v1/public/neighborhood-counts[?epi_year&block]` → `{period, updated_at, threshold,
  show_ranking, classes, fictitious, items, published_blocks}`; sin parámetros, el bloque publicado más reciente. Lee
  sólo `neighborhood_publications`: nunca consulta casos ni expone quién publicó. Las clases usan el umbral guardado en
  la foto. 404 apagada (antes de validar parámetros y sin abrir la base), sin publicaciones o con un bloque no
  publicado; parámetros incompletos o desconocidos, 422. `Cache-Control: no-cache`.
- **Clases.** `sin_casos` (0), `menos_del_umbral` (1 a U−1; el rótulo es «Menos de U») y bandas desde U: con U=5,
  `5-10`, `11-20`, `21+`; con U=8, `8-10`, `11-20`, `21+`; con U=12, `12-20`, `21+`; con U=25, `25+`.

Código de clase `menos_del_umbral` y no `menos_de_5`: el código no depende del umbral y el rótulo sí.

### Situación actual, Iteración A (admin)

Código en `app/situation.py` (rutas), `app/situation_schemas.py` (contratos) y `app/epi_calendar.py`
(calendario `ar-snvs-2020-2026-v1`, portado sin importar ML). Migración `20261201_02`
(`confirmed_cases`, `confirmed_case_audit`, `weekly_weather`). Todas las rutas exigen
`get_current_admin` y responden `Cache-Control: no-store`.

- **Período.** `epi_year` y `epi_week` van juntos. La fecha de referencia es `min(confirmed_to, hoy)` si se
  envía `confirmed_to`; si no, `min(sábado de la SE pedida, hoy)`; si no, hoy (UTC−3 fijo, equivalente a
  America/Argentina/Cordoba). Nunca se usa una fecha futura: una SE futura colapsa a hoy (no se rechaza) y un
  `confirmed_to` futuro se acota a hoy. Un `confirmed_from` posterior a hoy responde 422. Los años fuera de
  2020–2026 responden 422, con un mensaje que indica el límite del calendario validado.
- **Ventana.** `window_days` entre 8 y 12 (por defecto 10, **a validar**). `in_window` es verdadero si
  `confirmed_on ≤ referencia ≤ confirmed_on + window_days`, con día 0 y día N incluidos.
  `confirmed_from` y `confirmed_to` acotan la fecha de confirmación dentro de esa ventana.
  `include_outside_window=true` agrega los casos de los 30 días previos a la referencia, con `in_window: false`.
- **Casos.** `GET /cases` devuelve por defecto los `activo`. `GET /cases/{id}` registra la auditoría
  `view_detail`. `PATCH /cases/{id}` edita dirección, barrio, fechas y SE (no coordenadas ni origen);
  `status: "retirado"` equivale a «Quitar del mapa» y exige al menos un cambio.
- **Resumen.** `GET /summary` devuelve casos activos en ventana, la SE actual, barrios con casos sobre
  el total de la capa y la última carga (`rows` sólo para cargas SISA). Si la fecha de referencia queda
  fuera del calendario verificado, `current_epi_week` es `null` y la respuesta sigue siendo 200.
  `calendar_limit` ({`verified_until`, `version`}) informa hasta qué fecha llega el calendario.
- **Calendario.** No se extrapola: sin el calendario oficial 2027 no se pueden cargar ni editar casos con
  fecha posterior al 02/01/2027 (la SE no se puede derivar). La consulta por fecha sigue funcionando.
- **Clima.** `GET /weather/{año}/{SE}` responde 404 si no hay registro. `POST /weather` es un upsert por
  (año, SE): valida `temp_mín ≤ temp_media ≤ temp_máx`, humedad 0–100 y días de lluvia 0–7. Sin lluvia
  (`rain=false`) no admite días; con lluvia, 0 días se rechaza (se envía vacío o 1–7). Si no se envía la
  media, se calcula, se redondea a un decimal y se acota al rango mín–máx. La fuente por defecto es
  «Pendiente de definir».
  Usa POST porque CORS no admite PUT.
- **Auditoría.** `view_detail`, `update`, `withdraw` y `weather_upsert` (en el clima `case_id` queda
  nulo y el año y la SE van en `changes_json`). `create` e `import` llegan con las iteraciones B y C.
- **Identidad.** Las respuestas incluyen `is_fictitious`. No hay columnas ni campos de identidad.
- **Datos ficticios.** `tests/situation_fixture.py` genera barrios `fixture-*`, 30 casos y clima de dos
  semanas, todo marcado como ficticio. Es sólo para pruebas y demos; no es carga real.

#### Carga manual de un caso, Iteración B (admin)

- `POST /api/v1/admin/situation/cases` (201). Cuerpo: `latitude`, `longitude`, `address`, `confirmed_on`,
  `classification: "confirmado"` y, opcionales, `neighborhood_id`, `symptoms_on`, `notified_on`, `epi_year` y
  `epi_week` (juntos). `extra="forbid"`: cualquier campo de identidad o desconocido responde 422 (el mensaje
  de FastAPI no repite el valor). Crea `origin="manual"`, `status="activo"` e `is_fictitious=false`; el
  cliente no puede fijarlos. Respuesta: el mismo esquema de `GET /cases/{id}`.
- **Errores por campo.** 422 con `detail` como lista `[{loc: ["body", campo], msg, type}]`, con un error por
  campo y mensaje en español: `latitude`/`longitude` «Fuera de la ciudad»; `confirmed_on` futura o fuera del
  calendario verificado; `symptoms_on` posterior a la confirmación; `notified_on` futura; `address` con
  datos personales, vacía o de más de 160 caracteres; `epi_year`/`epi_week` sólo uno, o SE que no contiene
  `confirmed_on`; `neighborhood_id` inexistente.
- **Semana epidemiológica.** Si no se envía, se calcula con el calendario (`epi_week_source` `calculada`). Si se
  envía, debe contener `confirmed_on`; se acepta y la auditoría la marca como `manual`.
- **Barrio.** Si `neighborhood_id` no viene o viene `null`, se sugiere con punto-en-polígono (`null` si el
  punto cae en ningún barrio). Si viene, debe existir y prevalece sobre la sugerencia.
- **Auditoría.** `create` con `actor_id` y `changes_json` `{"to": {...}, "epi_week_source": "manual"|"calculada"}`.
  `to` incluye dirección, barrio, fechas, SE y estado, pero no coordenadas.
- `GET /api/v1/admin/situation/neighborhoods/locate?lat=&lng=` (admin) devuelve
  `{neighborhood: {id, code, name, review_status} | null, inside_city: bool}`. Fuera de la ciudad responde
  200 con `inside_city: false` y `neighborhood: null`; fuera de rango global de coordenadas responde 422.

#### Importación de Excel SISA, Iteración C (admin)

Código en `app/situation_imports.py` (rutas), `app/sisa_workbook.py` (lectura en memoria y elección de hoja),
`app/sisa_rows.py` (validación y duplicadas), `app/sisa_columns.py` (alias) y `app/situation.py` (`case_rules`, reglas
compartidas con B). Dependencias agregadas: `openpyxl==3.1.5` y `python-multipart==0.0.34`. Migración
`20261201_03_case_imports` (`case_import_batches` con `sheet_name` y `reference_date_source`, `case_import_rows` y la FK
`confirmed_cases.batch_id`).

Formato real de SISA (01/12/2026): dos hojas, «Revision» (sin coordenadas) y «Hoja 1» (con `geocod_latitud_longitud`).

- **Sin disco.** El archivo se parsea en memoria (python-multipart) y el libro se abre desde un `BytesIO`. No se usa
  `UploadFile` de Starlette, que en 0.38 vuelca a disco cualquier parte mayor de 1 MB. Ningún archivo ni valor de
  identidad se guarda, se devuelve en un error o se registra en logs.
- **Identidad, no leída.** `Id Evento caso` y `Grupo etario diagnóstico` (también apellido, nombre, DNI, teléfono,
  fecha de nacimiento y correo, si el archivo los trae). Su nombre canónico queda en `ignored_columns`.
- **Sin uso, no leída.** Las columnas reconocidas sin uso y las no reconocidas. Sus encabezados (sólo nombres) van en
  `unused_columns`.
- **Staging.** `case_import_rows.cells_json` guarda, sólo para las columnas de caso, `{"v", "bad"}` normalizado. Así el
  remapeo revalida sin volver al archivo.

| Método y ruta | Comportamiento |
|---|---|
| `POST /imports/preview` (201) | `multipart/form-data` con `file` (`.xlsx`, ≤ 10 MB) y, opcional, `sheet` (nombre de hoja). Crea un lote `validado` (código `SISA-AAAA-MM-DD-NN`) y devuelve `{batch, mapping, counts, unused_columns, sheet, sheets, rows}`. `sheets` es `[{name, recognized, has_coordinates}]`; `rows` son las primeras 200 filas: `source_row`, `status` `valida\|error\|duplicada`, `reason`, `latitude`, `longitude`, `address`, `symptoms_on` (la FIS), `neighborhood`. Cambiar de hoja es reenviar el archivo con otro `sheet`: crea un lote nuevo. |
| `PATCH /imports/{id}/mapping` | Cuerpo `{target, column}` (`column: null` quita el proveedor). Sólo acepta una columna del mismo campo; revalida y devuelve lo mismo que el preview. 409 si el lote no está `validado`. |
| `POST /imports/{id}/confirm` | Importa las válidas (`origin="excel_sisa"`, `batch_id`, `source_row`, `is_fictitious=false`), revalida duplicadas contra la base y registra la auditoría `import`. Devuelve `{batch, mapping, counts}`. |
| `GET /imports/{id}` | Estado, conteos, mapeo y `progress: {total, processed}` (0 hasta terminar; la importación es síncrona). |
| `GET /imports/{id}/errors.csv` | Filas con error o duplicadas: `fila, estado, motivo, latitud, longitud, domicilio, fis`. `safe_cell` y `Cache-Control: no-store`. |
| `GET /imports` | Últimas 10 cargas, también las `borrado`. El lote suma `deleted_at` y `deleted_cases` (`null` si no se borró). |
| `GET /imports/{id}/withdrawal` | Resumen previo al borrado: `{batch_id, file_name, created_at, active_cases, edited_cases, first_epi, last_epi}`. `edited_cases` son los casos activos del lote con alguna auditoría `update`; `first_epi`/`last_epi` son `{epi_year, epi_week}` (la SE mínima y la máxima de los activos) o `null` sin casos activos. 404 si no existe; 409 si no está `importado`. |
| `DELETE /imports/{id}` | Borra una carga `importado`: pasa a `retirado` todos sus casos `activo` (con `updated_at`), escribe una auditoría `withdraw` por caso (`{"status": {"from": "activo", "to": "retirado"}, "batch": <código>}`) y deja el lote `borrado` con `deleted_at`, `deleted_by` y `deleted_cases`. Una sola transacción; el lote se bloquea como en el mapeo. Los casos ya retirados no se tocan ni se vuelven a auditar. Devuelve el lote. 404 si no existe; 409 `Sólo se borra una carga importada` si es `validado`, `fallido` o ya `borrado`. |
| `GET /imports/template.xlsx` | Plantilla con `Calle Domicilio, Numero Domicilio, geocod_latitud, geocod_longitud, Fecha de inicio de síntomas, Semana Epi FIS, CLASIFICACION CASO` (sin identidad), generada en memoria. |

**Destinos del mapeo** (`PATCH .../mapping`): `latitude`, `longitude`, `coordinates`, `street`, `street_number`,
`address`, `symptoms_on` (FIS), `epi_week_fis` y `classification`. Cada columna sólo sirve a su campo.

**Errores (422).** Formato distinto de `.xlsx`, tipo de archivo no admitido, más de 10 MB, archivo vacío o sin firma
ZIP, `.xlsx` dañado, hoja inexistente, encabezado no reconocido, sin filas de datos, sin columnas de coordenadas
(latitud y longitud, o combinada), sin columnas de domicilio (calle, o domicilio), sin FIS (`Falta la columna Fecha de
inicio de síntomas (FIS).`), columna de identidad, no usada o de otro campo en el mapeo. El 404 es para lotes
inexistentes; el 409, para lotes que ya no están en `validado` (mapeo) o que están en curso (confirmación).

**Motivos por fila.** `Sin coordenadas` (hay domicilio), `Sin coordenadas ni domicilio`, `Sin domicilio`
(hay coordenadas), `Coordenadas no numéricas` (separadas), `Coordenadas inválidas` (combinada), `Sin fecha de
inicio de síntomas`, `Fecha de inicio de síntomas inválida`, `La SE FIS no coincide con la fecha`, `No es un caso
confirmado`, `Sin clasificación`, y los de `case_rules` (fuera de la ciudad, FIS futura, fuera del calendario, domicilio
con datos personales). Duplicadas: `Repetida dentro del archivo` y `Ya cargada en la base` (punto a 5 decimales y misma FIS),
esta última sólo contra casos `activo`: los retirados (por ejemplo, los de una carga borrada) no cuentan, así el archivo
borrado se puede volver a subir. Estado del lote `borrado`: migración `20261209_01_case_import_deletion` (la check de estado
lo admite y agrega `deleted_at`, `deleted_by` y `deleted_cases`, nulas; el `downgrade` devuelve los lotes borrados a `importado`).

**Decisiones y límites.**
- Hoja: sin `sheet` se usa la primera con coordenadas con valores; «Revision» de la fixture, sin valores, no se elige sola.
  `has_coordinates` no devuelve valores: sólo indica si hay alguna celda no vacía en esas columnas.
- Fecha de referencia: la FIS para todo caso importado (`confirmed_on = symptoms_on = FIS`), por decisión del responsable
  del 01/12/2026. La ventana de transmisión de estos casos se cuenta desde la FIS y no es directamente comparable con
  la de los casos manuales, que usan la confirmación.
- Sin columna de clasificación se asume «confirmado»; con la columna, una celda vacía es error de fila.
- La SE del archivo sólo verifica la FIS: sin columna de SE no se compara nada, y un texto no numérico se ignora.
- Las columnas de notificación y de confirmación no se importan (`notified_on` queda vacío).
- Sin valores de identidad, las filas de identidad no cuentan: una fila sin datos en las columnas de caso se descarta
  como vacía (no entra en `rows_read`).
- La importación es síncrona; `confirm` reclama el lote con un UPDATE condicional (`validado` → `importando`).
  Reconfirmar un lote `importado` responde 200 con el mismo resultado y no crea casos.
- `created_at` de los casos del lote es el mismo instante; `summary.last_load.rows` cuenta los casos de su lote.
- `is_fictitious` es `false` en toda carga por API (criterio de B). Los datos ficticios de prueba no se marcan
  como tales al importarse.
- Las celdas con fórmula se leen con su valor calculado; sin valor quedan vacías.

## Contenido preventivo editable — módulo 6

Código en `app/prevention.py` (validación, rutas) y `app/prevention_seed.py`
(carga inicial). Migración `migrations/versions/20261114_05_prevention_content.py`
(`down_revision = 20261020_04`): tablas `prevention_sections` y `prevention_audit`.
Probada en SQLite ficticio y como SQL PostgreSQL sin conexión y, desde P6
(16/11/2026), **verificada en PostgreSQL 16.15 / PostGIS 3.4.2 real** junto con la
migración `20261114_06_internal_alerts` (ver «Verificación de migraciones en
PostGIS real» más abajo). No está aplicada a ninguna base persistente.

Cada sección tiene `slug` inmutable (`^[a-z0-9]+(-[a-z0-9]+)*$`, ≤60), `title`
(≤120), `body` (≤4000), `position` (0–1000), `source_label` (≤200) y
`source_url` (≤500, sólo `https://`). Es la **copia de trabajo** (borrador). Al
publicar se congela una instantánea en `published_json` con `version` creciente;
la ruta pública lee sólo esa instantánea mientras `status = published`. Editar
una sección publicada no altera lo público hasta volver a publicar
(`has_pending_changes`). Despublicar oculta la sección y conserva texto e
historial.

- `GET /admin/prevention`: secciones con copia de trabajo, estado, versión,
  instantánea publicada, autor de la última edición/publicación y fechas.
- `POST /admin/prevention`: crea un borrador (`slug`, `title`, `body`,
  `position`, `source_label?`, `source_url?`). 409 si el `slug` existe.
- `PATCH /admin/prevention/{id}`: `revision` obligatorio y campos a cambiar;
  no admite `slug`, `status` ni campos desconocidos. Revisión distinta → 409
  (bloqueo optimista con `version_id_col`, también ante escrituras concurrentes).
- `POST /admin/prevention/{id}/publish` y `/unpublish`: `{revision}`. Publicar
  exige fuente y enlace sanitario (422) y cambios pendientes (409).
- `GET /admin/prevention/{id}/history`: auditoría descendente con acción
  (`seed_import`, `create`, `update`, `publish`, `unpublish`), autor, fecha y
  estado antes/después.
- `GET /public/prevention`: `{schema_version: "prevention-sections/1",
  initialized, content_kind: "general_health_guidance", sections[]}` con
  `slug, title, body, position, source_label, source_url, version, published_at`.
  `Cache-Control: public, max-age=60`. Nunca devuelve borradores ni autores.

Todas las rutas admin usan `get_current_admin` (401 sin sesión válida, 403 sin
rol), `Cache-Control: no-store` y auditoría en la misma transacción.

**Validación** (servidor; el editor la replica sólo como aviso): el cuerpo
admite texto plano o Markdown restringido —párrafos, listas `- `, `**negrita**`
y `[texto](https://…)`—. Se **rechaza** (no se reescribe) cualquier etiqueta o
entidad HTML, caracteres de control, esquemas `javascript:`/`vbscript:`/`data:`/
`file:` (incluso con espacios intercalados) y enlaces no `https://`. Los
mensajes de error no repiten el contenido enviado. El frontend renderiza con
elementos React, sin `dangerouslySetInnerHTML`. Como resguardo heurístico contra
datos individuales se rechazan correos y números con formato de documento
(7–8 dígitos o `NN.NNN.NNN`); **no garantiza** la ausencia de datos personales:
la política del editor exige contenido sanitario general.

**Carga inicial** idempotente por `slug`, sin sobrescribir ediciones:

```powershell
cd backend
python -m app.prevention_seed --source ../frontend/public/data/prevention_content.json
```

Crea cinco secciones publicadas v1 (`prevencion`, `control-vectorial`,
`sintomas`, `consejos-medicos`, `signos-alarma`) y audita `seed_import` sin
actor, con SHA-256 del JSON. Teléfonos, fuentes generales y centros de salud
siguen leyéndose del JSON/GeoJSON estático. `dev:demo` ejecuta la misma carga en
su SQLite temporal. En P6 se ejecutó en una base PostGIS descartable (5 secciones,
idempotente al repetirla); no se ejecutó contra ninguna base persistente.

`/health/ready` devuelve 503 si faltan las tablas nuevas: desplegar el código
junto con la migración. El downgrade elimina secciones y auditoría.

### Verificación de migraciones en PostGIS real (P6, 16/11/2026)

`backend/tests/postgres_migration_check.py` aprobó **11/11 pasos** sobre una base nueva y
descartable (`sigard_public_migration_test`) del clúster local `127.0.0.1:55439`
(PostgreSQL 16.15, PostGIS 3.4.2):

- cadena Alembic completa `20260819_01` → `20261114_06`;
- carga inicial de prevención (`app.prevention_seed`): 5 secciones, idempotente al repetirla;
- bajada y subida de las migraciones **05** (contenido preventivo) y **06** (alertas internas);
- restricciones verificadas en el motor real: estado de prevención inválido, candidata de alerta
  `published`/`publicada`/`approved_public` y umbral menor a 5 rechazados con `23514` (`CHECK`);
  la misma inserción con un estado válido (`pending`) llega a la clave foránea (`23503`), lo que
  confirma que el rechazo anterior proviene del `CHECK`;
- API iniciada sobre esa base: `/health/ready` 200, prevención pública 200 y rutas
  administrativas 401 sin token.

La base se eliminó y el clúster se detuvo al terminar. El script exige ese clúster, una base que no
exista y la elimina siempre; no usa el PostgreSQL de 5432 ni Docker. Evidencia privada:
`data/interim/official/public-migration-postgis-20261116/result.private.json`. Las 6 pruebas
PostGIS del runner con Docker (puerto 5435) siguen omitidas por la regla de no iniciar Docker
(`docs/verificacion-final.md` §6).

## Verificación ficticia del importador territorial — sin Docker

El importador vigente es `app/publication_import.py`, independiente de la
ingestión epidemiológica oficial de `sigard_ml.official`. El recorrido productivo
es: exportación offline (`sigard_ml.export.frontend_mvp`) → seis contratos →
`load_and_validate` → `import_publication` → tablas de publicación → consultas
de `app/public.py`. En este ensayo se genera la entrada desde constantes; no se
ejecuta la exportación ni se leen sus fuentes, cartografía o productos A/B.

Admite `available_weeks.json`, `temporal_predictions.json`,
`territorial_context.geojson`, `experimental_spatial_history.geojson`,
`model_evaluation.json` y `mvp_metadata.json` (`model_evaluation.json` se sigue importando y
guardando, pero ya no se sirve: `/model-evaluation` se retiró con la página Validación). Conserva el contrato de **263
radios**, una predicción departamental por semana y simulaciones espaciales
referenciadas al mismo radio/geometría y semana. No es un importador genérico
de polígonos, no carga modelos A/B ni aplica elegibilidad epidemiológica oficial.

Antes de abrir la base valida archivos, JSON legible sin claves duplicadas ni
números no finitos, objetos/Features, campos obligatorios, identificadores
textuales de hasta 32 caracteres, claves únicas, cobertura radio-semana y fechas
alineadas. Valida conteos enteros sin truncamiento, población/hogares/viviendas
no negativos, superficie positiva, percentiles entre 0 y 100, niveles admitidos
y scores experimentales/predicciones no negativos. Los otros componentes deben
ser finitos; no se agregan umbrales epidemiológicos ni rangos de score inexistentes.

Admite Polygon/MultiPolygon no vacíos con anillos cerrados de al menos cuatro
posiciones y coordenadas finitas dentro del rango WGS84. Sin `crs` rige el orden
longitud/latitud de GeoJSON. Para el miembro legado `crs` acepta `EPSG:4326`,
`urn:ogc:def:crs:EPSG::4326` y `urn:ogc:def:crs:OGC:1.3:CRS84`; rechaza otros
CRS en colección, Feature o geometría. **No reproyecta.** En producción almacena
con `ST_GeomFromGeoJSON`/`ST_SetSRID(...,4326)` y comprueba topología mediante
`ST_IsValid` antes de publicar. La validación estructural Python no certifica
autointersecciones, huecos o solapamientos internos.

Conserva SHA-256 de nombres y bytes de los seis archivos, versión explícita o
`mvp-<12 caracteres del hash>`, metadatos MVP/modelo y evaluación. Cambiar formato
o metadatos cambia el hash. Metadatos y evaluación deben ser objetos JSON; el
contrato no exige un esquema completo de procedencia ni una versión interna.
Se preservan las propiedades territoriales admitidas; atributos adicionales de
Features no se incorporan automáticamente a tablas o respuestas. La lista
recursiva de campos privados prohibidos no certifica autorización epidemiológica.

Una transacción retira el lote publicado anterior, crea el nuevo como `staged`,
inserta semanas, predicciones, radios y simulaciones, verifica geometrías y lo
marca `published`. Un error revierte esas operaciones. Repetir un hash publicado
devuelve el mismo ID sin insertar; un hash existente `staged`/`retired` se rechaza
y no se republica. Una versión usada con otro hash viola la unicidad y revierte.
El importador no tiene una aprobación separada: **publica en su base de destino
si termina correctamente**. Aquí el destino es exclusivamente SQLite descartable.

Desde la raíz, con las dependencias ya instaladas:

```powershell
# Pruebas focalizadas del importador
.\backend\.venv\Scripts\python.exe -B backend/tests/publication_isolated.py
# Regresión backend con el mismo aislamiento
.\backend\.venv\Scripts\python.exe -B backend/tests/publication_isolated.py --backend-regression
```

El ejecutor deshabilita `.env`, elimina destinos PostgreSQL heredados y bloquea
conexiones SQLAlchemy distintas de SQLite y llamadas directas al ejecutable
Docker. No usa el CLI del importador con configuración del entorno ni inicia
servidores. `publication_fixture.py` genera 263 cuadrados ficticios (uno como
MultiPolygon), IDs `TEST-0000` a `TEST-0262` y una semana de enero de 2030. Es la
cantidad mínima compatible; no usa aleatoriedad ni cambia el universo productivo.
Declara condición sintética, procedencia, período, unidad, CRS y versión de
transformación. Los archivos se escriben sólo bajo el temporal de pytest; la
base SQLite se elimina al finalizar cada prueba. No se escribe en `frontend/public`.

El adaptador contiene cuatro funciones espaciales SQLite limitadas a transportar
GeoJSON de las geometrías conocidas de la fixture e inyectar un veredicto de
validez. Ejecuta **el importador real y transacciones/constraints/FK de SQLite**;
no implementa PostGIS, ni acredita topología/SRID reales. Las consultas usan las
funciones y el router público existentes con TestClient en memoria, sin publicar
en la aplicación principal. Se comprueban lote válido e inválidos, idempotencia,
retiro del anterior, rollback después de insertar radios y ante rechazo geométrico
inyectado, ausencia de filas parciales, GeoJSON/atributos/versiones, errores
404/422/503 y exclusión de lotes `staged`/`retired`.

**Defectos corregidos:** CRS incompatibles ignorados, JSON ambiguo/no finito y
validación incompleta de estructura geométrica, campos, tipos/rangos y objetos
de metadatos. Ahora se rechazan con `ValueError` y contexto del campo antes de
abrir la base. Se mantienen esquema, migraciones, SQL, API y arquitectura.

**Pendiente:** ejecutar este mismo lote mediante `import_publication` en un
PostGIS descartable autorizado: conversión/SRID, rechazo topológico real,
rollback y lectura GeoJSON. La etapa 17 comprobó migraciones, GiST, SRID,
geometrías y rutas cargadas directamente; no ejecutó este importador. Shapely
instalado comprobó por separado 263 geometrías ficticias válidas y un control de
autointersección inválido; no equivale a ejecutar PostGIS. Resultados y estado
Docker en la [consolidación técnica](../docs/technical-consolidation.md).

## Cuentas administrativas y autenticación — etapa 14

Se reutilizan `usuarios`, PBKDF2-SHA256 de Passlib, JWT firmado con vencimiento
y rol `admin`. `get_current_user` autentica firma, vencimiento, cuenta activa y
versión de sesión; `get_current_admin` autoriza según el rol vigente en la base.
Todos los administradores activos tienen los mismos permisos de gestión: no
se incorpora un rol superior ni registro público. La interfaz está en
`/admin/reportes` → **Gestionar cuentas**, con la misma sesión existente.

- `GET /users`: listado paginado de administradores, estado y cuenta actual;
  nunca devuelve hashes, versiones de sesión o tokens.
- `POST /users`: `email`, `password`, `current_password` del administrador que
  actúa. Normaliza el correo y rechaza duplicados, incluso de cuentas inactivas
  o de otros roles. No permite asignar rol, estado ni versión desde el payload.
- `POST /users/{id}/deactivate`: `current_password`. Bloquea el login y todos
  los tokens de la cuenta; nunca desactiva el último administrador activo.
  Puede desactivarse la cuenta propia si queda otra activa; la interfaz cierra
  su sesión. Repetir la desactivación no duplica la auditoría.
- `POST /users/{id}/password`: `current_password` de quien autoriza y
  `new_password` para la cuenta indicada. Permite cambio propio o restablecimiento
  por otro administrador activo; no requiere conocer la contraseña anterior del
  destinatario. La nueva debe ser diferente. Invalida todos sus tokens previos;
  si es la cuenta propia exige volver a ingresar. No reactiva cuentas inactivas.

Las rutas anteriores tienen prefijo `/api/v1/admin`. Se conserva el límite de
contraseñas de 8–200 caracteres. La confirmación visual se acompaña de
reautorización en el servidor; los campos se limpian tras la solicitud. Se
reutiliza el limitador existente para las operaciones de cuentas, con alcance
separado y `ADMIN_LOGIN_RATE_LIMIT` por 15 minutos. Los errores de validación
administrativos no reflejan el payload. No hay recuperación por correo, envío
de credenciales, contraseñas visibles ni servicios externos. El uso operativo
continúa requiriendo HTTPS y resguardo de secretos del entorno; no se cambió
su configuración en esta etapa.

Cada cambio registra actor, destinatario, acción y fecha en `admin_account_audit`,
dentro de la misma transacción. La auditoría no almacena contraseñas, hashes ni
tokens. Desactivación y rotación incrementan `usuarios.token_version`; en cada
solicitud se compara el claim JWT `ver` con la base. Los tokens anteriores a esta
migración, sin ese claim, requieren nuevo login.

Los cambios de cuentas se serializan mediante un bloqueo transaccional advisory
de PostgreSQL compartido por los workers; las pruebas SQLite usan `BEGIN IMMEDIATE`.
Después de adquirir el bloqueo se vuelve a comprobar el actor, evitando que una
solicitud que esperó detrás de una revocación siga autorizada. El conteo de
administradores se realiza dentro de esa transacción.

### Migración y bootstrap

`migrations/versions/20261020_04_admin_accounts.py` añade la versión de sesión,
el índice único `lower(trim(email))` y la auditoría, con downgrade inverso. Está
**preparada y no aplicada a ninguna base persistente**. Antes de aplicarla, un
operador autorizado debe resolver posibles duplicados históricos de correo;
la migración no fusiona ni corrige cuentas automáticamente. Desplegar el código
junto con el esquema correspondiente: `/health/ready` devuelve 503 si falta.
El downgrade elimina la auditoría y las versiones; sólo se probó en bases
ficticias, no se ejecutó contra una instalación.

El bootstrap ahora crea únicamente la primera cuenta cuando `usuarios` está
vacía, bajo el mismo bloqueo. No restablece contraseñas ni recrea privilegios
si ya existen usuarios. Tras ese alta inicial, retirar `ADMIN_BOOTSTRAP_PASSWORD`
del entorno por el procedimiento operativo autorizado. No se editó `.env`.
Si se pierde acceso a todos los administradores, no hay recuperación anónima:
se requiere intervención del operador autorizado fuera de este flujo.

Para ensayar la reversión administrativa, detener la API y usar exclusivamente
una base de pruebas autorizada indicada por `DATABASE_URL`. Desde `backend/`,
`python -m alembic downgrade 20260924_03` retira sólo la migración de cuentas;
`python -m alembic upgrade head` la reaplica. Verificar que usuarios y hashes se
conserven y que reaparezcan columna, índice y tabla de auditoría. El código actual
necesita el esquema actualizado para iniciar sesión. El downgrade elimina auditoría
y versiones de revocación: para restaurar el servicio después de revertir/reaplicar,
un operador autorizado debe invalidar los JWT anteriores mediante rotación de la
clave de firma. No se realizó esa operación ni se modificó `.env` en esta revisión.

En etapa 15 se probó aplicar→revertir→reaplicar la última migración en SQLite
ficticio con usuarios preexistentes y duplicados normalizados; la cadena Alembic
completa generó SQL PostgreSQL de subida/reversión sin conexión. La prueba real
opcional `test_postgresql_isolated_migration_integrity_revocation_and_concurrency`
se omite sin `SIGARD_TEST_POSTGRES_URL`. Exige base vacía y rol
`sigard_stage15_test`, host `127.0.0.1` y puerto distinto de 5432/5433. No crea ni
inicia un servidor: requiere autorización previa para un clúster descartable.
No se ejecutó en PostgreSQL en etapa 15; el servicio nativo existente no se
utilizó. En etapa 17 se ejecutó mediante el entorno descartable de abajo.
La prueba ahora exige exactamente 5435 y la identidad efímera del clúster;
no ejecutarla configurando una URL manual de una instalación existente.

<a id="ensayo-postgresqlpostgis-descartable--preparación-de-etapa-16"></a>

### Ensayo PostgreSQL/PostGIS descartable — etapa 17

Ejecutado con autorización específica, sólo con datos y geometrías ficticios.
Se reutilizó la imagen local `postgis/postgis:17-3.5`: **PostgreSQL 17.5 y
PostGIS 3.5.2**. Contenedor independiente `sigard-stage17-postgis`, sin Compose,
publicación exclusiva `127.0.0.1:5435:5432`, `--rm`, reinicio `no` y `tmpfs` en
`/var/lib/postgresql/data`, sin binds ni volúmenes compartidos.
No se consultó ni utilizó el servidor existente de 5432.

Referencia del procedimiento ejecutado en etapa 17, no una autorización vigente:
Docker debe permanecer apagado. Una repetición futura requiere autorización
específica; estos comandos no se ejecutaron durante la consolidación actual.
El ensayo requiere Docker ya disponible y los puertos 5435/5174 libres:

```powershell
.\backend\.venv\Scripts\python.exe -B backend/tests/postgis_disposable.py
# Opcional: mismo ensayo más navegador, Vite temporal y API propia.
.\backend\.venv\Scripts\python.exe -B backend/tests/postgis_disposable.py --browser
```

El navegador reutiliza Puppeteer instalado mediante `SIGARD_BROWSER_MODULE`
si no está resoluble normalmente; no instala dependencias. El ejecutor no inicia
Docker Desktop ni servicios existentes. Durante aquella revisión, iniciar Docker
reactivó automáticamente dos contenedores preexistentes de SIGARD. La revisión
posterior encontró el motor apagado y no pudo comprobar su estado individual;
el usuario decidió conservar Docker apagado. No se consultaron sus bases ni se
eliminaron recursos ajenos. Esta incidencia es distinta del aislamiento comprobado
del contenedor de pruebas; no queda autorización pendiente para iniciar Docker.

**Barreras antes de migrar:** rama exacta, puerto libre, nombre inexistente,
imagen local, identidad/etiqueta del contenedor, bind loopback y tmpfs exclusivo.
Sólo admite `postgresql+psycopg2`, host literal `127.0.0.1`, puerto **5435**,
rol ficticio `sigard_stage15_test` y las dos bases permitidas. Rechaza URL con
contraseña/query y cualquier otro destino, incluido 5432/5433. Limpia variables
libpq heredadas; contraseña y clave JWT se generan sólo en memoria/entorno de
procesos propios. `Settings` no carga `.env`. Un guard intercepta conexiones
PostgreSQL antes de abrir la red; después se comprueban usuario, base y
`cluster_name` único. No usa auto-creación de esquema en PostgreSQL.

Dos bases dentro de la misma instancia descartable:

- `sigard_stage16_schema`: cuatro revisiones en orden `20260819_01` →
  `20260923_02` → `20260924_03` → `20261020_04`; downgrade hasta base y
  reaplicación. Nueve tablas de aplicación, índices, relaciones, defaults,
  `token_version`, unicidad normalizada y auditoría. Las tablas auxiliares de
  extensiones no se confunden con tablas de SIGARD.
- `sigard_stage15_test`: vacía desde `template0`, sólo para la prueba existente
  de cuentas heredadas ficticias, migración 04/reversión/reaplicación, NOT NULL,
  unicidad y FK. No reutilizar bases con residuos.

**Resultado final: 56 pruebas aprobadas, cero fallidas/omitidas.** Incluye siete
destinos rechazados sin conexión, JWT vencido/firma inválida, roles, revocación,
desactivación, rotación/restablecimiento y persistencia tras otra instancia de API.
Desactivaciones concurrentes propias/cruzadas usan dos `pg_backend_pid()`
diferentes y conservan un administrador activo: 200/409 en propias y 200/401
en cruzadas. Otra prueba observa espera real mediante `pg_blocking_pids`, revoca
al actor durante ella y obtiene 401 tras liberar el advisory lock.

PostGIS: punto generado de reporte con SRID 4326, orden longitud/latitud;
polígono ficticio mediante SQLAlchemy, interior/borde, `ST_Contains`/`ST_Covers`,
rechazo de SRID incorrecto, restricción de población, índice GiST utilizado con
exploración secuencial deshabilitada para ese ensayo y proyección GeoJSON en
rutas públicas. No acredita rendimiento ni importación/integración completa
de la cartografía oficial de 263 radios.

**Nueve grupos de navegador aprobados**, sin excepciones JS/advertencias React,
a 1440/390 px: formulario → HTTP/FastAPI → PostgreSQL → seguimiento, revisión/
exportación y ciclo de cuentas. El harness redirige sus solicitudes a su API
loopback propia y usa Vite temporal en 5174. Las respuestas de negocio provienen
del backend real; sólo se conserva la inyección explícita de un error 503 para
probar reintento. No comprueba A/B ni carga sus artefactos en este modo, y bloquea
solicitudes externas. El frontend de producto y el comando habitual no cambian.

Defecto real corregido: el formulario completo enviaba `possible_duplicate_of`
vacío y PostgreSQL lo rechazaba por FK. `admin.update_report` normaliza únicamente
ese vacío a NULL; una prueba elimina una referencia previa y comprueba persistencia.
Sin cambios de contratos, dependencias o historial de migraciones.

Regresión: 87 backend aprobadas y seis omitidas por no disponer del clúster en esa
ejecución (cinco PostGIS y la prueba PostgreSQL existente, ejecutadas arriba);
una prueba focalizada posterior de errores/permisos también aprobada en SQLite.
Seguridad: 135 controles del repositorio y 15 de recursos frontend; 18 pruebas del
coordinador. Lint y recursos aprobados. No sumar selecciones solapadas como casos
únicos. El caso del árbol de procesos falló dentro del sandbox y pasó fuera sin
cambiar código. Se conservan advertencias de deprecación; no se entrenó ML.

Los intentos iniciales corrigieron el harness: representación tmpfs, sintaxis,
alcance de introspección y conversión de resultados SQLAlchemy. El primer navegador
expuso el defecto FK y falló antes de corregirlo. No se presentan esos intentos
como aprobados. Recibos/JUnit sin secretos: `backend/.tmp/postgis-integration/`;
navegador: `frontend/.tmp/stage17-browser-result.json`, excluidos de Git/Docker.

**Limpieza propia comprobada:** Vite/API/navegador propios cerrados; contenedor
identificado por ID/etiqueta eliminado junto a ambas bases en tmpfs. Puertos
5435/5174 libres, sin volúmenes de datos creados. Credenciales retiradas del entorno
propio, sin persistirlas. Sólo quedan pruebas, recibos y documentación; no se usan
`prune`, limpiezas generales ni `.env` de la instalación. La restitución de los dos
contenedores reactivados por Docker no pudo comprobarse individualmente con el
motor apagado. La verificación anterior se dio por terminada conservando ese
estado; no se afirma restauración global.


### Evidencia de etapa 14

`tests/test_admin_accounts.py` verifica altas/permisos, duplicados, validación
segura, reautorización y límites, revocación de tokens/contraseñas, última cuenta,
desactivaciones simultáneas y revocación durante espera, bootstrap, readiness y
migración reversible. Se usan bases SQLite ficticias y SQL PostgreSQL offline.
Las comprobaciones HTTP con navegador se ejecutan mediante
`npm.cmd --prefix frontend run test:accounts:browser`, con Vite ya activo y
`SIGARD_BROWSER_MODULE` apuntando a una instalación local existente de Puppeteer
si no está disponible por resolución normal de Node. No se añadió esa dependencia
al producto. El script inicia `tests/browser_admin_fixture.py` en un puerto
loopback libre, redirige sólo las solicitudes de prueba a esa API y elimina la
base temporal al cerrar. No lee `.env` ni utiliza la base de la instalación.

El ciclo interfaz→HTTP→persistencia se verificó completo con esa base descartable.
Docker/PostGIS no se iniciaron: migración, integración y bloqueo entre workers en
PostgreSQL operativo quedan pendientes. Ver resultados en la
[matriz funcional](../docs/mvp-functional-status.md).

## Pruebas y retención

Desde la raíz, para comprobar la proyección y las restricciones del análisis
experimental con fixtures ficticias:

```powershell
.\backend\.venv\Scripts\python.exe -B -m pytest backend/tests/test_experimental_results.py -q -p no:cacheprovider --basetemp backend/.tmp/analysis-pytest
```

```bash
pytest -q
python -m app.retention
```

En una validación anterior del backend se aprobaron **13 pruebas**,
correspondientes al alcance implementado en ese momento. Durante la etapa 11
se verificó una selección de **49 pruebas de backend**, con bases y artefactos
ficticios. Estas cifras describen el alcance de cada revisión y no acreditan
la totalidad de las pruebas existentes del proyecto. La migración también se
compiló en modo offline para PostgreSQL/PostGIS mediante Alembic.

La segunda orden debe programarse diariamente fuera del proceso web. El plazo
por defecto es 180 días. En Docker se ejecuta mediante el servicio temporal
`retention`; en producción debe configurarse un cron o tarea equivalente como
condición obligatoria de salida. El prototipo no tiene servidor de producción propio:
la tarea programada queda a cargo del despliegue institucional (estado registrado en
`docs/verificacion-final.md` §4).

Los límites antiabuso en memoria sirven para una sola instancia del MVP. Antes
de escalar horizontalmente deben reemplazarse por un almacén efímero compartido
con HMAC rotativo y vencimiento corto, sin guardar la IP completa.
