# Mapa público: sólo barrios, con diseño nuevo

Aprobado por el responsable el 11/12/2026. Roles y ciclo de trabajo: `.claude/skills/orquestador/SKILL.md`.

## Estado

| # | Tarea | Modelo | Estado |
|---|---|---|---|
| D | Diseño en FigCraft | Opus | aprobado (11/12/2026) |
| 1 | Retirar las dos vistas | Sonnet medio | validada (11/12/2026) |
| 2 | Diseño nuevo del módulo | Haiku alto | validada (11/12/2026) |
| 3 | Buscador, ranking conectado y enlace compartible | Sonnet medio | validada (11/12/2026) |
| 4 | Documentación y regresión | Haiku alto | validada (11/12/2026) |

## Contexto

`/mapa` ofrece tres vistas: «Contexto territorial», «Simulación espacial» y «Barrios». Las dos primeras muestran datos sintéticos por radio y ya no hacen falta: los casos publicados por barrio son el contenido real del módulo.

Problemas de la pantalla actual, revisada en el navegador con cantidades ficticias:

- Hay cuatro franjas de controles y texto antes del mapa.
- El ranking queda al final de una columna de 300 px.
- La trama de «Sin casos» cubre casi toda la ciudad y compite con los barrios que sí tienen casos.
- Para consultar un barrio hay que recorrer una lista de 296 nombres en mayúsculas.
- Antes de mostrar nada se descargan unos 2,7 MB de datos por radio.

**Resultado buscado.** `/mapa` abre directo en «Casos de dengue por barrio», con el mapa, el buscador y el ranking a la vista.

## Decisiones del responsable (11/12/2026)

1. **Eliminación:** se van las dos vistas y todo su código en el frontend público. Se conservan los archivos de `frontend/public/data` y las rutas de API, porque los usan Administración, los resultados A/B y el importador.
2. **Distribución:** mapa grande con panel lateral (buscador y ranking), leyenda sobre el mapa y notas abajo.
3. **Sin publicaciones o sin API:** límites de los barrios y buscador activos, mensaje «Todavía no hay datos publicados» y enlace a Ayuda y reportes.
4. **Mejoras:** buscador de barrio, ranking conectado al mapa y enlace compartible.
5. **Se saca** la tarjeta «Capas del mapa».
6. **Nombres con mayúscula inicial** en la vista pública. No cambia el dato ni se agregan tildes que la fuente no trae.
7. **Aviso del módulo predictivo:** sólo aparece al entrar con un enlace viejo del visor.

**Decisiones de implementación**
- `/mapa?ver=barrios` sigue funcionando: abre la misma pantalla que `/mapa`.
- La vista previa de `/admin/situacion/publico` usa el mismo componente y toma el diseño nuevo, en una columna y sin tocar la dirección.
- El pie de `/mapa` deja de mostrar «Último corte epidemiológico» y «Fuente técnica», que pertenecían a las vistas eliminadas.
- No cambian la API, los umbrales, la base ni lo que se publica. Sigue sin mostrarse el total de la ciudad.

## Comportamiento

| Elemento | Comportamiento |
|---|---|
| Encabezado | Título «Casos de dengue por barrio», una línea de explicación y el selector «Período» (texto fijo si hay uno solo). Debajo: fechas del período, actualización y, si corresponde, «Datos parciales hasta…». |
| Mapa | 692 px de alto en escritorio (medida del diseño aprobado). Calles atenuadas, «Sin casos» en un neutro liso y color sólo para los barrios con casos. «Menos de 5» conserva los puntos, para no depender sólo del color. Leyenda dentro del marco del mapa. |
| Buscador | Se escribe parte del nombre, sin importar mayúsculas ni tildes, y se elige con mouse, dedo o teclado. Sin resultados, lo dice. Un botón limpia la elección. |
| Barrio elegido | Tarjeta con nombre, cantidad o «Menos de 5 casos registrados», período y nota si su límite está en revisión. El mapa se acerca y lo resalta. |
| Ranking | Los primeros 10 con barra proporcional y «Ver ranking completo». Cada fila es un botón que elige el barrio. Incluye «N de 296 barrios con casos registrados». Los de «Menos de 5» van al final, por orden alfabético. |
| Enlace | `/mapa?periodo=2030-4&barrio=<codigo>` se actualiza al elegir, sin recargar ni llenar el historial. Un barrio desconocido se ignora; un período no publicado abre el más reciente con el aviso actual. |
| Notas | «Sobre estos datos», al pie: origen, privacidad y límites aproximados. «Ver como tabla» se mantiene. |
| Celular | Una columna: encabezado, buscador, mapa, tarjeta del barrio, ranking y notas. Controles de 44 px y sin desborde a 375 px. |
| Cargas y errores | Espacio reservado mientras carga. Se mantienen «Reintentar» y los avisos de período. Sin animaciones si el sistema pide movimiento reducido. |

