# SPEC · Publicar el mapa por barrio en la vista pública

Aprobado el 11/12/2026. Rama `MapaSitActual-Admin`. Reemplaza a `admin-situacion-actual.md` §9 en lo que se contradigan.
Roles y ciclo: skill `orquestador`. Esquema de trabajo: un constructor a la vez y un commit local por tarea.

| Tarea | Modelo | Estado |
|---|---|---|
| 1. Backend: publicación por bloque | Sonnet medio | validada |
| 2. Vista pública: cantidades, ranking y selector | Sonnet medio | validada |
| 3. Pantalla admin: publicar, actualizar y despublicar | Sonnet medio | validada |
| 4. Auditoría visible y documentación | Haiku alto | validada |

## Contexto

`/admin/situacion/publico` es hoy sólo una vista previa:

- El botón «Publicar» está siempre deshabilitado y no existe código de publicación en el backend.
- La lista de pendientes empieza por la autorización del Ministerio.
- El selector ofrece los últimos seis bloques cerrados, tengan casos o no. No llega a los bloques históricos con casos ni al bloque en curso.
- El ranking ordena por rango («11–20»), no por cantidad.
- La ruta pública sólo sabe servir conteos inventados (`fixture`).

**Resultado buscado.** Elegir un bloque con casos, o el actual, ver lo mismo que verá el público, publicarlo y encontrarlo en `/mapa`, sin pasos de autorización.

## Decisiones del responsable (11/12/2026)

1. **Cantidades:** número exacto desde 5 casos. De 1 a 4 se muestra «Menos de 5», al final del ranking. El admin ve siempre el número exacto.
2. **Foto publicada:** el público ve lo que se publicó. Si los casos cambian, el admin ve «Hay cambios sin publicar» y el botón «Actualizar publicación».
3. **Varios bloques publicados a la vez**, con selector en `/mapa`. Se abre el más reciente.
4. **Entorno:** activa sin configurar nada en `npm run dev`. En un servidor desplegado se activa con `SIGARD_PUBLIC_NEIGHBORHOOD_COUNTS=on`.
5. **Sin autorización del Ministerio** ni tarjeta «Pendiente antes de publicar». Los límites técnicos quedan sólo en `docs/tecnica/limitaciones.md`.

**Decisiones de implementación**
- El interruptor del ranking pasa a formar parte de lo que se publica en cada bloque.
- Se puede despublicar un bloque. Publicar, actualizar y despublicar quedan en la auditoría.
- Se retira el modo `fixture` (conteos inventados): las pruebas publican casos ficticios por el camino real.
- No se publica el total de la ciudad, porque permitiría deducir por resta un barrio con menos de 5 casos.
- Se construye directo, sin fase de FigCraft, como en la issue anterior.

## Comportamiento

**Admin, `/admin/situacion/publico`**

| Elemento | Comportamiento |
|---|---|
| Selector de bloque | Bloques con casos activos, los publicados y siempre el actual, del más reciente al más antiguo: «SE 49–52 · 2026 · en curso · 12 casos · publicado». Abre el más reciente con casos; si no hay, el actual. |
| Vista previa | Mapa de calor, ranking y tabla, con el mismo componente y los mismos datos que verá el público. |
| Estado | «No publicado», «Publicado» con fecha, o «Hay cambios sin publicar». |
| Publicación | «Publicar en el mapa público» o «Actualizar publicación» (también si sólo cambió el ranking), «Despublicar» y enlace «Ver en el mapa público». |
| Cantidades exactas | Tarjeta «Sólo para el equipo»: barrios con casos, con su número exacto, total del bloque y casos sin barrio. |
| Entorno desactivado | Aviso «La publicación está desactivada en este entorno» y botón deshabilitado. La vista previa funciona igual. |
| Errores | Se muestran con «Reintentar» y no cambian el estado mostrado. Mientras se envía, los botones quedan deshabilitados. |

**Público, `/mapa` → «Barrios»**
- Selector «Período» con los bloques publicados. Con uno solo se muestra como texto.
- Mapa de calor por rango de casos, tooltip y tabla con la cantidad («12 casos registrados» o «Menos de 5 casos registrados»).
- Ranking por cantidad: los primeros 10 y un botón «Ver ranking completo». La barra es proporcional a los casos.
- Si se publicó antes del cierre del bloque: «Datos parciales hasta DD/MM/AAAA».
- `/mapa?ver=barrios` abre esta capa directamente. No se usa `capa`: es un parámetro del visor predictivo y redirige a Administración cuando hay sesión.
- Sin publicaciones, con la variable apagada o sin API, se ve sólo la delimitación, como hoy.

