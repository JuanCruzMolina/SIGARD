# SPEC · Módulo «Situación actual» (admin) y mapa público por barrio

Versión: 1.0 · 30/11/2026 · Rama: `MapaSitActual-Admin`
Diseño de referencia: FigCraft, `C:\Users\santi\Documents\FigCraft\SIGARD-arquitectura.figcraft`,
página **AdminMapaSituacionActual**. Contiene los frames Fundamentos, A1–A4, B1–B3, C1–C5, D1–D3 y Notas.
Las decisiones del responsable se tomaron en la sesión del 30/11/2026, con preguntas de la skill `grilling`.

## 1. Objetivo y alcance

El objetivo es implementar, en iteraciones, las funcionalidades diseñadas para el issue «Funcionalidades
Ingesta»:

| Iteración | Funcionalidad | Pantallas |
|---|---|---|
| 0 | Barrios: digitalizar el plano DGEyC 2025 y crear la capa `neighborhoods` | — (base de A–D) |
| A | Mapa de situación actual (admin): casos como puntos, filtros, ventana de transmisión, clima por SE | A1–A4 |
| B | Carga manual de un caso | B1–B3 |
| C | Carga de casos desde Excel SISA | C1–C5 |
| D | Mapa público por barrio (delimitación + calor) y vista previa en el admin | D1–D3 |

**Fuera de alcance**
- Publicar datos reales en el mapa público.
- Activar el flag de publicación.
- Cambios en ML, en A/B o en V1/V2/V3.
- Geocodificar direcciones con servicios externos.
- Iniciar Docker o PostgreSQL.
- Push o merge.

## 2. Roles y protocolo de orquestación

| Rol | Modelo | Responsabilidad |
|---|---|---|
| **Orquestador** | Este chat · Opus 5.5, esfuerzo alto | Lee el SPEC y divide cada iteración en tareas. Lanza subagentes y revisa sus resultados. Hace los commits y consulta al responsable. No escribe el código de las funcionalidades. |
| **Constructor** | Subagente Haiku · `model: "haiku"`, `effort: "high"` | Implementa **una capa por vez**: backend con sus pruebas, después frontend contra ese contrato. No commitea. |
| **Verificador** | Subagente Opus · `model: "opus"`, contexto limpio | Revisa el diff contra el SPEC y escribe o ajusta las pruebas de regresión. Ejecuta las suites y comprueba la UI. Devuelve un veredicto con hallazgos. |

### 2.1 Ciclo de cada iteración

1. **Preparación (orquestador).** Relee la sección de la iteración y revisa `git status`. Redacta el brief del Haiku backend (plantilla en §2.2).
2. **Construcción del backend (Haiku).** Modelos, migración, endpoints y pruebas pytest. Devuelve la lista de archivos, los comandos que ejecutó con su resultado y las dudas que tenga.
3. **Revisión rápida (orquestador).** Lee el diff y corre las pruebas focalizadas. Si el contrato de la API difiere del SPEC, lo devuelve a Haiku.
4. **Construcción del frontend (Haiku).** Pantallas, servicio de API, pruebas `node --test` y script Puppeteer cuando corresponda.
5. **Verificación (Opus).** Usa el brief de §2.3 y responde `APROBADO` o `RECHAZADO`, con hallazgos ordenados por severidad.
6. **Corrección.** Si el veredicto es `RECHAZADO`, el orquestador pasa los hallazgos a un Haiku y Opus vuelve a verificar. El máximo es **2 vueltas**; si persisten fallas, el orquestador consulta al responsable.
7. **Cierre.**
   - Commits locales separados por responsabilidad: backend, frontend y docs (ver §12).
   - Informe al responsable con lo completado, las pruebas y los límites.
   - **Pausa hasta su OK** antes de la iteración siguiente.

### 2.2 Plantilla de brief para Haiku (constructor)

```
Rol: implementás la capa <backend|frontend> de la Iteración <X> del SPEC docs/specs/admin-situacion-actual.md (§<n>).
Leé primero: AGENTS.md, el SPEC §1–§3 y §<n>, y los archivos de referencia listados en esa sección.
Tareas: <lista concreta de archivos y comportamientos>.
Contrato: <endpoints/tipos exactos copiados del SPEC>.
Pruebas a escribir y ejecutar: <comandos exactos>.
Prohibido:
- commitear, hacer push o cambiar de rama;
- leer data/ (salvo lo que la tarea indique) o archivos *.private.*;
- iniciar Docker, PostgreSQL o servicios persistentes;
- agregar dependencias no listadas;
- tocar ML, A/B o V1/V2/V3.
Entregá:
- archivos tocados;
- comandos ejecutados con su salida resumida;
- desvíos del SPEC y su motivo;
- dudas abiertas.
```

### 2.3 Plantilla de brief para Opus (verificador)

```
Rol: verificador independiente de la Iteración <X>. No conocés la implementación: juzgá sólo contra el SPEC (§<n>) y AGENTS.md.
1. Revisá `git diff` / archivos nuevos. Buscá: incumplimientos del contrato, bugs, fugas de datos identificatorios,
   rutas sin get_current_admin, falta de auditoría, validaciones ausentes y textos que difieran del diseño.
2. Escribí o ajustá pruebas de regresión donde falte cobertura de los criterios de aceptación (§<n>.Aceptación).
3. Ejecutá: <suites de la iteración, ver §10>.
4. UI: levantá el fixture del navegador indicado y recorré las pantallas <frames>. Compará contra las capturas de referencia
   (el orquestador adjunta las rutas PNG exportadas temporalmente de FigCraft al scratchpad).
Devolvé: veredicto APROBADO/RECHAZADO, hallazgos (archivo:línea, severidad, escenario de falla), pruebas agregadas y resultados.
No commitees.
```

## 3. Restricciones transversales

Aplican a todas las iteraciones y se suman a `AGENTS.md`.

- **Datos ficticios para desarrollo y pruebas.** Fixtures generadas con semilla fija, marcadas como ficticias, ajenas a cartografía real de casos y **nunca** escritas en `frontend/public`.
  - Direcciones del tipo «Calle Ficticia N».
  - Coordenadas aleatorias dentro de `CITY_BOUNDS`.
- **Carga real sólo local.** Se usa un SQLite dedicado en `data/interim/situacion_actual/situacion_actual.db` (`DATABASE_URL`), fuera de Git. Las pruebas siempre usan SQLite temporal.
- **Sin datos identificatorios.** Nunca se persisten apellido, nombre, documento, teléfono ni fecha de nacimiento, y la API los rechaza. Esto aplica a toda la ingesta (B y C).
- **La ubicación exacta es sólo para el admin.** Las rutas públicas devuelven agregados por barrio con umbral (D) y nunca coordenadas de casos.
- **Límites de la ciudad.** Se reutiliza `CITY_BOUNDS` / `inside_city` de `backend/app/reports.py:17-29` (lat −29.53 a −29.34, lng −66.98 a −66.76) y no se crean rangos nuevos.
- **Semana epidemiológica.** Se usa la regla del calendario validado `ar-snvs-2020-2026-v1` (`docs/official-calendar.md`, `ml/src/sigard_ml/official/calendar_rules.py`).
  - Se porta a `backend/app/epi_calendar.py` sin importar ML desde el backend.
  - Pruebas con los límites anuales documentados, por ejemplo 28/12/2025 → SE53/2025.
- **Rutas admin.**
  - Todas dependen de `get_current_admin` y llevan `Cache-Control: no-store`, ya aplicado por `main.py`.
  - CORS sólo admite `GET, POST, PATCH`, así que los borrados son cambios de estado por `PATCH`.
