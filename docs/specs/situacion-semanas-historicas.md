# SPEC · Situación actual: ver todas las semanas con casos de un año

Versión: 1.0 · 08/12/2026 · Rama: `MapaSitActual-Admin` · Aprobado por el responsable.
Protocolo: skill `orquestador`. Complementa `docs/specs/admin-situacion-actual.md`: sus restricciones (§3) siguen vigentes.

| Tarea | Modelo | Estado |
|---|---|---|
| 1. Backend: semanas con casos y casos del año | Haiku alto | validada |
| 2. Mapa: selectores y vista de año completo | Sonnet medio | validada |
| 3. Excel: abrir el año importado, y documentación | Haiku alto | validada |
| 4. Panel lateral: listas con desplazamiento propio | Haiku alto | validada |
| 5. Mapa: marcar el barrio elegido, sin recuadro | Sonnet medio | validada |

## Contexto

Al importar un Excel de 2024, en el mapa sólo se puede ver una semana epidemiológica (SE) de ese año.

**Causa.** Los casos se importan completos, pero el selector de SE arma su lista con `recentEpiWeeks(current?.start, 8)`
(`frontend/src/pages/AdminSituacion.jsx:140`): las últimas 8 semanas desde hoy. A esa lista sólo se suma la SE con la que
se llega desde «Ver en el mapa», que es la más reciente del archivo (`reviewEpiKey`, `services/situation.mjs:589`).
Las demás semanas no se pueden elegir. Además, la API no informa qué semanas tienen casos ni permite pedir un año completo.

**Resultado buscado.** Elegir un año y ver todos sus casos juntos, o elegir cualquiera de sus semanas con casos.

## Decisiones del responsable (08/12/2026)

1. Selector de año, con «Todas las semanas» o una semana puntual.
2. Una semana puntual sigue mostrando los casos en ventana de transmisión, como hoy.
3. El selector ofrece sólo semanas con casos, con su cantidad. En el año en curso se agrega siempre la SE actual.
4. «Ver en el mapa», tras importar, abre el año completo. Con varios años, abre el más reciente.
5. En el año completo, todos los puntos tienen un mismo estilo, chico y semitransparente.
6. En el año completo, el panel lateral muestra un resumen por semana. Al hacer clic se abre esa semana.
7. Se construye directo, sin fase de FigCraft.

## Comportamiento

**Selectores**
- **Año:** años con casos activos, más el año actual y el elegido. Cambiar de año abre «Todas las semanas» de ese año.
- **Semana:** «Todas las semanas · N casos» y luego «SE 12 · 34 casos», de la más reciente a la más antigua. Se agregan la SE
  actual (en su año) y la elegida aunque no tengan casos.
- Las cantidades son de casos activos propios de cada semana en toda la ciudad. La ayuda del selector lo aclara, porque el
  mapa de una semana usa la ventana y puede mostrar otra cantidad.
- Sin parámetros, la pantalla sigue abriendo en la SE actual. «Limpiar filtros» vuelve ahí.
- Si hoy queda fuera del calendario validado (desde el 03/01/2027), los años con casos se pueden elegir igual.
- Si falla la carga de semanas, quedan la SE actual y la elegida, con un aviso y «Reintentar».

**Vista de año completo**

| Elemento | Comportamiento |
|---|---|
| Mapa | Todos los casos activos del año epidemiológico, con el texto visible «N casos en el mapa». Se dibujan en canvas para soportar miles de puntos. El caso elegido conserva el pin con halo. |
| Indicadores | «Casos del año», «Semanas con casos», «Barrios con casos» y «Última carga». |
| Barrio | Filtra el mapa y el resumen por semana. Los indicadores siguen siendo de toda la ciudad, como hoy. |
| Fechas y ventana | Deshabilitadas, con la ayuda «Se aplica al elegir una semana». Al entrar a esta vista se borran «Desde» y «Hasta». |
| Clima | «Elegí una semana para ver su clima», sin botón de carga. |
| Panel | Una fila (botón) por semana: SE, rango de fechas y cantidad. Al tocar un punto se ve el detalle, sin insignia de ventana. |
| Capas y leyenda | Sin «Fuera de ventana». La leyenda dice «Caso confirmado del año». |
| Sin casos | «No hay casos confirmados en AAAA.» Con un barrio elegido: «No hay casos confirmados en AAAA en este barrio.» |

