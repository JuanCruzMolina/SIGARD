# SPEC · Importación Excel: fecha de toma de muestra cuando falta la FIS

Versión: 1.0 · 09/12/2026 · Rama: `MapaSitActual-Admin` · Decisiones aprobadas por el responsable.
Protocolo: skill `orquestador`. Complementa `docs/specs/admin-situacion-actual.md`: sus restricciones (§3) siguen vigentes.

| Tarea | Modelo | Estado |
|---|---|---|
| 1. Backend: respaldo por fila con la fecha de toma de muestra | Sonnet medio | validada |
| 2. Excel: marcar el origen de la fecha, y documentación | Haiku alto | pendiente |

## Contexto

Al subir `Sisa_2022_calles_corregidas_coordenadas.xlsx` (hoja «Coordenadas», 61 filas), 60 filas dan «Fecha de inicio de
síntomas inválida». La columna «Fecha de inicio de síntomas» existe, pero esas 60 celdas traen el relleno `*Sin dato*`
(normalizado: `sin dato`), igual que «Semana Epi FIS». «Fecha de toma de muestra» trae una fecha en las 61 filas y «Semana
epi muestra» un número.

Hoy la FIS es la única fecha de referencia (decisión del 01/12/2026). La toma de muestra figura en `IGNORED_ALIASES`
(`backend/app/sisa_columns.py`), así que sus celdas ni siquiera se guardan en el staging (`CaseImportRow.cells_json` sólo
guarda columnas `CASE`).

## Decisiones del responsable (09/12/2026)

1. **Respaldo por fila.** Si la FIS de una fila está vacía o es un relleno conocido, se usa la fecha de toma de muestra. Lo
   mismo si el archivo no tiene columna FIS. Una fila con FIS válida la conserva, aunque otras usen la muestra.
2. **Rellenos conocidos.** Celda vacía, o valor cuyo `normalize_header` sea `sin dato`, `sin datos`, `s d`, `sd`, `no informado`
   o vacío (cubre `-`, `*Sin dato*`, `S/D`). Cualquier otro texto que no sea fecha sigue dando «Fecha de inicio de síntomas
   inválida», sin respaldo.
3. **Origen visible.** Con la muestra, la fecha de referencia del caso (`confirmed_on`) es la de muestra y `symptoms_on`
   queda vacío: no se inventa una FIS. La tabla de validación marca esas filas y el lote registra su origen.
4. **Control de SE.** Con la muestra, la SE calculada se compara con «Semana epi muestra» si existe y trae un número; si no,
   no se controla. Con FIS, sigue el control contra «Semana Epi FIS».

## Contrato

### Columnas (`sisa_columns.py`)
- `CASE_FIELDS` agrega `sampled_on` y `epi_week_sample`, tras `epi_week_fis`.
- `CASE_ALIASES["sampled_on"] = ("fecha toma muestra", "fecha de toma de muestra", "fecha muestra")` y
  `CASE_ALIASES["epi_week_sample"] = ("semana epidemiologica muestra", "semana epi muestra")`. Se quitan de `IGNORED_ALIASES`.
- `TEMPLATE_HEADERS` no cambia.

### Filas (`sisa_rows.py`)
- `normalize_cell("symptoms_on", v)`: relleno conocido → `{"v": None, "bad": None}`; fecha → ISO; otro texto → `FIS_INVALID`.
- `normalize_cell("sampled_on", v)`: mismo criterio de rellenos; otro texto → `SAMPLE_INVALID = "Fecha de toma de muestra inválida"`.
- `epi_week_sample`: igual que `epi_week_fis` (texto no numérico se ignora).
- `evaluate`, en orden:
  1. FIS con `bad` → error `FIS_INVALID` (no hay respaldo).
  2. FIS con valor → como hoy; origen `fis`; control con `epi_week_fis`.
  3. FIS sin valor y muestra con `bad` → error `SAMPLE_INVALID`.
  4. FIS sin valor y muestra con valor → `confirmed_on = muestra`, `symptoms_on = None`; origen `muestra`; control con
     `epi_week_sample` y motivo `SAMPLE_WEEK_MISMATCH = "La SE de muestra no coincide con la fecha"`.
  5. Ninguna → `DATE_MISSING = "Sin fecha de inicio de síntomas ni de toma de muestra"` (reemplaza a `FIS_MISSING`).
- `facts` agrega `reference_source` (`"fis"` | `"muestra"`). Ese valor no se guarda en `confirmed_cases`.
- `row_view` agrega `reference_date` (la fecha usada, o `null`) y `reference_source` (`"fis"` | `"muestra"` | `null`),
  calculados desde las celdas con la misma regla. `symptoms_on` sigue siendo la FIS o `null`.

### Lote (`situation_imports.py`, `models.py`, migración)
- `_require_columns`: exige `symptoms_on` **o** `sampled_on`. Mensaje: «Falta la columna Fecha de inicio de síntomas (FIS)
  o Fecha de toma de muestra.»
- `reference_date_source` admite `fis`, `muestra` y `mixta`. Se recalcula tras cada `classify` (al crear el lote y en
  `PATCH …/mapping`) a partir de las filas **válidas**: sólo FIS → `fis`; sólo muestra → `muestra`; ambas → `mixta`; ninguna
  válida → `fis`.
- `_batch_out` expone `reference_date_source` (ya lo hace) y agrega `rows_sample`: cantidad de filas válidas con origen muestra.
- CSV de errores: `CSV_HEADERS` agrega `toma_muestra` y `origen_fecha` al final.
- Migración nueva `backend/migrations/versions/20261209_02_case_import_sample_date.py` con `batch_alter_table`: recrea
  `case_import_batches_reference_check` como `reference_date_source IN ('fis', 'muestra', 'mixta')`. El downgrade pasa
  `muestra`/`mixta` a `fis` y restaura el check.