## Contrato

**Tablas nuevas.** Migración `20261211_01_neighborhood_publications`, posterior a `20261209_02`. En local las crea `create_all`, sin tocar tablas existentes.
- `neighborhood_publications`: `id, epi_year, block, through, threshold, show_ranking, fictitious, items_json, published_by, published_at`. Única por `(epi_year, block)`. `items_json` guarda sólo lo público: nunca un número menor que el umbral.
- `neighborhood_publication_audit`: `id, epi_year, block, actor_id, action ('publish','update','withdraw'), created_at`.

**Cálculo.** Casos `activo` con barrio, por `confirmed_on`, como hoy.
- Ítem público: `{code, name, class, cases, rank}`, con `cases` entero si llega al umbral, `0` sin casos y `null` por debajo del umbral.
- Orden: cantidad descendente; luego los de `cases: null` por nombre, sin revelar su cantidad; luego los que no tienen casos.
- `through` = la fecha menor entre hoy y el fin del bloque. Un bloque que todavía no empezó responde 422.

**Rutas admin** (en `/api/v1/admin/situation`, con `get_current_admin`)
- `GET /publications` → `{enabled, threshold, blocks: [{epi_year, block, start, end, in_progress, cases, unassigned_cases, publication}]}`. `publication` es `null` o `{published_at, through, show_ranking, outdated}`.
  `outdated` indica que lo público cambiaría al republicar: ítems, umbral o paso de parcial a completo. Que avance el día no cuenta como cambio.
- `POST /publications` con `{epi_year, block, show_ranking}` → publica o reemplaza la foto y devuelve esa fila de `blocks`. Con la variable apagada, 409.
- `DELETE /publications/{epi_year}/{block}` → despublica y devuelve la fila con `publication: null`. 404 si no estaba publicado. Funciona también con la variable apagada.
- `GET /public-preview?epi_year&block` → la respuesta pública más `total_cases`, `unassigned_cases` e `internal_counts: [{code, name, cases}]`. Desaparecen `published`, `flag` y `pending`. Sin parámetros, el bloque en curso. `total_cases` cuenta sólo los casos con barrio; los demás van en `unassigned_cases`.

**Ruta pública** `GET /api/v1/public/neighborhood-counts[?epi_year&block]`
- Responde la foto: `{period: {type, epi_year, block, start, end, through, partial}, updated_at, threshold, show_ranking, classes, fictitious, items, published_blocks: [{epi_year, block}]}`. Sin parámetros, la más reciente.
- 404 con la variable apagada, sin publicaciones o con un bloque no publicado. `Cache-Control: no-cache`, para que despublicar tenga efecto inmediato.
- Se retira `period=week`, que ninguna pantalla usa. Nunca consulta `confirmed_cases`.

## Tareas (de a una, con un commit local cada una)

### 1. Backend: publicación por bloque · Sonnet medio
- **Archivos:** `backend/app/neighborhood_counts.py`, `public_neighborhood_counts.py`, `situation.py`, `situation_schemas.py`, `models.py`, `config.py`, `main.py`, `alerts_local.py` (fija `on`), la migración nueva, `backend/tests/test_neighborhood_counts.py`, `test_neighborhood_publications.py` (nuevo), `.env.example`, `backend/README.md`.
- **Reutilizar:** `block_period`, `count_classes`, `class_of`, `calendar_week`, `argentina_today`, `as_utc`.
- **Aceptación:**
  - [ ] Publicar, leer, editar un caso (la foto no cambia y `outdated` es verdadero), actualizar y despublicar.
  - [ ] Bloque histórico, bloque en curso parcial, bloque 13 con la SE 53 y bloque futuro con 422.
  - [ ] Ni la respuesta pública ni `items_json` contienen cantidades de 1 a 4, coordenadas o ids; el orden de «Menos de 5» no las delata.
  - [ ] 401 y 403 en las rutas admin; 404 público y 409 al publicar con la variable apagada. `GET /publications` responde también después del 02/01/2027.
  - [ ] Cada acción deja una fila de auditoría y la migración aplica y revierte en SQLite.
- **Verificación:** `.\backend\.venv\Scripts\python.exe -B -m pytest backend/tests/test_neighborhood_counts.py backend/tests/test_neighborhood_publications.py backend/tests/test_route_authorization.py backend/tests/test_alerts_local_seed.py -q -p no:cacheprovider`