Con «Hasta» en la vista de una semana, la fecha manda y los dos selectores quedan fijos, como hoy. Ese camino sigue
permitiendo cargar el clima de semanas sin casos.

**URL.** `?anio=2024` abre el año completo. Se mantiene `?caso=ID&se=AAAA-SE`; si vienen ambos, manda `se`. Lo inválido se ignora,
incluidos los años fuera del calendario validado (2020–2026).

## Contrato de la API

Dos rutas nuevas de sólo lectura en `backend/app/situation.py`, con `get_current_admin`. `/cases` y `/summary` no cambian.

- `GET /api/v1/admin/situation/weeks` → `{"items": [{"epi_year", "epi_week", "start", "end", "cases"}]}`.
  Agrupa los casos `activo`, con orden descendente por año y semana. Las fechas salen de `epi_week_bounds`.
- `GET /api/v1/admin/situation/years/{epi_year}/cases` → `{"epi_year", "total", "items": [{"id", "latitude", "longitude",
  "neighborhood", "confirmed_on", "epi_year", "epi_week", "origin", "is_fictitious"}]}`.
  Sólo casos `activo`, con orden descendente por fecha e id. Sin dirección ni campos de ventana. Un año válido sin casos
  responde 200 vacío; uno fuera del calendario, 422 con el mensaje de `epi_calendar`.

- `POST /api/v1/admin/situation/imports/{id}/confirm` suma `latest_epi_year`: el año epidemiológico más reciente entre los
  casos activos del lote, o `null` si no tiene. La revisión sólo devuelve las primeras 200 filas y no alcanza para saberlo.

No hay migraciones, tablas ni dependencias nuevas.

## Tareas (de a una, con un commit local cada una)

### 1. Backend: semanas con casos y casos del año · Haiku alto
- **Archivos:** `backend/app/situation.py`, `backend/app/situation_schemas.py`, `backend/tests/test_situation_weeks.py` (nuevo), `backend/README.md`.
- **Reutilizar:** `_epi_week_bounds_or_422`, `_neighborhood_ref`, y `add_case`, `auth` y `add_user` de las pruebas actuales.
- **Aceptación:**
  - [x] 401 sin token o con token falso, 403 sin rol admin y `Cache-Control: no-store`.
  - [x] Los casos retirados no cuentan ni se listan.
  - [x] 31/12/2023 figura en 2024 y 28/12/2025 en la SE 53 de 2025.
  - [x] La suma de `/weeks` de un año coincide con el `total` de ese año.
  - [x] Los años 2019 y 2027 responden 422; la respuesta anual no incluye `address`.
- **Verificación:** `.\backend\.venv\Scripts\python.exe -B -m pytest backend/tests/test_situation_weeks.py backend/tests/test_situation_cases.py backend/tests/test_route_authorization.py -q -p no:cacheprovider`

### 2. Mapa: selectores y vista de año completo · Sonnet medio
Va a Sonnet porque cruza varios estados: semana, año, «Hasta», caso elegido y calendario fuera de rango.
- **Archivos:**
  - `frontend/src/pages/AdminSituacion.jsx` y `.css`, `frontend/src/components/SituationMap.jsx`, `frontend/src/services/situation.mjs`;
  - `frontend/security/situation.test.mjs`, `frontend/security/situation-cargar.test.mjs`;
  - `frontend/scripts/situation.browser.mjs`, `situation-cargar.browser.mjs` y `situation-excel.browser.mjs` (sólo la forma de ubicar el selector de semana y sus textos), `frontend/scripts/situation-year.browser.mjs` (nuevo), `frontend/package.json` (script `test:situation:year:browser`);
  - `backend/tests/situation_browser_fixture.py`: opción `--history`, con 1.200 casos ficticios de 2024 entre las SE 5 y 20, con semilla fija.
- **Reutilizar:** `useLoad`, `epiLabel`, `formatRange`, `pinStyle`, `Card`, `Badge`, `Notice`, `UiButton` y los estilos de la lista de casos. `recentEpiWeeks` deja de usarse en esta pantalla, pero se conserva: la usa `AdminSituacionCargar.jsx`.
- **Aceptación:**
  - [x] Con `--history`, 2024 ofrece las 16 semanas con sus cantidades y «Todas las semanas» muestra 1.200 casos.
  - [x] Elegir una semana en el selector o en el resumen abre la misma vista, con ventana y clima.
  - [x] Barrio, quitar un caso, «Limpiar filtros» y «Hasta» funcionan según la tabla.
  - [x] `?anio=2024` funciona al abrir y al recargar; un valor inválido cae en la SE actual.
  - [x] Controles de 44 px con etiqueta y foco visible, uso con teclado y sin desborde a 375 px.