- **Auditoría** en una tabla propia, `confirmed_case_audit`, con el patrón `{"from","to"}` de `backend/app/admin.py:157-195`. Se agrega a las listas cerradas de `backend/app/admin_audit.py`.
- **Exportaciones CSV** con `safe_cell`, como en `admin.py:97-137`.
- **Rutas públicas nuevas** se agregan al set `PUBLIC` de `backend/tests/test_route_authorization.py`.
- **Dependencias nuevas autorizadas:**
  - `openpyxl` y `python-multipart` en `backend/requirements.runtime.txt` y en el lock (Iteración C);
  - entorno propio `tools/barrios/requirements.txt` con numpy, Pillow, opencv-python-headless, shapely y pyproj (Iteración 0). `pytest` también figura ahí porque la §10 corre `tools/barrios/tests` en ese venv.
  - No se admite ninguna otra.
- **UI.** Tokens de `frontend/src/App.css` (IBM Plex, navy/teal), componentes de `AdminUI.jsx` y textos en español rioplatense como en el diseño.
  - Objetivos táctiles de 44 px, foco visible y etiquetas visibles.
  - El estado nunca se comunica sólo con color.

## 4. Modelo de datos (Alembic · cadena principal)

Una migración por iteración: `backend/migrations/versions/2026MMDD_0N_<nombre>.py`, encadenada al head actual, que desde la Iteración A es `20261201_02` (antes `20261201_01`, desde la Iteración 0; y `20261114_06` antes).
- Hay que actualizar el head en `backend/tests/postgres_migration_check.py:107,169`.
- La geometría usa `PortableGeometry` (`backend/app/models.py:31-42`).
- La verificación con PostGIS queda **pendiente y declarada**: no se inicia Docker.

| Tabla (iteración) | Columnas principales |
|---|---|
| `neighborhoods` (0) | `id`, `code` (único, slug), `name`, `source` (`"DGEyC 2025 · digitalización aproximada"`), `source_version`, `geom` (MultiPolygon 4326), `area_m2`, `review_status` (`ok\|dudoso`) |
| `confirmed_cases` (A) | `id`, `latitude`, `longitude`, `address` (≤160, sin datos personales), `neighborhood_id` (FK, nullable), `confirmed_on` (date), `symptoms_on` (date, null), `notified_on` (date, null), `epi_year`, `epi_week`, `classification` (`confirmado`), `origin` (`manual\|excel_sisa`), `batch_id` (int null, sin FK hasta C), `source_row` (int null), `status` (`activo\|retirado`), `is_fictitious` (bool), `created_by`, `created_at`, `updated_at` |
| `confirmed_case_audit` (A) | `id`, `case_id` (null en `weather_upsert`), `actor_id`, `action` (`create\|update\|withdraw\|import\|view_detail\|weather_upsert`), `changes_json`, `created_at` |
| `weekly_weather` (A) | `id`, `epi_year`, `epi_week` (único por año+SE), `temp_max`, `temp_min`, `temp_mean`, `rain` (bool), `rain_days` (null), `humidity_mean`, `source` (texto, puede ser «Pendiente de definir»), `updated_by`, `updated_at` |
| `case_import_batches` (C) | `id`, `code` (`SISA-AAAA-MM-DD-NN`), `file_name`, `file_sha256`, `rows_read`, `rows_valid`, `rows_error`, `rows_duplicate`, `ignored_columns` (JSON de nombres, sin valores), `status` (`validado\|importando\|importado\|fallido`), `created_by`, `created_at`, `finished_at` |

**Semana epidemiológica.** `epi_year` y `epi_week` son obligatorios y se derivan de `confirmed_on` con el calendario verificado; no se guardan casos con fecha fuera de ese calendario (ver §6, «Calendario fuera de rango»).

**Sin datos personales.** Ninguna tabla tiene columnas de identidad, y `address` se valida con `clean_anonymous_text` (`backend/app/schemas.py:11-22`).

**Barrio del caso.** Se calcula al guardar con punto-en-polígono sobre `neighborhoods`:
- SQLite: ray casting en Python puro sobre el GeoJSON (el backend no tiene Shapely), con caché de polígonos y filtro por bbox (`backend/app/geo_utils.py`).
- PostGIS: `ST_Contains`.
- Si no hay coincidencia, queda `null` y se marca «sin barrio».

## 5. Iteración 0 · Barrios digitalizados

**Estado (30/11/2026).** Implementada en SQLite; la verificación con PostGIS queda pendiente. Ver [docs/barrios-dgeyc-2025.md](../barrios-dgeyc-2025.md) para procedencia, método, límites y regeneración.

Resultado de la capa publicada: 296 polígonos (247 `ok` y 49 `dudoso`), georreferenciación afín de orden 1 (UTM 19S, EPSG:32719) con 8 puntos de control de OpenStreetMap y RMSE de 18,99 m, medido sobre esos mismos puntos. La superposición sobre OSM de esta versión (UTM 19S) fue aprobada por el responsable el 30/11/2026. Los límites son aproximados y no oficiales.

Desviaciones respecto del plan original:
- **Puntos de control:** 8, no los 10 a 15 previstos. El ajuste afín exige al menos 6.
- **Nombres:** los rótulos se leyeron visualmente y se revisaron, no con lectura automática. La lectura de rótulos queda en `data/interim/barrios/labels.csv` (fuera de Git), y los nombres dudosos se marcan en `review_status`.
- **Recuento:** 296 polígonos, frente a unos 280 estimados al inicio. Todavía no se cotejó con la leyenda.
- **Leyenda:** JULIO CESAR CORZO y LA QUEBRADA no se hallaron en el mapa; falta justificarlos.

Los criterios de aceptación de esta sección se verifican en el informe de verificación. No se dan por cumplidos los que dependen de pendientes abiertos: revisión de los 49 `dudoso`, licencia con la DGEyC y PostGIS.

**Fuente.** `C:\Users\santi\Downloads\ciudad de la rioja por barrios 2025.jpg` (23424×17716 px, DGEyC 2025, unos 280 barrios). Se copia sin cambios a `data/raw/barrios/dgeyc_barrios_2025.jpg`, con un `procedencia.json` que registra SHA-256, fecha, fuente y licencia a confirmar.

**Herramienta.** `tools/barrios/`, con venv propio en `tools/barrios/.venv`, que no se versiona y requiere el OK del responsable para descargar de PyPI. Pasos del script:

1. **Segmentación** por color en mosaicos, con detección de bordes blancos (calles) y regiones de color homogéneo. Salida intermedia en `data/interim/barrios/`.
2. **Vectorización y limpieza:** se descartan regiones menores a un umbral, se simplifica (Douglas-Peucker) y se cierran huecos de calles fusionando regiones vecinas del mismo color.
3. **Georreferenciación.**
   - El orquestador propone entre 10 y 15 puntos de control (plazas, cruces de avenidas) con coordenadas de OpenStreetMap.
   - Se ajusta una transformación afín o polinómica de orden 1–2 y se informa el RMSE en metros.
   - **El responsable valida** una superposición sobre OSM.
4. **Nombres.**
   - Se recorta cada polígono y Opus lee el rótulo y lo cruza con la leyenda del plano.
   - Los nombres sin coincidencia exacta quedan como `review_status="dudoso"` en una tabla CSV.
   - **El responsable revisa** esa tabla.
5. **Salida.** `frontend/public/data/barrios_la_rioja_2025.geojson` (EPSG:4326), con `properties: {code, name, review_status}` y un objeto `metadata` que incluye fuente, versión del script, RMSE, fecha y la leyenda «límites aproximados».
   - Se agrega a `.gitignore` (excepción) y a `frontend/security/public-assets.json`.