- `alerts_local.upgrade_local_schema`: además de la migración de borrado, aplica la nueva cuando el SQL de la tabla en
  `sqlite_master` no contiene `'mixta'`. Idempotente, sin leer filas.

### Frontend
- `situation.mjs`: `FIS_NOTE` pasa a «En la importación, la ventana y la SE se cuentan desde la fecha de inicio de síntomas
  (FIS). Si una fila no la tiene, se usa la fecha de toma de muestra.» La fecha de referencia de una fila (línea ~723) usa
  `row.reference_date`. Etiquetas de campo: `sampled_on: 'Fecha de toma de muestra'`, `epi_week_sample: 'Semana epidemiológica (muestra)'`.
- `AdminSituacionExcel.jsx`:
  - La columna «FIS» de la tabla pasa a «Fecha» y muestra `reference_date`; con origen `muestra`, una insignia `neutral`
    «Toma de muestra» debajo de la fecha. La SE usa esa fecha.
  - La lista de columnas esperadas (líneas ~30-31): «Fecha de inicio de síntomas (FIS)» deja de ser obligatoria y se agrega
    «Fecha de toma de muestra (si falta la FIS)»; la regla visible es «FIS o toma de muestra».
  - En el encabezado del lote, si `rows_sample > 0`: «N filas usan la fecha de toma de muestra.»

## Tareas (de a una, con un commit local cada una)

### 1. Backend: respaldo por fila con la fecha de toma de muestra · Sonnet medio
- **Archivos:** `backend/app/sisa_columns.py`, `backend/app/sisa_rows.py`, `backend/app/situation_imports.py`,
  `backend/app/models.py`, `backend/migrations/versions/20261209_02_case_import_sample_date.py` (nuevo),
  `backend/app/alerts_local.py`, y las pruebas `backend/tests/test_situation_import_sample_date.py` (nuevo),
  `backend/tests/test_alerts_local_schema.py`, más las pruebas existentes de importación que citen `FIS_MISSING`, el
  mensaje de columna faltante o `CSV_HEADERS`.
- **Aceptación:**
  - [ ] Archivo ficticio con FIS `*Sin dato*` y muestra fechada → fila válida, `confirmed_on` = muestra, `symptoms_on` = null.
  - [ ] Fila con FIS válida y muestra distinta → usa la FIS. Lote con ambas → `mixta`, `rows_sample` correcto.
  - [ ] FIS `32/13/2022` → «Fecha de inicio de síntomas inválida», aunque haya muestra.
  - [ ] Sin columna FIS y con columna muestra → se procesa; sin ninguna → 422 con el mensaje nuevo.
  - [ ] SE de muestra distinta de la calculada → «La SE de muestra no coincide con la fecha»; texto no numérico se ignora.
  - [ ] `PATCH …/mapping` recalcula `reference_date_source`.
  - [ ] Migración: upgrade y downgrade en SQLite aislada; `upgrade_local_schema` sobre una base con el check viejo la
        actualiza conservando filas, y una segunda llamada no hace nada.
  - [ ] Ningún valor de identidad aparece en vistas ni CSV. Fixtures sólo ficticias.
- **Verificación:** `.\backend\.venv\Scripts\python.exe -B -m pytest backend/tests/test_situation_import_sample_date.py backend/tests/test_situation_imports.py backend/tests/test_situation_import_delete.py backend/tests/test_alerts_local_schema.py -q -p no:cacheprovider`
  (más los archivos de pruebas de `sisa_rows`/`sisa_columns` que existan).

### 2. Excel: marcar el origen de la fecha, y documentación · Haiku alto
- **Archivos:** `frontend/src/services/situation.mjs`, `frontend/src/pages/AdminSituacionExcel.jsx`,
  `frontend/src/pages/AdminSituacionExcel.css` (sólo si hace falta), `frontend/security/situation-excel.test.mjs`,
  `frontend/scripts/situation-excel.browser.mjs`, `docs/manuales/manual-administrador.md` §8,
  `docs/mvp-functional-status.md`, y una nota en `docs/specs/admin-situacion-actual.md` que remita a este SPEC donde
  diga que la referencia es siempre la FIS. También `backend/tests/situation_browser_fixture.py` (sólo el comentario de
  `missing_fis`), porque el 422 de columna faltante ahora dice «… (FIS) o Fecha de toma de muestra.», y la espera de
  `situation-excel.browser.mjs` (línea 229) que busca el texto viejo.
- **Nota de la tarea 1:** `rows_sample` de un lote importado cuenta sus casos sin `symptoms_on`.
- **Aceptación:**
  - [ ] Fila con origen `muestra`: fecha visible e insignia «Toma de muestra»; fila con FIS: sin insignia.
  - [ ] Nota FIS y columnas esperadas con el texto nuevo; aviso «N filas usan la fecha de toma de muestra» sólo si N > 0.
  - [ ] Sin desborde a 375 px y contraste de la insignia AA.
- **Verificación:** `npm.cmd --prefix frontend run` con `test:situation`, `lint`, `build` y `test:situation:excel:browser`.

## Fuera de alcance

Casos ya importados (no se recalculan), carga manual de casos, mapa, ventana de transmisión, ML, Docker y PostGIS.

## Validación final

1. En cada tarea reviso el diff contra este contrato y repito la prueba focalizada.
2. Tras la tarea 2, el constructor corre `publication_isolated.py --backend-regression`, `test:admin`, `test:security`,
   `check_repository_security.py` y `git diff --check`.
3. Probás con tu Excel 2022 en `npm run dev`: se espera 61 válidas (o duplicadas si ya estaban), 60 con «Toma de muestra».