- **Verificación:** `npm.cmd --prefix frontend run` con `test:situation`, `lint`, `build`, `test:situation:browser`, `test:situation:cargar:browser`, `test:situation:excel:browser` y `test:situation:year:browser`.

### 3. Excel: abrir el año importado, y documentación · Haiku alto
- **Archivos:**
  - `backend/app/situation_imports.py` y `backend/tests/test_situation_imports.py` (`latest_epi_year` en la confirmación);
  - `frontend/src/pages/AdminSituacionExcel.jsx`, `frontend/src/services/situation.mjs` (`importMapPath` pasa a recibir el año; `reviewEpiKey` queda sin uso y se retira);
  - `frontend/security/situation-excel.test.mjs`, `frontend/scripts/situation-excel.browser.mjs`;
  - `docs/manuales/manual-administrador.md` §8, `docs/tecnica/arquitectura.md`, `docs/mvp-functional-status.md`, y una nota en `docs/specs/admin-situacion-actual.md` §6 que remita al SPEC nuevo.
- **Aceptación:**
  - [x] «Ver en el mapa» abre `?anio=AAAA` con el año epidemiológico más reciente entre los casos importados, también si está después de la fila 200.
  - [x] Sin casos activos en el lote abre `/admin/situacion`.
  - [x] El caso recién importado figura en el mapa del año y en su semana.
- **Verificación:** `pytest backend/tests/test_situation_imports.py`, y `npm.cmd --prefix frontend run` con `test:situation`, `lint`, `build` y `test:situation:excel:browser`.

### 4. Panel lateral: listas con desplazamiento propio · Haiku alto
Pedido del responsable (08/12/2026): con muchos casos, «Casos en la ventana» alarga toda la pantalla. La lista debe tener
su propia barra de desplazamiento.
- **Archivos:** `frontend/src/pages/AdminSituacion.jsx` y `.css`, `frontend/scripts/situation-year.browser.mjs`,
  `docs/manuales/manual-administrador.md` (§8, sólo la viñeta «Lista de casos en la ventana» y la frase del panel en «Vista de año completo»).
- **Contrato:**
  - Un contenedor `.situation-list-scroll` con `max-height: min(360px, 60vh)` y `overflow-y: auto`. Con pocas filas, la tarjeta
    se ajusta al contenido y no muestra barra. Rige en todos los anchos.
  - En `CaseListCard` envuelve la lista en ventana y la sección «Fuera de ventana»: una sola barra para ambas. En
    `WeekSummaryCard` envuelve la lista de semanas. Título, subtítulo y estados vacíos quedan afuera, siempre visibles.
  - Al abrir un caso y cerrar su detalle, la lista vuelve a la posición en la que estaba. Al cambiar de semana, año, fechas,
    ventana, barrio o capa «Fuera de ventana», empieza arriba.
  - El foco de las filas se ve completo dentro del contenedor (contorno hacia adentro). La barra no tapa las insignias.
  - Se listan todos los casos: sin paginar, recortar ni virtualizar. No cambian la API, el mapa ni el detalle.
- **Aceptación:**
  - [x] Con `--history`, una semana de 2024 con muchos casos muestra la lista con barra propia y alto máximo de 360 px, con todas las filas.
  - [x] Se llega a la última fila con la rueda y con Tab, y queda visible dentro del contenedor.
  - [x] Cerrar el detalle conserva la posición; cambiar de semana o de barrio vuelve arriba.
  - [x] «Casos por semana» se comporta igual. Una lista corta no muestra barra.
  - [x] Sin desborde horizontal de la página ni de la lista a 375, 1024 y 1440 px.
- **Verificación:** `npm.cmd --prefix frontend run` con `test:situation`, `lint`, `build`, `test:situation:browser` y `test:situation:year:browser`.

### 5. Mapa: marcar el barrio elegido, sin recuadro · Sonnet medio
Pedido del responsable (09/12/2026): al hacer clic en un barrio aparece un rectángulo alrededor. Sólo debe marcarse el barrio.