**Backend.**
- Modelo y migración de `neighborhoods`.
- Importador `backend/app/neighborhood_import.py`, que funciona como CLI y como función e importa de forma idempotente por `code`.
- Rutas:
  - `GET /api/v1/admin/situation/neighborhoods`: GeoJSON y lista para selects.
  - `GET /api/v1/public/neighborhoods`: sólo delimitación, pública. Se agrega a `PUBLIC`.

**Aceptación**
- [ ] Hay entre 250 y 300 polígonos válidos (`is_valid`), sin superposiciones mayores a 1 % del área.
- [ ] RMSE de georreferenciación ≤ 60 m, informado.
- [ ] Todos los barrios de la leyenda están presentes o justificados.
- [ ] Los barrios `dudoso` se listan para revisión.
- [ ] Superposición sobre OSM aprobada por el responsable.
- [ ] Importador idempotente, con prueba pytest sobre un GeoJSON ficticio de 3 barrios.
- [ ] `test:security` en verde con el nuevo asset en la allowlist.

## 6. Iteración A · Mapa de situación actual (A1–A4)

**Estado (01/12/2026).** Implementada en SQLite (backend y frontend); la verificación en PostGIS queda
pendiente. Las pruebas y sus resultados están en el informe de verificación.

**Nota (08/12/2026).** El selector de semanas con casos, el año completo (`?anio=AAAA`) y «Ver en el mapa» tras importar
se definen en `docs/specs/situacion-semanas-historicas.md`; donde esta sección describa el selector de semana, rige esa SPEC.

Decisiones tomadas en la implementación:
- **Fecha de referencia:** `min(confirmed_to, hoy)` si se envía; si no, `min(sábado de la SE pedida, hoy)`; si no, hoy (UTC−3 fijo). Una SE futura colapsa a hoy (no se rechaza) y un `confirmed_to` futuro se acota a hoy. Un `confirmed_from` posterior a hoy responde 422.
- **Con «Hasta».** El selector de SE queda fijo y muestra la SE de la referencia efectiva. El KPI «Semana epidemiológica», el selector y la tarjeta de clima muestran esa misma SE. Sin «Hasta» vuelve a mostrar la SE elegida.
- **Fechas de los filtros.** «Desde» y «Hasta» no admiten fechas posteriores a hoy (`max` en la pantalla y 422 en la API).
- **Encabezado.** En escritorio (≥ 1024 px) las acciones quedan a la derecha del título y la insignia «Datos ficticios» va en la línea de migas. El título conserva al menos 360 px y el bloque de acciones mide como máximo 320 px (su nota se parte); si no entran en una fila, las acciones pasan debajo del título en lugar de comprimirlo. Es una variante local de `ui-screen-header`.
- **Encuadre del mapa.** Se reencuadra al cambiar los datos, los filtros o el breakpoint de 768 px. Un cambio de tamaño de la ventana sólo reencuadra si el usuario todavía no desplazó ni acercó el mapa (p. ej. al ocultarse la barra de direcciones en móvil se conserva su vista).
- **`include_outside_window`:** lista los casos de los 30 días previos a la referencia, con `in_window: false`.
- **Respuestas:** incluyen `is_fictitious`. Los nombres de campos quedan en inglés (`epi_year`, `start`, `end`,
  `at`, `rows`) y las respuestas añaden `reference_date` y `window_days`.
- **Auditoría:** `view_detail` al abrir un caso; `weather_upsert` para el clima, con `case_id` nulo y año y SE en
  `changes_json`. `create` e `import` llegan con B y C.
- **Pantalla:** «Cargar caso» y «Subir Excel SISA» quedan deshabilitados hasta B y C. «Editar» queda diferido a B:
  la API ya acepta el `PATCH` de dirección, barrio y fechas, pero la pantalla no lo ofrece. `batch_code` es nulo hasta C.

- **Calendario fuera de rango.** Desde el 03/01/2027 (hoy fuera de `ar-snvs-2020-2026-v1`, con límite `2027-01-02`) el resumen sin filtros responde 200 con `current_epi_week: null` y `calendar_limit: {verified_until, version}`; la pantalla muestra un aviso, deshabilita el selector de SE y pide los casos por fecha. No se extrapola: cargar o editar un caso con fecha posterior al límite requiere ampliar el calendario (decisión pendiente de la fuente oficial 2027). El `PATCH` con esa fecha responde 422 con un mensaje que indica el 02/01/2027 y el calendario oficial 2027.
- **Coherencia SE–fecha.** `PATCH` con `epi_year`/`epi_week` responde 422 si la SE no contiene la fecha de confirmación resultante (la enviada o la existente).
- **Clima.** `rain=false` con días de lluvia y `rain=true` con 0 días responden 422. La media calculada se acota a [mín, máx] tras redondear. La pantalla no envía días cuando no llovió.

Pendientes: PostGIS (migración y `ST_Contains`), validación de la ventana de 8–12 días (por defecto 10) y fuente
oficial del dato de clima (por defecto «Pendiente de definir»).

**Backend** (`backend/app/situation.py`, prefijo `/api/v1/admin/situation`)

| Método y ruta | Comportamiento |
|---|---|
| `GET /cases` | Filtros `epi_year`, `epi_week`, `confirmed_from`, `confirmed_to`, `window_days` (8–12, por defecto 10), `neighborhood_id`, `status` (por defecto `activo`) y `include_outside_window` (bool). Devuelve `{items:[{id, latitude, longitude, address, neighborhood:{id,name}, confirmed_on, epi_year, epi_week, window_ends_on, in_window, origin, batch_code, source_row}], total}`. `window_ends_on = confirmed_on + window_days`. |
| `GET /cases/{id}` | Detalle; registra la auditoría `view_detail`. |
| `PATCH /cases/{id}` | Edita dirección, barrio y fechas; `status: "retirado"` equivale a «Quitar del mapa». Aplica `model_validator` («al menos un cambio») y auditoría. |
| `GET /summary` | Indicadores: `active_in_window`, `current_epi_week` {año, SE, inicio, fin} o `null` fuera del calendario, `calendar_limit` {`verified_until`, `version`}, `neighborhoods_with_cases` / `neighborhoods_total` y `last_load` {cuándo, origen, filas}. Acepta los mismos filtros de período. |
| `GET /weather/{epi_year}/{epi_week}` | Clima de la SE, o 404 si no hay. |
| `POST /weather` | Upsert (CORS no admite `PUT`) por (año, SE). Valida `temp_min ≤ temp_mean ≤ temp_max`, humedad entre 0 y 100, `rain_days` entre 0 y 7 y su coherencia con `rain`. Calcula `temp_mean` por defecto (acotada al rango) si no viene. Registra auditoría. |

En esta iteración también se implementan `epi_calendar.py` (§3) y el seed ficticio `backend/tests/situation_fixture.py`, con 30 casos y clima de 2 semanas.

**Frontend**
- **Sección del menú.** Entrada `situacion` en `ADMIN_SECTIONS` (`frontend/src/services/adminShell.mjs`), en el grupo `operacion`, después de Inicio, con icono de pin.
  - Ruta `/admin/situacion` en `AdminArea.jsx`.
  - Actualizar `frontend/security/admin-shell.test.mjs`.
- **Componentes.** `pages/AdminSituacion.jsx` con:
  - `ScreenHeader`, una fila de indicadores y filtros (`SE`, `Confirmados entre`, ventana segmentada 8–12 con la etiqueta «A validar», `Barrio`);
  - mapa Leaflet con OSM, centro `[-29.418, -66.856]` y zoom 13, con capas de casos y de barrios que se pueden apagar y la leyenda del diseño;
  - panel lateral con la tarjeta «Clima · SE N», la lista de casos en ventana y el detalle del caso seleccionado (A2).