## Fase 2 · Diseño aprobado

Aprobado por el responsable el 11/12/2026, con el botón «Copiar enlace a este barrio» incluido. Única referencia visual: `C:\Users\santi\FigCraft-Designs\mapa-publico-barrios.figcraft`, página «Mapa público por barrio». Usa la forma real de los barrios y cantidades ficticias.

| Frame | Qué define |
|---|---|
| 01 Escritorio · con datos | Distribución a 1440 px, leyenda, ranking y notas |
| 02 Escritorio · barrio elegido | Tarjeta del barrio, fila resaltada y acercamiento |
| 03 Escritorio · sin publicaciones | Límites, buscador y mensaje |
| 04, 05 y 06 Celular | Lo mismo a 390 px |
| 07 y 08 Buscador | Lista abierta, con y sin resultados |
| 09, 10 y 11 Tarjeta | «Menos de 5», «Sin casos» y sin publicaciones |

**Medidas y reglas para construirlo**

- **Distribución:** desde 1024 px, mapa flexible y panel de 350 px con separación de 18 px, los dos de 692 px de alto. Por debajo, una columna en este orden: encabezado, buscador, tarjeta, mapa, leyenda, ranking y notas. Mapa de 380 px de alto en celular. La vista previa del admin usa siempre una columna.
- **Panel:** buscador, tarjeta y pie fijos; la lista del ranking se desplaza adentro si no entra. Sin publicaciones, el panel mide lo que su contenido.
- **Encuadre:** `zoomSnap: 0.25` para que la ciudad llene el marco. Al elegir un barrio, `maxZoom` 15, para que se vean los vecinos.
- **Calles:** OpenStreetMap con menos saturación, por CSS sobre la capa de calles. La atribución sigue visible.
- **Colores:** «Sin casos» `#e3eae7` liso con borde `#a9bcb7`, sin trama. «Menos de 5» `#fdf0cf` con puntos. Las bandas siguen usando `RAMP`. Barrio elegido: borde `#082b2e` de 3,5 px. Sin publicaciones: relleno blanco translúcido y borde `#5f7f7c`.
- **Leyenda:** de mayor a menor, dentro del mapa en escritorio y debajo en celular. Rótulos a partir de `min` y `max` de cada clase: «21 o más», «11 a 20», «5 a 10», «Menos de 5» y «Sin casos».
- **Ranking:** posición, nombre y cantidad en una línea, con la barra debajo en el color de su clase en el mapa. Fila de 44 px como mínimo. Fila elegida: fondo `--mint` y borde `--teal`.
- **Fechas:** rango del período, actualización y aviso «Datos parciales hasta…» en una línea. Si los datos son ficticios, su aviso va en el mismo lugar.
- **Notas:** «Qué muestra», «Cómo leerlo» (texto de `RANKING_NOTE`) y «Límites de barrio», con «Ver como tabla» en el encabezado de la tarjeta.

## Tareas (de a una, con un commit local cada una)

