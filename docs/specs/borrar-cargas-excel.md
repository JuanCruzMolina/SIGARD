# SPEC · Situación actual: borrar cargas de Excel

Versión: 1.0 · 09/12/2026 · Rama: `MapaSitActual-Admin` · Aprobado por el responsable.
Protocolo: skill `orquestador`. Complementa `docs/specs/admin-situacion-actual.md`: sus restricciones (§3) siguen vigentes.

| Tarea | Modelo | Estado |
|---|---|---|
| 1. Backend: borrar una carga y duplicados sólo contra activos | Sonnet medio | pendiente |
| 2. Excel: botón, diálogo y estado «Borrada», y documentación | Haiku alto | pendiente |

## Contexto

En «Cargar casos desde Excel SISA», la tarjeta «Últimas cargas» lista los lotes (`GET /api/v1/admin/situation/imports`),
pero no hay forma de deshacer una carga. El servidor no guarda el archivo: sólo el lote (`case_import_batches`) y los casos
que creó (`confirmed_cases.batch_id`). Un caso ya se puede quitar de a uno: pasa a `retirado` y queda auditado (`withdraw`).

Hoy la regla de duplicadas (`sisa_rows.existing_keys`) compara contra **todos** los casos, retirados incluidos: un archivo
borrado no se podría volver a subir.

## Decisiones del responsable (09/12/2026)

1. Borrar una carga **retira** sus casos (`activo` → `retirado`), con auditoría. No hay borrado físico.
2. Las duplicadas se comparan sólo contra casos `activo`: un archivo borrado (o corregido) se puede volver a subir.
3. La fila queda en «Últimas cargas» como «Borrada · N casos retirados».
4. Se confirma con un diálogo con resumen.
5. No hay «Restaurar»: para recuperar, se vuelve a subir el archivo.
6. Sólo se borran cargas `importado`. Las `validado` y `fallido` no muestran el botón.
7. Se retiran todos los casos activos del lote, incluidos los editados a mano; el diálogo dice cuántos estaban editados.

## Diseño aprobado (09/12/2026)

FigCraft `C:\Users\santi\FigCraft-Designs\SIGARD-arquitectura.figcraft`, página `AdminMapaSituacionActual`:

- **C6 · Paso 1 · Últimas cargas con borrar**: botón de icono (tacho) de 44 px por fila importada; hover/foco con borde y
  fondo rojos (`--red-deep`, fondo `#FBEDEB`) y tooltip «Borrar <archivo>». La fila borrada queda en su lugar cronológico,
  con el nombre en `--muted`, insignia `neutral` «Borrada · N casos retirados» y sin botón (se reserva el ancho).
- **C7 · Paso 1 · Confirmar borrado**: modal de 560 px como A4. Título «¿Borrar esta carga?», archivo y fecha en mono,
  explicación, resumen (casos que se retiran, semanas con casos, editados a mano), aviso azul de que no se deshace y cómo
  recuperar, «Cancelar» (foco inicial) y «Borrar carga» (botón de peligro, `--red-deep`, icono tacho blanco).
- **C8 · Paso 1 · Carga borrada**: aviso verde «Se borró <archivo>: se retiraron N casos del mapa.» entre la zona de arrastre
  y la tarjeta; la fila pasa a «Borrada».

PNG de referencia: `C:\Users\santi\FigCraft-Designs\referencias\C6-ultimas-cargas-borrar.png`, `C7-confirmar-borrado.png`
y `C8-carga-borrada.png`. Los nombres de archivo del diseño son ficticios.

## Contrato de la API

Rutas en `backend/app/situation_imports.py`, con `get_current_admin` y `Cache-Control: no-store` como las actuales.

- `GET /api/v1/admin/situation/imports/{batch_id}/withdrawal` → `{"batch_id", "file_name", "created_at",
  "active_cases", "edited_cases", "first_epi": {"epi_year", "epi_week"} | null, "last_epi": {...} | null}`.
  `edited_cases`: casos activos del lote con al menos una auditoría `update`. 404 si no existe; 409 si no está `importado`.
- `DELETE /api/v1/admin/situation/imports/{batch_id}` → 200 con el lote (`_batch_out`).
  - Bloquea el lote (como `_lock_validated`) y exige `status == "importado"`; si no, 409 «Sólo se borra una carga importada».
  - Pasa a `retirado` todos los casos `activo` del lote, con `updated_at`, y una auditoría `withdraw` por caso:
    `changes_json = {"status": {"from": "activo", "to": "retirado"}, "batch": <code>}`.
  - El lote pasa a `status = "borrado"`, con `deleted_at`, `deleted_by` y `deleted_cases` (cantidad retirada).
  - Una sola transacción: si algo falla, no cambia nada.
- `_batch_out` agrega `deleted_at` y `deleted_cases` (null si no se borró). `GET /imports` lista también los borrados.
- `existing_keys` filtra `ConfirmedCase.status == "activo"`.

**Migración** `backend/migrations/versions/20261209_01_case_import_deletion.py` (`down_revision = "20261201_03"`): la check
de estado de `case_import_batches` admite `borrado`; columnas `deleted_at` (timestamptz, nula), `deleted_by` (FK `usuarios.id`,
nula) y `deleted_cases` (int, nula). `downgrade` revierte. Sin cambios en `confirmed_cases` ni en la auditoría.