- **Estados.** Vacío (A3), caso seleccionado (A2) y modal «Cargar clima» (A4).
- **Servicio.** `services/situation.mjs`, con el patrón de `citizenReports.js` (`apiRequest`, `adminHeaders`).
- **Pines.** Activo, fuera de ventana (con trazo punteado) y seleccionado (con halo): forma y color, como en el diseño.

**Aceptación**
- [ ] Sin token, todas las rutas responden 401; la prueba de autorización está en verde.
- [ ] La ventana 8–12 se respeta y los valores fuera de rango responden 422.
- [ ] `in_window` es correcto en los bordes (día 0, día N y día N+1).
- [ ] La SE coincide con el calendario validado en los bordes anuales 2025/2026.
- [ ] Clima: upsert único por SE, validaciones y auditoría.
- [ ] La UI muestra A1–A4 con datos del fixture; Puppeteer recorre seleccionar caso, vaciar filtros y guardar clima.
- [ ] `lint` y `build` en verde.

## 7. Iteración B · Carga manual (B1–B3)

**Backend.** `POST /api/v1/admin/situation/cases` recibe `{latitude, longitude, address, neighborhood_id?, confirmed_on, symptoms_on?, epi_year?, epi_week?, classification:"confirmado"}`. Validaciones:

| Validación | Error si no se cumple |
|---|---|
| `inside_city` | «Fuera de la ciudad» |
| `confirmed_on ≤ hoy` (zona `America/Argentina/Cordoba`) | — |
| `symptoms_on ≤ confirmed_on` | — |
| `address` sin datos personales | — |
| `extra="forbid"`: cualquier campo de identidad | 422 |

- El barrio se sugiere con punto-en-polígono si no viene.
- La SE se calcula si no viene; si viene editada, se acepta y se audita.
- Crea `origin="manual"` y registra auditoría `create`.
- `GET /api/v1/admin/situation/neighborhoods/locate?lat&lng` devuelve el barrio sugerido.

**Estado del backend (01/12/2026).** Implementado en SQLite (`backend/app/situation.py`, `situation_schemas.py`,
`tests/test_situation_create.py`). Sin migración: las columnas de A bastan. La verificación en PostGIS queda
pendiente, igual que en A. El frontend de B se documenta más abajo.

Decisiones tomadas en la implementación:
- **Errores por campo.** Las validaciones de contenido se hacen en la ruta y responden 422 con
  `detail: [{loc: ["body", campo], msg, type}]`, un error por campo. No se usa `RequestValidationError`
  porque el handler de validación del admin reemplaza su mensaje por uno genérico. Los errores de tipo y los
  campos no admitidos (`extra="forbid"`) reciben ese mensaje genérico, que no repite el valor enviado.
- **Barrio.** Si `neighborhood_id` viene ausente o `null`, se sugiere con `locate_neighborhood`, así que el
  POST no puede dejar un caso «sin barrio» si el punto cae en uno. Para quitarlo se usa el `PATCH`.
- **Clasificación.** `classification` es obligatorio y sólo admite `confirmado`.
- **SE.** Si no se envía, se calcula y la auditoría registra `epi_week_source: "calculada"`. Si se envía
  coherente, se acepta y se registra `"manual"`. Enviar sólo uno de `epi_year`/`epi_week` responde 422 en el
  campo que falta. Si la fecha queda fuera del calendario verificado, responde 422 con el mismo mensaje
  que el `PATCH`.
- **Auditoría `create`.** `changes_json` tiene `to` (dirección, barrio, fechas, SE y estado, sin coordenadas)
  y `epi_week_source`. `admin_audit.py` ya lista la acción `create`.
- **Locate.** Fuera de la ciudad responde 200 con `inside_city: false` y `neighborhood: null`; fuera del rango
  global de coordenadas responde 422.
- **Resumen.** Sin cambios: `last_load` ya devuelve `origin: "manual"` con `rows: null`.

**Frontend.** `pages/AdminSituacionCargar.jsx` en `/admin/situacion/cargar`, con tres secciones numeradas, como en el diseño:
1. **Ubicación.** Mini-mapa con pin arrastrable; reutilizar el patrón `useMapEvents` de `components/CitizenReportForm.jsx`.
   - Campo para pegar un enlace o coordenadas, con un parser en `services/coordinates.mjs` que admite:
     - Google Maps `@lat,lng` y `?q=lat,lng`;
     - OSM `#map=z/lat/lng` y `?mlat=&mlon=`;
     - texto `lat, lng`.
   - Latitud y longitud editables.
   - Las tres formas quedan sincronizadas.
2. **Domicilio y barrio.** Barrio sugerido, que se puede cambiar.
3. **Fechas.** SE calculada (editable), clasificación y la vista previa «Visible hasta…».
- **Validación al salir del campo**, con resumen de errores (B2) y lista lateral «Antes de guardar».
- **Éxito (B3)** con «Ver en el mapa» y «Cargar otro caso».

**Estado del frontend (01/12/2026).** Implementado: parser `services/coordinates.mjs`; cliente y validaciones en `services/situation.mjs`; hook compartido `components/useLoad.js`; mini-mapa `components/SituationLocationMap.jsx`; pantalla `pages/AdminSituacionCargar.jsx` (alta y edición) y sus rutas en `AdminArea.jsx`. «Cargar caso» queda habilitado en A (encabezado y estado vacío) y «Editar» aparece en el detalle del caso. Verificación: `npm run test:situation`, `npm run test:situation:cargar:browser` (SQLite descartable, datos ficticios), y la prueba focalizada de `backend/tests/test_situation_create.py` (41 pruebas).

Decisiones tomadas en la implementación:
- **Enlaces.** `parseCoordinates` reconoce Google Maps (`@lat,lng`, `?q=`, `?ll=`, `?query=`), OSM (`#map=zoom/lat/lng`, `?mlat=&mlon=`) y texto `lat, lng` (también `lat lng`, con el signo «−»). Los enlaces cortos y los que no traen coordenadas responden «Sin coordenadas en el enlace»; no se resuelven por red.
- **Límites de la ciudad.** Se reutiliza `REPORT_BOUNDS` de `services/citizenReportValidation.mjs`, que son los de `CITY_BOUNDS` del backend; no se crean rangos nuevos.
- **SE.** El frontend la calcula con `epiWeekOf` (la regla de `epi_calendar.py`) y el backend la valida. Una SE elegida a mano que no contiene la fecha se marca en el campo antes de enviar. Una fecha posterior a `verified_until` no se acepta.
- **Barrio.** Se sugiere con `GET /neighborhoods/locate` 400 ms después del último cambio de ubicación, cancelando la consulta anterior. Un cambio de ubicación vuelve a sugerir el barrio (salvo en la edición). «Sin barrio» no se admite al cargar; en la edición sí (`neighborhood_id: null`). Excepción: si la base no tiene barrios cargados, el barrio no se exige y el caso se guarda sin barrio (el formulario lo avisa). La demo (`dev:demo`) importa la capa pública al iniciar.
- **Errores.** La validación del cliente replica las reglas de la API (ciudad, fecha futura, calendario, DNI, teléfono o correo en la dirección). Los 422 por campo del servidor se muestran en el mismo campo: `apiRequest` expone ahora `error.detail` sin cambiar el mensaje.
- **Insignia «Datos ficticios».** En la carga aparece si `GET /cases?include_outside_window=true` (los 30 días previos a hoy) trae casos ficticios; en la edición, si el caso lo es. Es el mismo criterio de A, aplicado a lo que la pantalla puede ver sin elegir una SE.
- **Edición.** Ubicación de sólo lectura; se envían sólo los campos cambiados y la SE sólo si el usuario la eligió. Al guardar vuelve al mapa con `?caso=ID&se=AAAA-SE` y un aviso por estado de navegación.
- **Ver en el mapa.** Usa `?caso=ID&se=AAAA-SE`; la pantalla A lee esos parámetros para preseleccionar el caso y su SE. La ventana elegida en A no viaja por URL.
- **Vista previa.** Usa la ventana por defecto de 10 días.
- **Fecha de síntomas.** No se muestra porque el diseño no la incluye; la API la acepta y la pantalla no la envía.
- **Desvíos del SPEC:** ninguno en el alcance de B. Los límites nuevos quedan en `docs/tecnica/limitaciones.md`, ítems 19 y 20.