### 1. Retirar las dos vistas · Sonnet medio
- **Archivos:** `frontend/src/pages/Mapa.jsx`, `AdminSituacionPublico.jsx` (enlace a `/mapa`), `frontend/src/App.jsx`, `App.css`, `components/SigardComponents.jsx`, `services/sigardData.js`; pruebas `local-entry`, `public-map`, `public-home`, `situation-public` y, si cambia su import, `experimental-results` en `frontend/security/`; scripts `situation-public`, `public-home`, `admin-accounts`, `demo-flow` y `predictive` `.browser.mjs`.
- **Contrato:**
  - `Mapa` recibe sólo `predictiveLink` y muestra `PageIntro` y `PublicNeighborhoods`. `App` ya no carga datos por radio ni guarda semana de corte.
  - `sigardData.js` queda con los formateadores y colores que usan otros componentes. Se quitan `loadSigardData`, `getSelectedWeek`, `getSelectedPrediction`, `getExperimentalCollection` y `getDisclaimer`.
  - `SigardComponents.jsx` pierde `TemporalControls`, `MethodNotice` y las ramas `context` y `simulation`. `TerritorialMap` sigue igual para el visor predictivo.
  - `predictiveLink` se pasa sólo si la dirección trae parámetros del visor (`hasViewerParams`).
- **Aceptación:**
  - [x] `/mapa`, `/mapa?ver=barrios` y cualquier otro valor de `ver` abren Barrios. No quedan botones de vista, semana de corte ni textos de simulación.
  - [x] `/mapa` no pide `/data/territorial_context.geojson`, `experimental_spatial_history.geojson` ni `/api/v1/public/weeks`.
  - [x] El mapa de un reporte y el visor predictivo funcionan igual. Los enlaces viejos con sesión siguen redirigiendo.
- **Verificación:** `npm.cmd --prefix frontend run` con `test:public-map`, `test:research`, `test:public-home`, `test:situation`, `test:security`, `lint`, `build` y `test:situation:public:browser` (con Edge).
- **Validación:** pruebas, `lint`, `build` y los navegadores `situation-public` y `public-home` (Edge) pasan. `admin-accounts`, `demo-flow` y `predictive` `.browser.mjs` se adaptaron pero no se ejecutaron.

### 2. Diseño nuevo del módulo · Haiku alto
- **Archivos:** `components/NeighborhoodMap.jsx` y `.css`, `PublicNeighborhoods.jsx`, `pages/Mapa.jsx`, `services/publicNeighborhoods.mjs`, `App.css`; pruebas `public-map`, `situation-public` y `local-entry`, y `situation-public.browser.mjs`.
- **Contrato:** encabezado, mapa, leyenda, panel con ranking, notas, estado sin datos y celular según los frames aprobados. Función pura `displayName(name)` para los nombres (conserva romanos, las siglas «CEF», «RI», «MEC», «ATP», «CGT», «NOA» y «SOEM», e iniciales). Se reutilizan `rankingEntries`, `legendEntries`, `casesText`, `tableRows` y `classStyle`. El selector de barrio actual queda hasta la tarea 3.
- **Reparto con la tarea 3:** acá van la tarjeta del barrio, el borde del elegido y su fila resaltada. Quedan para la 3 el acercamiento del mapa, las filas como botones, el buscador y «Copiar enlace a este barrio».
- **Información del barrio elegido:** va en la tarjeta. El globo del mapa aparece sólo al pasar el cursor, para no tapar los barrios vecinos.
- **Aceptación:**
  - [x] Coincide con los frames a 1440 y 390 px, sin desborde a 375 px. Contraste AA y foco visible.
  - [x] Sin publicaciones se ven los límites, el mensaje y el enlace a Ayuda y reportes.
  - [x] La vista previa del admin funciona con el diseño nuevo, en una columna.
  - [x] Nunca aparece una cantidad de 1 a 4.
- **Verificación:** `test:public-map`, `test:situation`, `test:research`, `lint`, `build` y `test:situation:public:browser`.
- **Validación:** una vuelta de corrección (CSS, títulos y `aria-current`). Pruebas, `lint`, `build` y `situation-public.browser` pasan; capturas ficticias a 1440, 1024, 390 y 375 px sin desborde y fieles a los frames. La vista previa del admin se revisó en la prueba de navegador, sin captura propia.