## Tareas (de a una, con un commit local cada una)

### 1. Backend: borrar una carga y duplicados sólo contra activos · Sonnet medio
Va a Sonnet por la migración, el bloqueo y la transacción.
- **Archivos:** `backend/app/models.py`, `backend/app/situation_imports.py`, `backend/app/sisa_rows.py`,
  `backend/migrations/versions/20261209_01_case_import_deletion.py` (nuevo), `backend/tests/test_situation_import_delete.py`
  (nuevo), `backend/README.md`.
- **Reutilizar:** `preview_batch`, `confirm`, `admin_today` y `session` de `test_situation_imports.py`; `_load`, `_batch_out`,
  `_lock_validated` como modelo del bloqueo.
- **Aceptación:**
  - [ ] 401 sin token, 403 sin rol admin y `no-store` en las dos rutas nuevas.
  - [ ] El resumen cuenta activos, editados (con `update` auditado) y primera/última SE; sin casos activos da `null`.
  - [ ] Tras `DELETE`, ningún caso del lote queda `activo`, hay una auditoría `withdraw` por caso y el lote queda `borrado`
        con `deleted_cases`.
  - [ ] Casos de otros lotes y cargados a mano no cambian. Un caso quitado antes de a uno no se vuelve a auditar.
  - [ ] Borrar dos veces, o borrar un lote `validado`/`fallido`, da 409; uno inexistente, 404.
  - [ ] Subir de nuevo el mismo archivo tras borrarlo importa sus filas como válidas, no duplicadas.
  - [ ] Los casos retirados no aparecen en `/cases`, `/summary`, `/weeks` ni en el año completo (ya filtran `activo`: confirmarlo).
- **Verificación:** `.\backend\.venv\Scripts\python.exe -B -m pytest backend/tests/test_situation_import_delete.py backend/tests/test_situation_imports.py backend/tests/test_situation_weeks.py backend/tests/test_route_authorization.py -q -p no:cacheprovider`

### 2. Excel: botón, diálogo y estado «Borrada», y documentación · Haiku alto
- **Archivos:** `frontend/src/pages/AdminSituacionExcel.jsx` y su `.css`, `frontend/src/components/ImportDeleteDialog.jsx`
  (nuevo), `frontend/src/components/AdminUI.css` (variante `.ui-button-danger`), `frontend/src/services/situation.mjs`,
  `frontend/security/situation-excel.test.mjs`, `frontend/scripts/situation-excel.browser.mjs`,
  `docs/manuales/manual-administrador.md` §8 y `docs/mvp-functional-status.md`.
- **Contrato:**
  - `situation.mjs`: `api.importWithdrawal(token, id, options)` y `api.deleteImport(token, id)`; `BATCH_STATUS_LABELS.borrado =
    'Borrada'`; `batchBadgeLabel` da «Borrada · N casos retirados» con tono `neutral`.
  - Fila `importado`: `UiButton` de icono (tacho), 44×44, `aria-label` y `title` «Borrar <archivo>». Otras filas reservan el ancho.
  - El botón abre `ImportDeleteDialog`, con el patrón de `SituationWeatherDialog` (rol `dialog`, `aria-modal`, foco atrapado,
    Escape cierra, el foco vuelve al botón que lo abrió). Al abrir pide `importWithdrawal`; mientras carga, «Borrar carga» está
    deshabilitado. Foco inicial en «Cancelar».
  - Textos del diseño C7. «Semanas con casos»: «SE a a SE b · AAAA», o con años distintos «SE a · AAAA a SE b · AAAA».
    La fila de editados sólo aparece si `edited_cases > 0`.
  - Confirmar llama `deleteImport`; el botón muestra «Borrando…» y queda deshabilitado. Al terminar: cierra, recarga «Últimas
    cargas» y muestra el aviso de C8 (`role="status"`). Error: queda abierto con el mensaje en `role="alert"`; 409 recarga la lista.
  - `.ui-button-danger`: fondo y borde `--red-deep`, texto blanco; foco visible.
- **Aceptación:**
  - [ ] Borrar desde la lista con teclado y mouse retira la carga; la fila pasa a «Borrada» sin cambiar de lugar.
  - [ ] «Cancelar», Escape y la X cierran sin cambios.
  - [ ] Error del servidor visible en el diálogo; sesión vencida sigue el flujo actual.
  - [ ] Sin desborde a 375 px; contraste AA del botón de peligro.
  - [ ] Manual §8 explica borrar y volver a subir.
- **Verificación:** `npm.cmd --prefix frontend run` con `test:situation`, `lint`, `build` y `test:situation:excel:browser`.

## Fuera de alcance

Restaurar una carga, borrado físico, borrar lotes no importados, cambios a la carga manual o a la regla de duplicadas dentro
del mismo archivo, mapa público, ML, Docker y PostGIS real (la migración se prueba con SQLite aislado).

## Validación final

1. En cada tarea, el orquestador revisa el diff contra este contrato y repite la prueba focalizada, con la salida filtrada.
2. Tras la tarea 2, el constructor corre `publication_isolated.py --backend-regression`, `test:admin`, `test:security`,
   `check_repository_security.py` y `git diff --check`, y reporta un resumen.
3. El responsable aplica la migración y prueba con su entorno local. Ninguna prueba usa datos reales.