**Aceptación**
- [x] Parser de coordenadas con pruebas `node --test`: al menos 8 formatos válidos y 5 inválidos, incluido «sin coordenadas en el enlace».
- [ ] Coordenadas fuera de `CITY_BOUNDS`, fecha futura o con datos personales → 422 con mensaje por campo.
- [ ] El barrio sugerido coincide con el polígono que contiene el punto (prueba con 3 barrios ficticios).
- [ ] La auditoría `create` registra el actor.
- [x] Puppeteer cubre B1 → guardar → B3 y B2 con errores.

## 8. Iteración C · Excel SISA (C1–C5)

**Backend** (agrega `openpyxl` y `python-multipart`)

1. `POST /api/v1/admin/situation/imports/preview` (multipart, archivo `.xlsx` de hasta 10 MB y 20.000 filas de datos en la hoja elegida; al superar el tope la lectura se corta y responde 422):
   - Lee **en memoria** con `openpyxl.load_workbook(read_only=True, data_only=True)`. **No escribe el archivo en disco.**
   - Detecta la fila de encabezado; puede portar la lógica de `ml/src/sigard_ml/official/excel.py` sin importarla.
   - Normaliza los nombres (sin tildes, minúsculas) y mapea con los alias de `ml/src/sigard_ml/official/settings.py:44-69`, portados a `backend/app/sisa_columns.py`.
   - **Las columnas de identidad no se leen:** se registran sólo sus nombres en `ignored_columns`.
   - Valida cada fila. Estados posibles: `valida`, `error` (sin coordenadas ni domicilio, fecha inválida o futura, fuera de la ciudad) y `duplicada` (mismo punto redondeado a 5 decimales y misma fecha de confirmación, dentro del archivo o contra la base).
   - Crea un `case_import_batches` en estado `validado`.
   - Guarda las filas normalizadas en `case_import_rows`, **sin columnas de identidad** ni valores crudos que no hayan pasado la validación (ver «Domicilio»).
   - Devuelve `{batch, mapping:[{source, target, status}], counts, rows:[…primeras 200…]}`.
2. `PATCH /imports/{batch_id}/mapping`: corrige la asignación de una columna y revalida, sólo si el lote sigue `validado` (escritura bloqueada sobre el lote; si cambió, 409).
3. `POST /imports/{batch_id}/confirm`: importa las filas válidas con `origin="excel_sisa"`, `batch_id` y `source_row`, y registra auditoría `import`. Es idempotente: un lote importado no se reimporta. El reclamo (`validado` → `importando`), la revalidación de duplicadas y la importación van en una sola transacción. Al terminar, las filas válidas salen del staging.
4. `GET /imports/{batch_id}`: estado y progreso. Si la importación es síncrona, el progreso se informa al terminar.
5. `GET /imports/{batch_id}/errors.csv`: reporte de errores con `safe_cell`, sin columnas de identidad.
6. `GET /imports`: últimas cargas.
7. `GET /imports/template.xlsx`: plantilla con los encabezados aceptados, generada con openpyxl.

**Estado del backend (01/12/2026, formato real de SISA).** Implementado en SQLite (`backend/app/situation_imports.py`,
`sisa_workbook.py`, `sisa_rows.py`, `sisa_columns.py`; migración `20261201_03_case_imports`; pruebas
`tests/test_situation_imports.py` con el fixture `tests/sisa_fixture.py`). Las reglas de caso de B están en
`situation.case_rules`, compartida por la carga manual y la importación. La verificación en PostGIS queda pendiente, igual
que en A y B. El frontend de C está en `AdminSituacionExcel.jsx` (ver «Estado del frontend»).

Decisiones tomadas en la implementación:
- **Hojas.** `preview` acepta el campo de formulario `sheet`. Sin él se elige la primera hoja con coordenadas con valores;
  si ninguna, la primera con columnas de coordenadas en el encabezado; si no, la primera con encabezado reconocido. Así
  «Revision» (sin coordenadas) no se usa salvo que se pida. La respuesta trae `sheet` (la usada) y
  `sheets: [{name, recognized, has_coordinates}]`. `has_coordinates` exige un encabezado de coordenadas y al menos una
  celda no vacía en esas columnas; nunca devuelve sus valores. El lote guarda la hoja (`sheet_name`). Cambiar de hoja es
  reenviar el archivo con otro `sheet`, que crea un lote nuevo: el archivo no se guarda.
- **Fecha de referencia (decisión del responsable, 01/12/2026).** Todo caso importado por Excel tiene
  `confirmed_on = symptoms_on = FIS`, y el lote guarda `reference_date_source = "fis"`. La columna de confirmación y la de
  notificación no se importan. Sin columna FIS, el archivo responde 422 «Falta la columna Fecha de inicio de síntomas
  (FIS)». Una FIS vacía, inválida, futura o fuera del calendario verificado es un error de fila.
  **Nota:** esta regla se amplía por fila: si la FIS falta, la fecha de referencia es la de toma de muestra y `symptoms_on` queda
  vacío. Ver [fecha-toma-muestra.md](fecha-toma-muestra.md).
- **Coordenadas.** Campos `latitude`/`longitude` (alias `geocod_latitud`, `geocod_longitud`) y `coordinates`, la columna
  combinada (`geocod_latitud_longitud`, `georreferencia`, `coordenadas`, `lat long`, `latitud longitud`) con «lat, lng» o
  «lat; lng», y «−» como signo. Una fila usa las separadas si trae ambas; si no, la combinada. Combinada no numérica:
  «Coordenadas inválidas». Separada no numérica: «Coordenadas no numéricas».
- **Domicilio.** `street` (`Calle Domicilio`) y `street_number` (`Numero Domicilio`, entero o texto) se concatenan. Si no
  hay calle, vale `address` (`geocod_direccion_normalizada` o `Domicilio`). El texto compuesto pasa por
  `clean_anonymous_text` y el límite de 160 caracteres. `Numero Domicilio` pasa por `clean_anonymous_text` y debe tener hasta 10
  caracteres alfanuméricos («123», «123 B», «S/N»). Lo que no cumple, o trae un teléfono, DNI o correo, se guarda como
  `{"v": null, "bad": motivo}` sin el valor, y la fila es un error. Lo mismo para calle y dirección normalizada, que sólo
  guardan el texto validado.
- **SE de la FIS.** `epi_week_fis` (`Semana Epi FIS`): un número (o float entero) debe coincidir con la SE calculada de la
  FIS; si no, «La SE FIS no coincide con la fecha». Un texto no numérico se ignora. La comparación es sólo con la SE, nunca
  con el año calendario (SE 52/53 en enero y SE 1 en diciembre).
- **Clasificación.** `classification` (`CLASIFICACION CASO`): «caso confirmado» o «confirmado» son válidas; otro valor,
  «No es un caso confirmado»; vacío, «Sin clasificación». Sin columna, se asume confirmado.
- **Identidad y no usadas.** `Id Evento caso` y `Grupo etario diagnóstico` son identidad: no se leen y su nombre canónico
  queda en `ignored_columns`. Las columnas reconocidas sin uso (localidad, departamento, provincia, país, sitio de
  adquisición, fechas de confirmación y de notificación, `geocod_*` no usadas) y las no reconocidas no se leen. Sus
  encabezados, sólo nombres, van en `unused_columns` y en `mapping_json`; nunca sus valores. Sustituye a la versión
  anterior, que los identificaba como «Columna N».