### 3. Buscador, ranking conectado y enlace compartible · Sonnet medio
- **Archivos:** los de la tarea 2 más `NeighborhoodSearch.jsx` (nuevo), `AdminSituacionPublico.jsx` y los selectores `.nb-select` de `admin-accounts` y `demo-flow` `.browser.mjs` (`demo-flow` además espera `.nb-detail`, que ya no existe: debe leer la tarjeta `.nb-card-zone`).
- **Contrato:**
  - Funciones puras en `publicNeighborhoods.mjs`: `searchNeighborhoods(names, text, limit)`, `readMapParams(search)` y `writeMapParams(search, {periodo, barrio})`.
  - Buscador con patrón ARIA combobox (flechas, Enter, Escape).
  - «Copiar enlace a este barrio» copia la dirección con período y barrio, y confirma «Enlace copiado». Si el navegador no permite copiar, muestra la dirección para copiarla a mano. No aparece en la vista previa del admin.
  - `NeighborhoodMap` recibe `initialSelected` y `onSelectedChange`, opcionales. Sólo `PublicNeighborhoods` escribe la dirección, con `replace`.
  - `periodo` usa la clave existente `periodKey` («2030-4») y `resolvePeriodChange`. «Ver en el mapa público» abre el bloque elegido en el admin.
- **Aceptación:**
  - [x] Elegir desde el buscador, el ranking o el mapa da el mismo resultado: resalta, acerca, muestra la tarjeta y actualiza la dirección.
  - [x] Abrir un enlace copiado restaura período y barrio. Valores inválidos no rompen la página ni activan el visor predictivo.
  - [x] Cambiar de período conserva el barrio elegido. Una respuesta tardía no pisa la última elección.
  - [x] Todo se puede usar con teclado, sin 296 paradas de Tab.
- **Verificación:** la misma de la tarea 2.
- **Validación:** sin correcciones. Pruebas, `lint`, `build` y `situation-public.browser` pasan; además, recorrido ficticio propio: buscador con teclado y sin resultados, ranking, copiar enlace, cambio de período, limpiar, historial sin entradas nuevas, enlaces válidos, inválidos y con período despublicado, y celular. `admin-accounts` y `demo-flow` `.browser.mjs` se adaptaron pero no se ejecutaron.

### 4. Documentación y regresión · Haiku alto
- **Archivos:** `docs/mvp-funcionalidades.md`, `docs/mvp-functional-status.md`, `docs/manuales/manual-administrador.md`, `manual-instalacion.md`, `docs/tecnica/arquitectura.md`, `limitaciones.md`, y una nota en `docs/specs/publicacion-mapa-barrios.md`. Además, quitar `disclaimer` (sin efecto desde la tarea 1) de `DemoWorkspace.jsx` y `PredictiveLocalViewer.jsx`.
- **Aceptación:**
  - [x] Ningún documento vigente describe las dos vistas como disponibles en `/mapa`. Los históricos no se reescriben.
  - [x] Queda anotado que los archivos y rutas por radio se conservan, quién los usa, y que sin backend `/mapa` muestra sólo límites.
- **Verificación:** `test:public-map`, `test:situation`, `test:research`, `test:public-home`, `test:backtest`, `test:admin`, `test:security`, `test:dev`, `lint`, `build`, `test:situation:public:browser`, `check_repository_security.py` y `git diff --check`.
- **Validación:** una vuelta de corrección (§5 y artefactos de `mvp-funcionalidades.md`). Las 13 verificaciones pasan según el constructor, sin errores. `git diff --check` y `check_repository_security.py` se repitieron después de la corrección. Se quitó `disclaimer` de `DemoWorkspace.jsx` y `PredictiveLocalViewer.jsx`.

## Fuera de alcance

Borrar archivos, rutas, tablas o el importador de datos por radio; tendencia entre períodos; cambios en la API, umbrales o publicación; renombrar barrios en la base; ML, Docker, PostGIS y despliegue.

## Validación final

1. En cada tarea se revisa el diff, se repite la prueba focalizada y, en la 2 y la 3, se comparan capturas ficticias contra los frames a 1440 y 390 px.
2. El responsable prueba con sus datos en `npm run dev`: `/mapa`, cambio de período, búsqueda de un barrio, un clic en el ranking y un enlace copiado en otra pestaña.