### 2. Vista pública: cantidades, ranking y selector de bloque · Sonnet medio
- **Archivos:** `frontend/src/services/publicNeighborhoods.mjs`, `frontend/src/components/NeighborhoodMap.jsx` y `.css`, `PublicNeighborhoods.jsx`, `frontend/src/pages/Mapa.jsx`, `frontend/security/situation-public.test.mjs`, `public-map.test.mjs`, y `local-entry.test.mjs` si lo exige el parámetro `ver`.
- **Aceptación:**
  - [ ] Mapa, tooltip, tabla y ranking muestran la cantidad desde 5 y «Menos de 5» por debajo.
  - [ ] El selector cambia de bloque sin recargar; una respuesta tardía no pisa la elección actual.
  - [ ] `show_ranking: false` oculta el ranking. Los datos parciales y ficticios llevan su aviso.
  - [ ] Controles de 44 px con etiqueta, uso con teclado y sin desborde a 375 px.
- **Verificación:** `npm.cmd --prefix frontend run` con `test:situation`, `test:public-map`, `lint` y `build`; y `node --test frontend/security/local-entry.test.mjs`.

### 3. Pantalla admin: publicar, actualizar y despublicar · Sonnet medio
- **Archivos:** `frontend/src/pages/AdminSituacionPublico.jsx` y `.css`, `frontend/src/components/NeighborhoodMap.jsx` (sólo el texto de datos parciales, que debe servir también en la vista previa), `frontend/src/services/situation.mjs`, `publicNeighborhoods.mjs` (retira `blockOptions`), `frontend/security/situation-public.test.mjs`, `frontend/scripts/situation-public.browser.mjs`, `backend/tests/situation_browser_fixture.py` (`--public-counts off|on`).
- **Aceptación:**
  - [ ] La prueba de navegador publica un bloque histórico y el actual, los ve en `/mapa`, edita un caso, actualiza y despublica.
  - [ ] No queda ninguna mención a la autorización del Ministerio ni la lista de pendientes.
  - [ ] Con la variable apagada, aviso y botón deshabilitado. Una sesión vencida vuelve al ingreso.
- **Verificación:** `npm.cmd --prefix frontend run` con `test:situation`, `lint`, `build` y `test:situation:public:browser`.

### 4. Auditoría visible y documentación · Haiku alto
- **Archivos:** `backend/app/admin_audit.py`, `backend/tests/test_admin_audit.py`, `frontend/src/services/adminAudit.mjs` y su prueba, el texto de privacidad del pie en `frontend/src/App.jsx` (dice que los registros se suman «para toda la ciudad»; ahora también por barrio), `docs/manuales/manual-administrador.md` §8, `docs/mvp-functional-status.md`, `docs/mvp-funcionalidades.md`, `docs/tecnica/arquitectura.md`, `modelo-datos.md`, `limitaciones.md` (ítems 27, 28, 30 y 31), `docs/manuales/manual-instalacion.md` y `docs/actividad-registrada-publica.md` (todavía describen el modo `fixture`), y una nota en `docs/specs/admin-situacion-actual.md` §9 que remita al SPEC nuevo.
- **Aceptación:**
  - [ ] Categoría nueva «Publicación del mapa», con «Bloque publicado», «Publicación actualizada» y «Bloque despublicado», y el bloque como objeto.
  - [ ] El manual explica el recorrido completo. Las limitaciones registran la decisión del 11/12/2026 y la variable para servidores desplegados.
- **Verificación:** `pytest backend/tests/test_admin_audit.py` y `npm.cmd --prefix frontend run` con `test:admin`, `lint` y `build`.

Entre las tareas 1 y 3, `test:situation:public:browser` falla porque todavía pide el modo `fixture`. La tarea 3 la repone.

## Fuera de alcance

«Actividad registrada» y su autorización propia, tasas por población, nuevos rangos de color, otros períodos que no sean bloques de 4 semanas, ML, Docker, PostGIS y despliegue.

## Validación final

1. En cada tarea reviso el diff contra este contrato y repito la prueba focalizada. En la 1 reviso con atención especial que la ruta pública no filtre cantidades menores a 5.
2. Tras la tarea 4, el constructor corre `publication_isolated.py --backend-regression`, `test:admin`, `test:security`, `test:dev`, `check_repository_security.py` y `git diff --check`, y reporta un resumen.
3. Probás con tus datos en `npm run dev`: publicás un bloque histórico y el actual, y los mirás en `/mapa`.

## Nota del 11/12/2026

Desde el 11/12/2026, la vista pública de `/mapa` sólo muestra el mapa por barrio; las vistas por radio y la semana de
corte se retiraron (ver `docs/specs/mapa-publico-barrios.md`). Donde esta especificación habla de la capa «Barrios» o de
`/mapa?ver=barrios`, `/mapa` abre hoy la misma pantalla sin `ver`. Lo anterior no se reescribe.