- **Duplicadas.** Punto a 5 decimales y FIS (la fecha de referencia). Se comparan con toda la base, también con los casos
  retirados, y se revalidan al confirmar, dentro de la misma transacción del reclamo. Dos lotes distintos confirmados a la vez
  sobre PostgreSQL pueden no detectar el duplicado entre ellos (límite en `limitaciones.md`, ítem 26).
- **Staging.** Al confirmar, las filas válidas se borran de `case_import_rows` (ya son casos). Error y duplicadas se conservan
  para `errors.csv`, con sólo celdas ya validadas. Los lotes validado o fallido de más de 7 días se purgan, con su staging,
  al crear un lote nuevo; un lote importado no se purga.
- **Límite de filas.** Más de 20.000 filas de datos en la hoja elegida responde 422 «El archivo supera 20.000 filas; dividilo en
  partes.» y no crea lote.
- **Remapeo.** `PATCH /imports/{id}/mapping` recibe `{target, column}`. Targets válidos: `latitude`, `longitude`,
  `coordinates`, `street`, `street_number`, `address`, `symptoms_on`, `epi_week_fis`, `classification`. Sólo admite una
  columna del mismo campo: la combinada no sirve para latitud ni al revés. Identidad, columnas no usadas e inexistentes
  responden 422. Fuera de `validado`, 409.
- **Plantilla.** Encabezados `Calle Domicilio`, `Numero Domicilio`, `geocod_latitud`, `geocod_longitud`,
  `Fecha de inicio de síntomas`, `Semana Epi FIS`, `CLASIFICACION CASO`. Sin identidad.
- **CSV de errores.** `fila, estado, motivo, latitud, longitud, domicilio, fis`, con `safe_cell`.
- **Sin cambios.** Staging `case_import_rows`, lectura en memoria, confirmación idempotente con reclamo atómico, auditoría
  `import` sin valores de casos, `last_load` por lote, `is_fictitious = false` y las fórmulas leídas con su valor calculado.

**Frontend.** `pages/AdminSituacionExcel.jsx` en `/admin/situacion/excel`, con stepper de 3 pasos:
1. **Subir.** Zona de arrastre, «Columnas que se usan», «Se ignoran al importar» y «Últimas cargas».
2. **Mapeo y validación.** Tabla de mapeo con selects, contadores, pestañas y tabla de filas con su motivo.
3. **Importar y resultado.** Barra de progreso, resultado y descarga del reporte.

Estados de error: formato no admitido y faltan columnas obligatorias (C2).

**Estado del frontend (corrección de C).** La tarjeta del archivo envuelve el nombre y los controles: a 390 px el nombre ocupa
la fila completa y hoja y botón van debajo (`excel-file-actions`); el nombre se corta antes de la extensión. El stepper lleva
línea entre pasos desde 560 px. «Id Evento caso» y «Grupo etario diagnóstico» tienen su rótulo en `IDENTITY_LABELS`.
Verificación: `test:situation` (`situation-excel.test.mjs`) y `test:situation:excel:browser`, que mide el nombre a 390 px (≥150 px)
y los controles recortados.

**Estado del frontend (01/12/2026).** Implementado: `pages/AdminSituacionExcel.jsx` y `AdminSituacionExcel.css` en `/admin/situacion/excel`
(stepper de tres pasos con `aria-current`); servicio `services/situation.mjs` (`previewImport`, `updateImportMapping`, `confirmImport`,
`getImport`, `listImports`, `downloadTemplate`, `downloadErrorsCsv`) y funciones puras; `services/citizenReports.js` con `apiUpload` y
`apiDownload`, sin cambiar `apiRequest`. «Subir Excel SISA» queda habilitado en A (encabezado y estado vacío) y en B (encabezado).
Verificación: `npm run test:situation` (`frontend/security/situation-excel.test.mjs`) y `npm run test:situation:excel:browser`, con
`backend/tests/situation_browser_fixture.py --sisa` (SQLite descartable, libros ficticios generados en memoria, sin disco).

Decisiones tomadas en la implementación:
- **Fecha de referencia.** Por decisión del responsable, la ventana y la SE de los casos importados se cuentan desde la fecha de inicio de síntomas (FIS). La pantalla lo indica en C1, C3 y C5 (`FIS_NOTE`) y muestra la columna «Fecha» (FIS o, si falta, toma de muestra).
- **Hojas y contrato.** El selector «Hoja» aparece si la API envía más de una hoja; cambiar de hoja reenvía el mismo archivo (guardado sólo en memoria) con `sheet` y crea un lote nuevo. «No se usan» (`unused_columns`) va separada de «Se ignoran al importar» (identidad). Los targets son los del contrato final (`epi_week_fis`, coordenadas combinadas, calle y número, FIS y clasificación) y las filas traen `symptoms_on`, no la fecha de confirmación.
- **Archivo.** Se sube tal cual en multipart; el navegador no lo lee ni lo guarda. Validación previa sólo de extensión, vacío y 10 MB; el resto lo responde la API.
- **Mapeo.** El selector de cada columna elige «usar para» el campo o «no usar esta columna»; la API sólo cambia la columna que provee un campo. Las columnas de identidad, ignoradas o no reconocidas no tienen selector.
- **Errores.** C2 muestra el mensaje del servidor, el título y cómo resolverlo. 409 y 500 de la importación se tratan aparte.
- **Resultado.** Importados, rechazados y filas leídas, con «Ver en el mapa» (abre `?anio=AAAA` con el año epidemiológico más reciente de los casos del lote, que suma la confirmación como `latest_epi_year`; sin casos activos, abre `/admin/situacion`), reporte de errores y «Subir otro archivo». No muestra barrios ni semanas cubiertas: la API no los devuelve.
- **Progreso.** Indeterminado (`role="progressbar"`, `aria-busy`) hasta la respuesta, porque la importación es síncrona.
- **Pestañas.** Filtran las primeras 200 filas que devuelve la API. Son un `tablist` con `tabindex` roving: Tab entra en la pestaña
  elegida, las flechas izquierda y derecha dan la vuelta y Inicio y Fin van a la primera y la última.
- **Desvíos del diseño:** el texto de C4 no dice que una interrupción deja casos marcados (la importación es atómica); el resultado no muestra barrios ni semanas cubiertas (la API no los devuelve); «Columnas que se usan» lista coordenadas, domicilio y FIS como obligatorias, y la semana FIS y la clasificación como opcionales.
- **Fixture.** `situation_browser_fixture.py` acepta `--port` y `--sisa`. Con `--sisa` agrega un caso existente, fija la fecha de referencia en 22/11/2026 y devuelve los libros en base64 por la primera línea de salida; ni los libros ni sus bytes se escriben en disco.

Límites: ver `docs/tecnica/limitaciones.md`, ítems 21–24. Pendiente: PostGIS (migración `20261201_03`) sin verificar.

**Fixtures.** `backend/tests/sisa_fixture.py` genera en memoria un `.xlsx` **ficticio** con columnas SISA, incluidas columnas de identidad con valores inventados para probar que se descartan, y filas válidas, con error y duplicadas. Nunca se guarda en el repo: `*.xlsx` ya está en `.gitignore`.

**Aceptación**
- [ ] Ningún valor de las columnas de identidad aparece en la base, la respuesta, los logs ni el CSV. Una prueba lo busca en toda la base SQLite después de importar.
- [ ] No queda ningún archivo temporal en disco: una prueba lo verifica en un directorio temporal monitoreado.
- [ ] Un archivo que no es xlsx, que pesa más de 10 MB o que no tiene columnas de coordenadas ni de domicilio responde 422 con un mensaje claro.
- [ ] Los contadores coinciden con el fixture y las duplicadas se detectan dentro del archivo y contra la base.
- [ ] Confirmar es idempotente; el CSV de errores está protegido contra inyección.
- [x] Puppeteer recorre C1 → C3 → C5 y C2 (`frontend/scripts/situation-excel.browser.mjs`, con fixture SQLite descartable).