**Causa.** Leaflet agrega eventos de foco a cada forma con tooltip. Al hacer clic, la forma recibe el foco y el navegador
dibuja su contorno, que en SVG es el rectángulo que la contiene. Hoy el mapa no tiene ninguna marca de barrio elegido.
- **Archivos:** `frontend/src/components/SituationMap.jsx`, `frontend/src/components/SituationLocationMap.jsx`,
  `frontend/src/services/situation.mjs`, `frontend/src/pages/AdminSituacion.css`, `frontend/src/pages/AdminSituacionCargar.css`,
  `frontend/security/situation.test.mjs`, `frontend/scripts/situation.browser.mjs`, `situation-year.browser.mjs` y
  `situation-cargar.browser.mjs`, `docs/manuales/manual-administrador.md` (§8, sólo la viñeta «Mapa»).
- **Contrato:**
  - **Sin recuadro:** `outline: none` sólo para `path.leaflet-interactive` dentro de `.situation-map` y `.carga-map`. El contenedor
    del mapa, los botones de zoom y el pin arrastrable conservan su foco visible.
  - **Teclado:** barrios y puntos SVG llevan `tabindex="-1"`, como en `NeighborhoodMap.jsx`: sin contorno no pueden ser paradas de
    Tab. El acceso por teclado ya está en el filtro «Barrio» y en la lista de casos.
  - **Marca (mapa de situación):** clic en un barrio lo marca con borde continuo `#0b4f4b` de 4 px y relleno del mismo color al 15 %
    (`dashArray: null`). Hay uno solo marcado. Otro clic en él, o un clic fuera de todo barrio, quita la marca.
  - La marca es sólo visual: no filtra, no mueve el mapa, no cambia el caso elegido y no va a la URL.
  - **Semana y año completo:** en el año, el canvas de puntos cubre los barrios y ellos no reciben el clic. Por eso se usa un solo
    `click` del mapa, con una función pura `neighborhoodAt(geojson, lat, lng)` en `situation.mjs`: devuelve el `id` del barrio
    o `null`. Admite `Polygon` y `MultiPolygon` con huecos y geometría nula; si hay superposición, gana el último de la lista.
  - Clic en un caso: sólo elige el caso, sin tocar la marca (`bubblingMouseEvents: false` en los puntos SVG y canvas).
  - No usar `bringToFront`: en la vista de semana, los barrios taparían los casos. No volver a montar la capa al marcar: cambia su estilo.
  - Con la capa «Delimitación de barrios» apagada, un clic no marca nada.
  - **Mini-mapa de carga:** sólo se quita el recuadro. El clic sigue ubicando el punto.
  - **Agregado en la construcción:** los barrios van en un pane propio (z 390) bajo los casos, y el SVG de `overlayPane` no
    recibe el mouse: al volver a encender la capa, los barrios ya no tapan los casos. En el año, `L.DomUtil.preventOutline`
    al presionar el mouse evita que el canvas enmarque el mapa entero; con el teclado el mapa conserva su foco visible.
- **Aceptación:**
  - [x] Clic real en un barrio, en semana y en año completo: queda marcado sólo ese barrio y ningún `path` tiene contorno.
  - [x] Otro barrio reemplaza la marca; el mismo barrio o un clic afuera la quita. El encuadre y los casos no cambian.
  - [x] Clic en un caso abre su detalle, sin recuadro, y conserva la marca del barrio.
  - [x] Tab no se detiene en barrios ni puntos; el zoom conserva el foco visible.
  - [x] En «Cargar caso», clic en un barrio ubica el punto sin recuadro.
  - [x] `neighborhoodAt` tiene pruebas con polígono, multipolígono, hueco, superposición, geometría nula y punto exterior.
- **Verificación:** `npm.cmd --prefix frontend run` con `test:situation`, `lint`, `build`, `test:situation:browser`, `test:situation:year:browser` y `test:situation:cargar:browser`.

## Fuera de alcance

Mapa público y su vista previa, reglas de importación, cálculo de la ventana, rango libre de semanas, calendario 2027, ML, Docker y PostGIS.

## Validación final

1. En cada tarea, el orquestador revisa el diff contra este contrato y repite la prueba focalizada, con la salida filtrada.
2. Tras la tarea 3, el constructor corre `publication_isolated.py --backend-regression`, `test:admin`, `test:security`,
   `check_repository_security.py` y `git diff --check`, y reporta un resumen.
3. El responsable revisa el resultado con su Excel de 2024 en su entorno local. Ninguna prueba usa datos reales.