## 9. Iteración D · Mapa público por barrio (D1–D3)

> Reemplazada en lo que respecta a la publicación por docs/specs/publicacion-mapa-barrios.md (11/12/2026).

**Gating.** Sigue el patrón de `backend/app/public_activity.py` y `config.py:21-25`.
- Variable `SIGARD_PUBLIC_NEIGHBORHOOD_COUNTS = off | fixture`, con `off` por defecto.
  - Con `off`, la ruta de conteos responde 404 y el frontend oculta la capa de calor y el ranking.
  - Con `fixture`, se sirven sólo conteos **ficticios**.
- Un modo real queda **no implementado** hasta la autorización. Pendientes documentados:
  - autorización del Ministerio de Salud;
  - umbral definitivo;
  - población mínima por barrio.
- La **delimitación** (`/api/v1/public/neighborhoods` o el GeoJSON estático) es pública desde la Iteración 0, con atribución «DGEyC 2025 · límites aproximados».

**Backend**
- `GET /api/v1/public/neighborhood-counts?period=block|week&epi_year&block|epi_week`, bajo el flag:
  - **Bloques fijos de 4 SE** sin solapamiento; la SE 53 se suma al bloque 13, como en `docs/actividad-registrada-publica.md`.
  - **Umbral configurable** `SIGARD_PUBLIC_MIN_COUNT` (5 por defecto). Barrios con 1 a U−1 casos → `class: "menos_del_umbral"` (rótulo «Menos de U»); con 0 → `class: "sin_casos"`.
  - Clases por encima del umbral: `5–10`, `11–20`, `21+`. Se ajustan para que la primera clase visible empiece en el umbral.
  - Respuesta `{period, updated_at, items:[{code, name, class}]}`, **sin conteos exactos** y sin coordenadas.
  - Se agrega a `PUBLIC` en el test de autorización.
- `GET /api/v1/admin/situation/public-preview` devuelve la misma agregación para la vista previa del admin, con los datos internos y el mismo umbral. Indica `published: false` y la lista de pendientes.

**Frontend**
- **`/mapa`.**
  - Selector de capa nuevo: «Barrios» junto a las vistas actuales por radio, sin romper `assertCompleteData` (263 radios) ni `TerritorialMap`.
  - Componente nuevo `components/NeighborhoodMap.jsx` con:
    - delimitación y calor por clase, con trama para «Sin casos» y textura distinta para «Menos de 5»;
    - tooltip con nombre y clase;
    - leyenda;
    - ranking «Barrios con más casos registrados», por clase y con texto no estigmatizante;
    - «Ver como tabla», como alternativa accesible;
    - aviso metodológico con período y fecha de actualización.
  - Con el flag apagado sólo se ve la delimitación (D2).
- **Admin.** `/admin/situacion/publico` («Así lo verá el público», D3): vista previa, estado «No publicado», bloque, interruptor del ranking, botón «Publicar» deshabilitado y lista de pendientes.

**Aceptación**
- [x] Con el flag en `off`, la ruta responde 404 y la UI no muestra calor ni ranking. Con `fixture`, sólo datos ficticios. (Prueba de backend y `situation-public.browser.mjs`, D2.)
- [x] Ninguna respuesta pública contiene conteos exactos menores que el umbral, coordenadas ni identificadores de casos. Hay prueba de contrato. (`test_neighborhood_counts.py`, y SSR de `NeighborhoodMap` en `public-map.test.mjs`.)
- [x] Bloques de 4 SE correctos, incluida la SE 53. (`test_neighborhood_counts.py`.)
- [x] Clases y umbral configurables, con prueba. (`test_neighborhood_counts.py` y `situation-public.test.mjs`.)
- [x] `test:public-map` sigue en verde y hay prueba SSR nueva de `NeighborhoodMap`. (12/12.)
- [x] `test:security` en verde. (16/16.)
- [x] Puppeteer cubre D1 en fixture, D2 en `off` y D3. (`npm run test:situation:public:browser`, 14 comprobaciones.)

**Estado del frontend (01/12/2026).** Implementado y probado con datos ficticios; apagado por defecto. Archivos: `frontend/src/services/publicNeighborhoods.mjs`,
`frontend/src/components/NeighborhoodMap.jsx` (y `.css`), `frontend/src/components/PublicNeighborhoods.jsx`, `frontend/src/pages/AdminSituacionPublico.jsx`
(y `.css`), y los cambios en `Mapa.jsx`, `SigardComponents.jsx` (`TemporalControls` con `views` y `showWeek`), `AdminArea.jsx`,
`AdminSituacion.jsx` y `services/situation.mjs`. Pruebas: `frontend/security/situation-public.test.mjs`, SSR en `public-map.test.mjs` y
`frontend/scripts/situation-public.browser.mjs`. La delimitación se lee del recurso estático aprobado; sin API (o con el flag apagado) se
muestra sólo la delimitación. El calor, la leyenda de calor y el ranking se ocultan sin mostrar error.

**Decisiones de D (frontend).**
- **Período:** el diseño mostraba «Semana actual / Últimas 4 semanas». Se usa el último bloque cerrado en `/mapa`, y en el admin
  un selector de los últimos seis bloques cerrados. Las semanas abiertas responden 422 y no se publican.
- **Origen:** la nota dice «según el barrio asignado a cada caso», no «domicilio de residencia», porque el backend asigna el barrio
  por punto-en-polígono.
- **Rótulos:** no hay etiquetas permanentes sobre los polígonos (296 saturan el mapa). El nombre aparece en el tooltip, el selector
  de barrio y la tabla. El tooltip se abre también con el selector (teclado).
- **Teclado:** los polígonos no son paradas de Tab (`tabindex -1`); el acceso por teclado es el selector «Consultar un barrio», con la
  misma convención del mapa por radio.
- **Límites `dudoso`:** se muestran igual, con la nota «Límite aproximado en revisión» en tooltip y tabla. El contador de «dudoso» sólo
  aparece en el admin.
- **Tabla:** en un contenedor con desplazamiento (máx. 420 px) para no alargar la página.
- **Encuadre:** el mapa público tiene 560 px de alto en escritorio. Con 380 px, Leaflet encuadra en zoom 11 y la capa ocupa la mitad.
  La vista previa del admin usa el ancho completo y 460 px de alto.
- **Pendiente de redacción:** «Redacción no estigmatizante del ranking revisada con el área de comunicación» se agrega a la lista de
  pendientes del admin porque la API no la informa (SPEC §13).
- **Badge de ficticios en el admin:** se muestra según el campo `fictitious` de la vista previa, que cuenta los casos ficticios con barrio
  dentro del período (criterio de A–C).
- **Dev:** `npm run dev` no activa el flag de conteos (la API local sólo toma `SIGARD_PUBLIC_ACTIVITY`). Las pruebas arrancan su propia API.
- **Fixture del navegador:** con `--public-counts fixture` importa la capa pública de barrios (sólo lectura). Los casos siguen siendo ficticios.

**Estado del backend (01/12/2026).** Implementado en SQLite, con pruebas ficticias. Sin cambios de modelo ni migración.
- Código: `backend/app/neighborhood_counts.py` (períodos, clases, ranking, agregación y fixture),
  `backend/app/public_neighborhood_counts.py` (ruta pública bajo flag) y `GET /admin/situation/public-preview` en `situation.py`.
- Configuración: `SIGARD_PUBLIC_NEIGHBORHOOD_COUNTS` (sólo `fixture` cambia algo) y `SIGARD_PUBLIC_MIN_COUNT` (5, de 3 a 50; con 2, «Menos de 2» equivale a exactamente 1 caso).
- Pruebas: `backend/tests/test_neighborhood_counts.py`, más la fila nueva de `test_route_authorization.py`.
- Frontend: implementado (ver «Estado del frontend»). La vista previa del admin incluye el campo `fictitious`, agregado
  el 01/12/2026 para el badge «Datos ficticios de demostración».

**Decisiones de D (backend).**
- **Código de la clase bajo el umbral:** `menos_del_umbral`, estable aunque cambie el umbral. El rótulo «Menos de U» viaja en `classes`.
- **Clases superiores:** la primera banda empieza en el umbral y las siguientes son 11–20 y 21+. Con U=5: `5-10`, `11-20`, `21+`;
  U=8: `8-10`, `11-20`, `21+`; U=10: `10-20`, `21+`; U=12: `12-20`, `21+`; U=20: `20+`; U=25: `25+`. Una banda de un solo valor (U=10 → «10», U=20 → «20») se fusiona con la siguiente: publicaría un conteo exacto. Para U=3..50 los rangos son contiguos, sin solapes ni bandas singulares (prueba `test_classes_are_contiguous_without_gaps_or_overlaps`). No son los niveles de `docs/actividad-registrada-publica.md`
  (Bajo 5–9, Medio 10–19, Alto ≥ 20): son otro criterio y no se comparten.
- **Período por defecto:** el último bloque cuyo sábado final es anterior a hoy (Argentina). Hoy 01/12/2026 da 2026, bloque 11.
- **Períodos abiertos:** un período que todavía no cerró responde 422 en la ruta pública y en la vista previa. Así no se publican
  conteos parciales y ambas vistas coinciden. Es una decisión de implementación; el SPEC no la fijaba.
- **Bloques:** 4 SE fijas, la SE 53 al bloque 13 y las fechas del calendario `ar-snvs-2020-2026-v1`. Fuera del calendario, 422.
- **Fecha de referencia:** `confirmed_on`, que en importaciones SISA es la FIS (§8).
- **Ranking:** `rank` es la posición 1-based del orden clase descendente y luego nombre. Va en la vista admin y en la pública
  (que sólo se sirve con el flag `fixture`). Incluye también los barrios `sin_casos`, al final.
- **Caché pública:** `Cache-Control: public, max-age=300`, como `/public/neighborhoods`. `/public/activity` usa `no-cache`; no
  se copió porque no corresponde a una respuesta con datos fijos por período.
- **Parámetros:** estrictos. Un parámetro desconocido, un `period` sin su campo o un campo del otro tipo responden 422. Con el flag
  apagado la respuesta es 404 antes de validar los parámetros.
- **Sin texto estigmatizante en el backend.** Los rótulos y el texto de ranking los pone el frontend.

## 10. Pruebas por iteración (las ejecuta el verificador Opus)

| Suite | Comando | Iteraciones |
|---|---|---|
| Backend focalizado | `.\backend\.venv\Scripts\python.exe -B -m pytest backend/tests/test_situation*.py -p no:cacheprovider` | 0, A–D |
| Backend aislado + regresión | `.\backend\.venv\Scripts\python.exe -B backend/tests/publication_isolated.py --backend-regression` | A–D |
| Autorización de rutas | incluida en la regresión (`test_route_authorization.py`) | 0, A–D |
| Frontend | `npm.cmd --prefix frontend run lint`, `run build`, `run test:security`, `run test:admin` | 0, A–D |
| Frontend específico | nuevo script `test:situation` (`node --test frontend/security/situation*.test.mjs`) | A–D |
| Mapa público | `npm.cmd --prefix frontend run test:public-map` | 0, D |
| Navegador | `node frontend/scripts/situation.browser.mjs`, con fixture `backend/tests/situation_browser_fixture.py` (SQLite descartable, admin ficticio) | A–D |
| Seguridad del repo | `.\backend\.venv\Scripts\python.exe -B tools/check_repository_security.py` y `git diff --check` | todas |
| Herramienta de barrios | `tools/barrios/.venv/Scripts/python.exe -B -m pytest tools/barrios/tests -p no:cacheprovider` | 0 |

Reglas para las pruebas:
- Una prueba que no se ejecutó no cuenta como aprobada.
- La migración se valida con SQLite (`create_all` + `alembic upgrade --sql` en modo offline cuando sea posible). PostGIS queda pendiente.
- No se ejecutan `dev:demo` y las pruebas de demo al mismo tiempo.

## 11. Documentación a actualizar en cada iteración

- `backend/README.md` (endpoints).
- `docs/tecnica/modelo-datos.md` (tablas nuevas).
- `docs/tecnica/arquitectura.md` §4.2/§5.
- `docs/manuales/manual-administrador.md` (sección «Situación actual»).
- `docs/mvp-functional-status.md` y `docs/mvp-funcionalidades.md`.
- `docs/diseno/admin-v2/inventario.md`.
- Iteración D: `docs/actividad-registrada-publica.md` (relación con el mapa por barrio) y `docs/tecnica/limitaciones.md`.

Estado de la Iteración 0: documentación actualizada en `backend/README.md`, `docs/tecnica/modelo-datos.md` (generado por `tools/generate_erd.py`), `docs/tecnica/arquitectura.md` §4, `docs/tecnica/limitaciones.md`, `docs/mvp-functional-status.md` y `docs/barrios-dgeyc-2025.md`. El manual, `docs/mvp-funcionalidades.md` e inventario quedan para las iteraciones A–D, cuando haya interfaz.

Estado de la Iteración A: documentación actualizada en `backend/README.md`, `docs/tecnica/modelo-datos.md`
(regenerado con `tools/generate_erd.py`), `docs/tecnica/arquitectura.md` §4 y §5, `docs/tecnica/limitaciones.md`
(ítems 15–18), `docs/manuales/manual-administrador.md` §8, `docs/mvp-functional-status.md`,
`docs/mvp-funcionalidades.md` e `docs/diseno/admin-v2/inventario.md`. Las iteraciones B–D quedan para sus turnos.
Estado de la Iteración B (frontend y documentación): `docs/manuales/manual-administrador.md` §8, `docs/tecnica/arquitectura.md` §4.2, `docs/tecnica/limitaciones.md` (ítems 17 y 19–20), `docs/mvp-functional-status.md`, `docs/mvp-funcionalidades.md` y `docs/diseno/admin-v2/inventario.md`.

## 12. Commits por iteración

Son locales, en `MapaSitActual-Admin`, después del veredicto `APROBADO`:
1. `feat(backend): situación actual – <iteración>`
2. `feat(frontend): situación actual – <iteración>`
3. `docs: situación actual – <iteración>`
4. Iteración 0, además: `feat(tools): digitalización de barrios DGEyC 2025`.

Reglas de cada commit:
- Rutas explícitas en `git add`.
- Revisar el diff staged.
- Sin datos, `.xlsx`, `.db`, `.env` ni `*.private.*`.

## 13. Pendientes y límites conocidos

- Validación epidemiológica de la ventana de 8–12 días.
- Fuente oficial del dato de clima.
- Verificación del recorrido completo con PostGIS (migración y `ST_Contains`).
- Autorización de publicación y umbral definitivo.
- Licencia o uso del plano DGEyC: se cita la fuente; hay que confirmar con DGEyC.
- Precisión de la digitalización: límites aproximados, RMSE informado.
- Revisión de la redacción no estigmatizante del ranking con el área de comunicación.
- La carga real local queda habilitada, pero ninguna prueba usa datos reales.
