# Estado funcional del MVP

## SIGARD v1.0 académica — cierre final, 21/10/2026

**Terminada para demostración local.** Los recorridos esenciales se conservan
en sus módulos existentes. No quedan P0 ni P1 de producto abiertos dentro de
este alcance; no se agregan funcionalidades ni se habilita operación sanitaria.
Se corrigieron dos problemas del ensayo de navegador: reconexión HMR entre
servidores sucesivos y navegación que todavía suponía el antiguo inicio público.
La aplicación, producción y los artefactos A/B no necesitaron modificaciones.

Aceptación actual: demo real con A/B, diferencia B − A, semana/radio, métricas,
historial, prevención/directorio, reporte ficticio, seguimiento, administración,
actualización, logout, eliminación de SQLite y reinicio vacío. Chromium a
1440/390 px, sin errores JavaScript ni desbordamiento horizontal; también
verificados reintentos/idempotencia, filtros/CSV, cuentas y revocación de sesiones.
El primer ensayo completó la demo pero abortó al cambiar a desarrollo; sólo
la repetición con la transición corregida cuenta como aprobada.

Pruebas actuales: backend aislado **177 aprobadas y seis omitidas PostgreSQL**;
frontend: investigación 18, mapa 5, ciudadano 4, recursos públicos 15,
coordinador 18 y demo 11 aprobadas; lint/build y **178 controles estáticos de
seguridad** aprobados. Los ensayos de procesos/navegador usaron permisos para
cerrar sus propios árboles de Windows; el intento restringido fallido se excluye.
Sin entrenamiento, inferencia, auditoría científica nueva, Docker ni acceso a 5432.

La matriz global **15 completas, ocho parciales y tres bloqueadas** se conserva:
las ocho parciales tienen el recorrido académico necesario; sus faltantes son
operación persistente/PostGIS, vigencia institucional, retención supervisada,
despliegue y accesibilidad integral. Target epidemiológico acreditado, alertas
oficiales y edición sanitaria institucional quedan fuera de v1.0. También quedan
fuera validación independiente, nuevos entrenamientos y acreditación de
cobertura/episodios. No son defectos de software que bloqueen esta entrega.
P2 pospuesto: compactar la franja de demo en móvil; el recorrido permite scroll.

Entrega: desde `frontend`, `npm run dev` para desarrollo A/B o
`npm run dev:demo` para el circuito integral; abrir `http://127.0.0.1:5173/`.
Cuenta temporal sólo en terminal; **Ctrl+C** elimina los datos de esa demo.
Preparación y recorrido en [README](../frontend/README.md) y
[guion vigente](SIGARD-resumen-desarrollo.md#8-guion-académico-de-siete-minutos).
Las secciones siguientes conservan evidencia histórica y su alcance original.

Cierre funcional del 21/10/2026: rama `entrenamiento-ML`. Alcance: prototipo académico,
no sistema sanitario operativo. Esta matriz contrasta documentación con código;
no toma los estados históricos del plan como prueba de implementación.

## Inicio y «Ayuda y reportes» sin contenido repetido (diseño v3) — 05/12/2026

Según `docs/diseno/inicio-v3/` y `docs/diseno/ayuda-v3/`. El contenido sanitario deja de repetirse
entre la portada y `/prevencion`; las rutas no cambian.

- **Menú:** «Situación actual» pasa a «Inicio» (`/`) y «Prevención y ayuda» a «Ayuda y reportes»
  (`/prevencion`). El resto del encabezado no cambia.
- **Inicio (`pages/Dashboard.jsx`):** concentra todo el contenido sanitario publicado, completo
  (sin vista previa de 3 ítems ni «Ver todo»): «Qué podés hacer hoy» con la tarjeta `prevencion` a
  todo el ancho (lista en 3 columnas en escritorio, 1 en celular) y debajo, en dos columnas de igual
  altura, `control-vectorial` y «Protección personal»; «Más información preventiva»
  (`#mas-informacion`, secciones publicadas fuera de `PAGE_SLUGS`, el mismo criterio que usaba
  `/prevencion`); «Síntomas y cuándo consultar» con tarjetas de igual altura y la frase fija
  «SIGARD brinda orientación general; no realiza diagnósticos.»; y «Teléfonos y canales oficiales»
  sin cambios. Los textos reservados `prevencion-resumen`, `prevencion-principio` y
  `sintomas-encabezado` se muestran sólo si están publicados; sin ellos no aparece nada (tampoco
  «Contenido pendiente…»). «Cómo prevenir» baja a `#hoy` en la misma página, y un ancla en la
  dirección (`/#sintomas`) se alcanza cuando termina de cargar el contenido.
- **Quitado de Inicio:** «La ciudad en números» (cifras, semanas recientes, tendencia y calendario)
  y la carga del paquete de actividad; el subtítulo queda fijo. La vista «Actividad registrada»
  (`/actividad`) no cambia.
- **Ayuda y reportes (`pages/Prevencion.jsx`):** sólo centros de salud, reporte anónimo y
  seguimiento, con el índice fijo «Centros de salud · Reportar · Seguimiento». Se borraron
  `PreventionGuide.jsx` y `SymptomsAlert.jsx` y las reglas de los bloques quitados en
  `PreventionPage.css` (`Prevention.css` se conserva: lo usa Administración). Sigue usando
  `loadPreventionData` para los centros y el número de emergencia. Las anclas viejas `#prevenir`,
  `#sintomas`, `#contactos` y `#mas-informacion` redirigen (con reemplazo en el historial) a
  `/#hoy`, `/#sintomas`, `/#contactos` y `/#mas-informacion`; `#reportar`, `#centros` y
  `#seguimiento?codigo=…` siguen igual.
- **Pruebas:** `test:public-home` (16), `test:prevention` (12, con la redirección de anclas),
  `test:research` (23) y los recorridos `test:public-home:browser` (disposición a 1440 y 390 px,
  textos de introducción y «Más información» con secciones ficticias, anclas viejas, Ayuda y
  reportes), `test:prevention:browser` y `test:content:layout:browser` (lo publicado desde
  Administración se comprueba ahora en `/`). Capturas del manual ciudadano regeneradas.

## Ingreso del personal (diseño «Login SIGARD v2») — 01/12/2026

- `AdminLoginForm.jsx` (único login de `/admin/*`), `AdminLogin.css` (tokens `--sg-*`),
  `StaffHeader.jsx` (encabezado reducido sin menú) y `services/adminLogin.mjs` (validación,
  mensajes y vistas de desarrollo). Usa el endpoint existente `POST /api/v1/admin/session`.
- Cinco estados: normal, foco, error de campos, cargando y error de credenciales. Un único
  mensaje para correo inexistente y contraseña incorrecta (401/422); el correo se conserva y la
  contraseña se vacía. No hay estado «sesión vencida» ni cierre por inactividad (decisión del
  responsable, 01/12/2026).
- «Administración» salió del menú público; el acceso es «Acceso para personal», en el pie.
- Vistas en desarrollo: `/admin?estado=foco|campos|cargando|credenciales` (sólo `vite dev`;
  el build no las incluye).
- Pruebas: `test:admin` (incluye `admin-login.test.mjs`), `test:admin-login:browser`
  (1440/390 px, foco, anuncios, Mostrar/Ocultar, doble envío, contraste, 16 px, 44 px),
  `admin-home.browser` y `admin-accounts.browser` (login real con SQLite descartable).
- Sesión sin vencimiento (decisión del responsable, 01/12/2026): el token ya no lleva `exp`
  (`backend/app/security.py`; se quitó `access_token_expire_minutes`) y el marco no tiene
  temporizador ni «vence en N min». Nuevo `POST /api/v1/admin/session/logout` (204): incrementa
  `token_version` y anula todas las sesiones de esa cuenta; «Cerrar sesión» lo llama antes de
  borrar la sesión del navegador y, si el servidor no lo confirma, la borra igual y lo avisa.
  Las sesiones siguen terminando con 401 (cambio de contraseña, desactivación, cierre). Los
  tokens emitidos antes del cambio conservan su `exp` y se rechazan al vencer.

## Situación actual · semanas históricas en el mapa (admin) — 08/12/2026

Estado: **implementada y probada con SQLite y datos ficticios**. PostGIS sigue pendiente (ítem 17 de limitaciones).
SPEC `docs/specs/situacion-semanas-historicas.md`.

- **Backend (sin migración):** `GET /api/v1/admin/situation/weeks` (semanas con casos activos y su cantidad) y
  `GET /api/v1/admin/situation/years/{epi_year}/cases` (casos activos del año, sin dirección). La confirmación de una
  importación suma `latest_epi_year`.
- **Frontend:** selector de año y de semana con cantidades en `/admin/situacion`, y vista de año completo (mapa en canvas
  y resumen por semana). «Ver en el mapa», tras importar, abre el año más reciente del lote (`?anio=AAAA`).
- **Pruebas:** `test_situation_weeks.py`, `test_situation_imports.py`, `test:situation`, `test:situation:year:browser` y
  `test:situation:excel:browser`, todas con SQLite y datos ficticios. No se leyó `data/` ni se inició PostGIS.
- **Límites:** la cantidad de una semana cuenta sus casos propios en toda la ciudad; el mapa de esa semana usa la ventana
  de transmisión, así que puede mostrar otro número.

## Publicación del mapa por barrio — 11/12/2026

Estado: **publicación implementada y probada con SQLite y datos ficticios; PostGIS sin verificar**. Sin autorización
institucional acreditada (ver `docs/tecnica/limitaciones.md`, ítem 27). SPEC `docs/specs/publicacion-mapa-barrios.md`, tareas 1 a 4.

- **Backend:** migración `20261211_01` con `neighborhood_publications` y `neighborhood_publication_audit`. Rutas admin
  `GET` y `POST /api/v1/admin/situation/publications` y `DELETE /api/v1/admin/situation/publications/{epi_year}/{block}`.
  La respuesta pública `GET /api/v1/public/neighborhood-counts` sirve la foto guardada, sin consultar casos, con
  `Cache-Control: no-cache`.
- **Frontend:** pantalla `/admin/situacion/publico` para elegir el bloque, ver la vista previa, publicar, actualizar y
  despublicar. En `/mapa`, la capa «Barrios» muestra el bloque publicado con selector de período, mapa, tabla y ranking.
- **Auditoría:** categoría «Publicación del mapa» en `/admin/auditoria`, con «Bloque publicado», «Publicación actualizada» y
  «Bloque despublicado». Sólo registra el año y el bloque.
- **Decisiones del responsable (11/12/2026):** cantidad exacta desde 5 casos y «Menos de 5» por debajo, al final del
  ranking; el admin ve siempre el número exacto. El público ve la foto publicada y el admin ve «Hay cambios sin publicar»
  hasta actualizarla. Varios bloques publicados a la vez. El interruptor del ranking se guarda por bloque. No se publica el
  total de la ciudad. Se retira el modo `fixture`.
- **Entorno:** `npm run dev` activa la publicación sin configurar nada. En un servidor desplegado, `SIGARD_PUBLIC_NEIGHBORHOOD_COUNTS=on`.
- **Pruebas (11/12/2026):** `test_admin_audit.py` (15), `test:admin` (27), `test:situation` (108), `test:public-map` (23),
  `test:security` (16), `test:dev` (29), regresión backend aislada (862 pasadas y 6 omitidas) y auditoría estática (200
  comprobaciones, 0 candidatos sensibles). `test:situation:public:browser` pasa con Edge y casos ficticios: publicar,
  actualizar y despublicar desde el admin, y verlo en `/mapa`.
- **Límites:** ver `docs/tecnica/limitaciones.md` ítems 27, 28, 30 y 31, y PostGIS sin verificar (ítem 17). El umbral sigue
  provisorio; la redacción del ranking no fue revisada por comunicación.
- **Mapa público, sólo barrios (11/12/2026, tareas 1 a 4):** `/mapa` abre directo en «Casos de dengue por barrio». Se
  retiraron las vistas por radio y la semana de corte, y el pie ya no muestra «Último corte epidemiológico» ni «Fuente
  técnica». Esto supera lo que dice la sección de la pantalla de inicio sobre el pie de `/mapa`. Incluye buscador,
  tarjeta del barrio, «Copiar enlace a este barrio» (`/mapa?periodo=AAAA-B&barrio=<código>`) y ranking conectado.
  Sin API o sin publicaciones, `/mapa` muestra sólo los límites, el buscador y «Todavía no hay datos publicados».
  Los archivos por radio se conservan (`docs/mvp-funcionalidades.md`, §3 y artefactos).

## Situación actual · Iteración D (mapa público por barrio, D1–D3) — 01/12/2026

> **Reemplazada** en lo que respecta a la publicación por la sección «Publicación del mapa por barrio — 11/12/2026».

Estado: **implementada y probada sólo con datos ficticios; apagada por defecto**. La ciudadanía no ve conteos por barrio
mientras `SIGARD_PUBLIC_NEIGHBORHOOD_COUNTS` valga `off` (el valor por defecto). No hay publicación real: el botón «Publicar»
de la vista previa del admin está deshabilitado. SPEC `docs/specs/admin-situacion-actual.md`, §9.

- **Backend (sin migración):** `GET /api/v1/public/neighborhood-counts` (404 con el flag apagado; con `fixture`, conteos
  ficticios) y `GET /api/v1/admin/situation/public-preview` (vista previa del admin, `published: false`, con `fictitious`).
  Bloques de 4 SE, SE 53 en el bloque 13, clases según `SIGARD_PUBLIC_MIN_COUNT` (5 por defecto).
- **Frontend:** capa «Barrios» en `/mapa` (delimitación estática con atribución DGEyC 2025, calor por clase con trama o puntos,
  leyenda, ranking «Barrios con más casos registrados», tabla «Ver como tabla», selector de barrio por teclado). Sin API o con
  el flag apagado, sólo la delimitación. Pantalla admin `/admin/situacion/publico` («Así lo verá el público»), con enlace desde
  el encabezado de situación actual.
- **Decisiones:** `menos_del_umbral` es el código estable de «Menos de U»; el rótulo lo da la API. Períodos abiertos: 422.
  Límites `dudoso` visibles con la nota «Límite aproximado en revisión». Período por defecto: último bloque cerrado.
- **Pruebas:** `test:situation` (78), `test:public-map` (12, incluidas 4 SSR de `NeighborhoodMap`),
  `backend/tests/test_neighborhood_counts.py`, y `test:situation:public:browser` (D1 con `fixture`, D2 con `off`, D3 admin).
- **Límites:** ver `docs/tecnica/limitaciones.md` ítems 27–31. PostGIS sin verificar (ítem 17).

## Situación actual · Borrar cargas de Excel (admin) — 09/12/2026

SPEC `docs/specs/borrar-cargas-excel.md`, tareas 1 y 2. Borrar una carga importada **retira** sus casos (activo → retirado,
con auditoría); no hay borrado físico ni restauración. Para recuperarla, se vuelve a subir el archivo.

- **Backend (tarea 1, commit `60e1376`):** `GET …/imports/{id}/withdrawal` (resumen) y `DELETE …/imports/{id}`, lote `borrado`
  con `deleted_cases`, migración `20261209_01` y duplicadas sólo contra casos activos. Pendiente: aplicar la migración en el
  entorno local del responsable; PostGIS sin verificar.
- **Frontend (tarea 2):** botón de tacho en «Últimas cargas» sólo para lotes importados; diálogo `ImportDeleteDialog`
  (C7) con resumen, foco inicial en «Cancelar» y error dentro del diálogo; aviso verde tras borrar (C8) y estado «Borrada ·
  N casos retirados» en la fila. Variante `.ui-button-danger`. Manual §8, «Borrar una carga».
- **Pruebas:** `npm run test:situation` (llamadas, etiquetas, formato de semanas, aviso y contraste del botón de peligro) y
  `npm run test:situation:excel:browser`, paso 8: tacho con mouse y teclado, Escape, X, «Cancelar», 375 px y aviso.
- **CORS:** `backend/app/main.py` admite también `DELETE` en `allow_methods` (antes el preflight respondía 400 «Disallowed
  CORS method»). La prueba de preflight de importaciones lo incluye (`test_situation_imports.py`).

## Situación actual · Iteración C (importación de Excel SISA, admin) — 01/12/2026

Pantallas C1–C5 del SPEC `docs/specs/admin-situacion-actual.md` (§8), en `/admin/situacion/excel`. Implementada en SQLite
(backend y frontend); PostGIS sin verificar.

- **Backend:** subida multipart en memoria (sin escribir el archivo), normalización de encabezados, validación por fila,
  remapeo, confirmación idempotente, reporte de errores neutralizado y plantilla.
- **Frontend:** stepper de tres pasos, selector de hoja, mapeo con selects, contadores y pestañas, progreso indeterminado,
  resultado y descargas autenticadas. Validación previa de extensión y tamaño; el navegador no lee el archivo. La ventana y la
  SE de los casos importados se cuentan desde el inicio de síntomas (FIS). Si una fila no tiene FIS (relleno «Sin dato», «S/D» o
  «-»), usa la fecha de toma de muestra; la FIS mal escrita sigue siendo error y el caso no guarda una FIS inventada.
- **Pruebas:** `npm run test:situation` (validación, etiquetas, transporte y privacidad), `npm run test:situation:excel:browser`
  (recorrido C1–C5 con libros ficticios generados en memoria) y `backend/tests/test_situation_imports.py`.

## Situación actual · Iteración B (carga manual y edición, admin) — 01/12/2026

Pantallas B1–B3 del SPEC `docs/specs/admin-situacion-actual.md` (§7), solo para administración, en
`/admin/situacion/cargar`, y edición de un caso en `/admin/situacion/casos/:id/editar`. **Implementada en SQLite;
la verificación en PostGIS queda pendiente.** Los datos de prueba son ficticios; la carga real es sólo local.

- **Backend:** `POST /api/v1/admin/situation/cases` y `GET /neighborhoods/locate`, sin migración. Auditoría `create`.
  Los errores de contenido responden 422 con un mensaje por campo.
- **Frontend:** formulario en tres secciones (ubicación con mapa, pegar enlace o coordenadas y barrio sugerido;
  domicilio y barrio; fechas con SE calculada), panel «Antes de guardar», validación al salir del campo con
  resumen de errores enfocado, y confirmación B3 con «Ver en el mapa» y «Cargar otro caso». La edición reutiliza el
  formulario: ubicación de sólo lectura y sólo se envían los cambios.
- **Decisiones:** los enlaces cortos no se resuelven (sin red); «Sin barrio» no se admite al cargar; la fecha de
  síntomas no se pide (el diseño no la muestra); la vista previa usa la ventana por defecto de 10 días.
- **Pruebas:** `npm run test:situation` (incluye `coordinates.test.mjs` y `situation-cargar.test.mjs`) y
  `npm run test:situation:cargar:browser` (`frontend/scripts/situation-cargar.browser.mjs`, con la fixture SQLite
  descartable). Resultados en el informe de verificación.
- **Pendiente:** PostGIS (`ST_Contains` en la carga), validación epidemiológica de la ventana y fuente del clima.
  Límites nuevos en `docs/tecnica/limitaciones.md`, ítems 17 y 19–20.

## Situación actual · Iteración A (mapa de situación, admin) — 01/12/2026

Pantallas A1–A4 del SPEC `docs/specs/admin-situacion-actual.md` (§6), solo para administración, en
`/admin/situacion`. **Implementada en SQLite; la verificación en PostGIS queda pendiente.** Los casos son
de uso interno y la ubicación exacta no se publica. Los datos de prueba son ficticios.

- **Backend:** tablas `confirmed_cases`, `confirmed_case_audit` y `weekly_weather` (migración
  `20261201_02`, nuevo head). Calendario epidemiológico `ar-snvs-2020-2026-v1` portado a
  `app/epi_calendar.py`. Rutas `GET/PATCH /cases`, `GET /summary` y `GET/POST /weather`, con auditoría.
- **Frontend:** entrada «Situación actual» en el menú admin (grupo Operación). Mapa con casos y barrios,
  indicadores, filtros (SE, fechas, ventana 8–12 días, barrio), lista y detalle del caso con «Quitar del
  mapa», y carga de clima por SE en un diálogo.
- **Decisiones:**
  - la SE elegida fija la fecha de referencia como `min(sábado de la SE, hoy)`; con «Hasta», la referencia es `min(Hasta, hoy)` y el selector queda fijo mostrando esa SE;
  - ventana de 8 a 12 días, por defecto 10, **a validar**;
  - `include_outside_window` lista los 30 días previos a la referencia;
  - «Quitar del mapa» cambia el estado a `retirado`; el registro no se borra;
  - las respuestas incluyen `is_fictitious`;
  - los cambios de clima se auditan con año y SE;
  - «Cargar caso» y «Subir Excel SISA» quedan deshabilitados hasta las iteraciones B y C;
  - «Editar» queda diferido a B: la API ya acepta cambios de dirección, barrio y fechas, pero la pantalla no los ofrece.
- **Pruebas:** ver informe de verificación.
- **Pendiente:** PostGIS (migración y `ST_Contains`), validación de la ventana, fuente oficial del clima
  y las iteraciones B, C y D.

## Situación actual · Iteración 0 (barrios) — 30/11/2026

Base del módulo «Situación actual» del admin (SPEC `docs/specs/admin-situacion-actual.md`, §5).
**Implementada en SQLite; la verificación en PostGIS queda pendiente.** Sin interfaz todavía: las
pantallas llegan en las iteraciones A–D.

- **Capa:** 296 barrios del plano DGEyC 2025 (247 `ok` y 49 `dudoso`), límites aproximados y no
  oficiales. Georreferenciación afín (UTM 19S) con RMSE de 18,99 m sobre 8 puntos; superposición sobre OSM aprobada por el
  responsable el 30/11/2026. Detalle en [barrios DGEyC 2025](barrios-dgeyc-2025.md).
- **Backend:** tabla `neighborhoods` (migración `20261201_01`), importador idempotente
  (`python -m app.neighborhood_import`), `GET /api/v1/public/neighborhoods` (404 sin carga) y
  `GET /api/v1/admin/situation/neighborhoods` (admin).
- **Seguridad:** la capa pública está en la allowlist de activos (`frontend/security/public-assets.json`).
- **Pruebas:** ver informe de verificación.
- **Pendiente:** PostGIS (migración y búsqueda por punto), revisión de los 49 `dudoso`, dos nombres de
  la leyenda sin hallar y licencia a confirmar con la DGEyC.

## Portada pública ciudadana — 27/11/2026

La ruta `/` («Situación actual», desde el 05/12/2026 «Inicio»; ver arriba) pasó a ser una portada para la ciudadanía, en siete bloques:
accesos (cómo prevenir, reportar un posible criadero, ver el mapa); registros de la ciudad en las
últimas 8 semanas con fecha del dato y tendencia; qué hacer hoy y síntomas, tomados del contenido
preventivo publicado con su fuente; cómo funciona el reporte y su privacidad; calendario de temporada
en períodos de 4 semanas; y sobre SIGARD, privacidad y canales oficiales.

- **Datos:** sólo el paquete autorizado de actividad (`GET /api/v1/public/activity`, serie semanal
  de la ciudad con valores menores a 5 como «<5»/«oculto»). Sin autorización institucional responde
  404 y la portada muestra un estado vacío; nunca convierte un valor protegido en cero. La
  tendencia y el total de un período se calculan sólo si todas sus semanas son visibles. Con el
  paquete ficticio se muestra «Datos ficticios de demostración» en ambos bloques.
- **Contenido sanitario:** secciones publicadas (`/api/v1/public/prevention` o respaldo estático)
  con su fuente; la portada no escribe síntomas ni consejos propios. Los contactos y el número de
  emergencia se muestran sólo con estado `publicado`/`confirmado`.
- **Quitado de la vista pública:** predicción departamental, ranking de radios por percentil y
  nombre del modelo (decisión del responsable). La simulación espacial y el contexto territorial
  siguen en `/mapa`, sin cambios. `/` ya no carga la publicación del MVP.
- **Pruebas:** `test:public-home` (11) y `test:public-home:browser` (390 px y 1440 px, paquete
  ficticio y estado vacío, contraste AA, texto ≥ 16 px, accesos y teclado).
- **Ajustes de presentación (27/11/2026, segunda etapa):** nuevo orden (accesos, franja de
  alarma, qué hacer hoy, síntomas, reporte, datos de la ciudad, teléfonos, sobre SIGARD). La franja
  arma una línea con el título y los ítems publicados de `signos-alarma` y llama al número de
  emergencia publicado/confirmado (sin él, enlace a `#sintomas`). Prevención y síntomas muestran los
  3 primeros ítems de cada sección con «Ver todo»; los signos de alarma, completos y en rojo claro.
  Registros y calendario forman un solo bloque «Datos de la ciudad» (un único mensaje sin
  autorización, y el subtítulo omite «años anteriores»). Contactos: códigos cortos destacados con
  botón, el resto agrupado por nombre, una sola línea «Revisado…» y fuentes en un desplegable. El
  pie de `/` ya no muestra el corte epidemiológico ni la fuente técnica; `/mapa` los conserva.
  Pruebas: `test:public-home` (14) y `test:public-home:browser` (franja y botón sin scroll a
  390×844, signos completos, 3 ítems + «Ver todo», un bloque de datos, pie, contraste AA, ≥ 16 px).
- **Contactos destacados (tercera etapa):** sólo los marcados con `"category": "emergencia"` en
  `prevention_content.json` (107 y 911); un número corto sin esa marca va a la lista breve.
- **Frases sanitarias de `/prevencion` (tercera etapa):** `PreventionGuide` y `SymptomsAlert` ya
  no escriben frases propias. Las cuatro frases que tenían en el código no existían en el contenido
  publicado; se retiraron sin reescribirlas y sus lugares leen las secciones reservadas
  `prevencion-resumen`, `prevencion-principio` y `sintomas-encabezado`. Mientras no se publiquen
  desde Administración, se ve «Contenido pendiente de publicación por el equipo de salud.» (y el
  título «Síntomas»). Una prueba (`test:prevention`) falla si vuelven a aparecer textos sanitarios
  en esos componentes.
- **Fotos de la portada (30/11/2026):** 10 fotos con licencia libre (Unsplash License y Pexels
  License, verificadas en la página de cada foto) en `frontend/src/assets/portada/`, empaquetadas por
  Vite en WebP de menos de 150 KB (497 KB en total). Se recortaron con el Chrome de Puppeteer, sin
  dependencias nuevas, y los créditos están en `CREDITOS.md`. Encabezado (decorativa; oculta hasta
  600 px y con carga diferida, así el celular no la descarga), franja «Revisá estos 6 lugares», tarjeta «Protección
  personal» y reporte ciudadano (decorativa); los signos de alarma no llevan imagen. Cada lugar de la
  franja y la tarjeta se muestran sólo si su palabra figura en la sección `prevencion` publicada con
  fuente (`publishedPlaces`, `protectionItem`). Mismo radio y proporción por bloque, y un tinte sutil
  con el color principal por CSS. La distribución admite `.webp` en `assets/`
  (`security/public-assets.mjs`). Pruebas: `test:public-home` (18) y `test:public-home:browser`
  (franja de alarma y 107 sin scroll a 390×844, alt o decorativa, carga diferida, imágenes sólo del
  propio sitio, peso informado). **Pendiente:** neumáticos y floreros; primero hay que sumarlos al
  contenido publicado con su fuente oficial.
- **Portada compacta en celular (30/11/2026):** hasta 600 px no se muestran la foto del encabezado
  ni el subtítulo, que queda sólo para lectores de pantalla porque los tres accesos dicen lo mismo.
  El título baja a 24 px y entra en una línea, los accesos pasan a 44 px de alto y se achican los
  márgenes de la franja de alarma; los textos sanitarios y los tres accesos no cambian.
  `test:public-home:browser` comprueba la franja de alarma y el 107 sin scroll también a 360×740
  y 375×667, y 24 px libres a 390×844. Medido con el paquete ficticio (el caso más alto): la franja
  termina en 621 px a 390×844, en 644 px a 360×740 y en 644 px a 375×667 (23 px libres).
- **Pendiente:** cargar esas tres secciones con su fuente; el panel de emergencia del encabezado de
  `/prevencion` (`pages/Prevencion.jsx`: «Ante signos de alarma», «No esperes. Buscá atención
  urgente.») sigue escrito en el código y no formó parte de esta etapa.
- **Rediseño visual de la portada (01/12/2026):** según `docs/diseno/inicio-final.png` (FigCraft
  «Inicio SIGARD - final»). Poppins (títulos) e Inter (texto) servidas por el proyecto (Fontsource
  5.3.0, OFL), columna de 1200 px. Encabezado público con «Emergencias» (número del contacto de
  emergencia publicado, `EmergencyChip`) y «Reportar criadero», sin la franja «Vista pública /
  Demostración local» ni la etiqueta «Prototipo académico» (Administración conserva su franja);
  hasta 640 px, menú desplegable («Menú», `aria-expanded`, Escape devuelve el foco). Portada en
  franja verde con tarjeta flotante «Llamá al…» (número publicado); bloques: qué hacer hoy (cada
  lugar con el ítem publicado que lo nombra, `placeItems`), síntomas, «Avisá sobre un posible
  criadero» (la tarjeta del código muestra sólo el formato `SGD-RPT-XXXXXX`), «La ciudad en
  números» y teléfonos en tarjetas. «La ciudad en números» usa sólo el paquete autorizado
  (`cityNumbers`: última semana, últimas 4, tendencia y semanas con datos; un valor protegido nunca
  se convierte en número y bloquea los totales que lo incluirían), columnas de 8 semanas (barras
  horizontales en el celular) y el calendario; sin paquete, una tarjeta con el aviso vacío. «Sobre
  SIGARD» pasó al pie de todas las páginas públicas, sin «prototipo» y con «No es un servicio
  oficial del Municipio ni del Ministerio de Salud y no reemplaza la consulta médica». Los textos
  del diseño que no están publicados («Información del Ministerio de Salud», «Prevención 2026»,
  consejos cortos por lugar, cifras y código de ejemplo) no se usaron. En `/mapa` la advertencia de
  la capa sintética se escribe en `Mapa.jsx` (igual con API o respaldo estático), sin «prototipo»:
  la metadata publicada conserva su redacción anterior. Pruebas: `test:public-home` (19),
  `test:research` (23, con el menú y la advertencia del mapa) y `test:public-home:browser`.

## Entorno integral de demostración descartable — 21/10/2026

`npm run dev:demo` desde `frontend` coordina Vite 5173, investigación A/B 8765
y FastAPI ciudadana/administrativa 8766, exclusivamente en `127.0.0.1`.
Reutiliza los módulos y esquema de la fixture SQLite, con configuración interna
aislada y doble guard contra otros drivers/archivos. Genera una cuenta inventada
por sesión, mantiene autenticación/permisos/revocación y bloquea geocodificación.
No necesita Docker, PostgreSQL ni servicios externos; en este modo se omiten
teselas/fuentes remotas y se usa ubicación ficticia manual. La franja de demo
separa reportes temporales de A/B retrospectivo, MVP sintético y contexto público.

El inicio habitual `npm run dev` sigue coordinando sólo frontend e investigación;
producción conserva sus rutas/endpoints y no incorpora el modo ni el endpoint
8766 en su JavaScript. Los modelos/etiquetas/predicciones y la cartografía no se
modificaron ni recalcularon. El MVP usa su respaldo aprobado; la base temporal no
simula una publicación territorial ni reemplaza la integración PostGIS pendiente.

**Comprobado en navegador real:** selección de semana/radio, tres vistas A/B,
historial y seis métricas por partición; prevención/27 centros; alta ficticia,
seguimiento sin campos privados; login temporal, revisión, cambio de estado,
recarga administrativa con el cambio persistido y mensaje público actualizado.
Ctrl+C eliminó SQLite y liberó los listeners propios. Una segunda sesión no
encontró el reporte y rechazó el token anterior; volvió a limpiarse. Se comprobó
la ruta real del coordinador habitual sin API ciudadana, y preview de producción
sin aviso/control demo ni peticiones A/B/8766. Sin simulación de respuestas HTTP,
sin solicitudes externas en la demo y sin guardar credenciales/reportes/scores.
Aviso y navegación revisados a 1440/390 px, sin desbordamiento horizontal.

**Pruebas:** 11 nuevas de demo, incluidas verificaciones Python aisladas; 18 del
coordinador original, 18 de investigación, cinco del mapa público, cuatro del
cliente ciudadano y 15 de recursos públicos. Backend aislado: 177 aprobadas y
seis omitidas de PostgreSQL; avisos de deprecación existentes. Lint, build,
178 controles estáticos de seguridad y `git diff --check` aprobados. La prueba de
procesos y Chromium requirieron permisos fuera del sandbox de Windows para
cerrar sus procesos propios; los intentos fallidos no cuentan como aprobados.
El navegador detectó una consulta heredada a Google Fonts: se corrigió sólo para
la demo y se añadió regresión. Una ejecución simultánea de las pruebas y el
comando demo rechazó correctamente los puertos ocupados; se verifican por separado.

**Límites:** SQLite actual, sin comprobación PostGIS ni evaluación científica
nueva; no acredita vigencia sanitaria, lector de pantalla ni teléfono físico.
La limpieza cubre salida/fallo coordinado; una caída del sistema o terminación
forzada puede dejar temporales ignorados, nunca reutilizados como nueva sesión.
Recorrido y comandos en [frontend/README.md](../frontend/README.md) y
[guion académico](SIGARD-resumen-desarrollo.md#8-guion-académico-de-siete-minutos).
El estado global de requisitos sanitarios permanece condicionado; completar una
demo técnica no habilita operación epidemiológica ni modifica los bloqueos de
la matriz histórica que sigue.

## Panel territorial A/B y demostración académica — 21/10/2026

Se amplió la interfaz existente, sin nuevos modelos ni cambios del backend:

- Un solo mapa con **Modelo A**, **Modelo B** y **Diferencia B − A**. A/B usan
  los mismos intervalos [0,1]; la resta usa una escala divergente fija [−1,1],
  cero independiente y gris para ausencia. Sólo se restan scores validados de
  la misma semana/radio; la diferencia existe en memoria y no se guarda/exporta.
- Selección compartida entre mapa y selector textual, foco/contorno del polígono,
  semana conservada entre vistas y detalle con ambos scores, resta, disponibilidad
  y contexto. Las colecciones semanales alimentan mapa y detalle sin otra petición
  por radio. Cancelación y claves de consulta impiden mostrar respuestas obsoletas.
  Si falla un modelo se conserva el resultado válido del otro; se ofrece reintento.
- Seis métricas congeladas por partición, direcciones de interpretación y síntesis
  construida desde los valores disponibles, con empates, faltantes y compromisos.
  Brier menor es mejor; las restantes mayor es mejor. Sin ganador general cuando
  se contradicen, sin baseline inventado, umbral nuevo o métricas recalculadas.
- Orientación desplegable, controles, mapa/detalle, desempeño, evolución y
  metodología/procedencia. Se aclaran variables de A/B y el uso de etiquetas
  provisionales por ambos. Los límites esenciales quedan visibles al inicio.
  El MVP sintético/contexto sigue accesible; producción conserva su entrada pública.

**Comprobado:** 18 pruebas de investigación/presentación, 5 del mapa público,
15 de recursos públicos, 18 del coordinador, lint/build y auditoría estática de
seguridad. Backend aislado: **177 aprobadas, 6 omitidas de PostgreSQL**;
se conservan avisos de deprecación existentes. `git diff --check` aprobado.
La prueba Windows de cierre de procesos necesitó repetición fuera del sandbox;
pasó y se cerró el árbol propio del intento fallido. Ese intento no se cuenta
como aprobado. El cierre del coordinador también necesitó limpieza fuera del
sandbox: se cerró exclusivamente su API propia y se comprobaron libres 5173,
5174 y 8765 al terminar.

Chromium comprobó el inicio real con `npm.cmd run dev` desde `frontend`, los tres
modos, misma semana/radio, historial, métricas/particiones, MVP y dashboard.
En una pestaña separada con geometrías/IDs/scores enteramente ficticios se
verificaron signos, cero, faltantes, error parcial de API, reintentos, catálogo y
métricas ausentes, respuestas tardías de semanas/historial y selección por teclado.
Panel real y ficticio revisados a **1440/390 px**, sin desbordamiento horizontal
ni leyenda superpuesta; gráfico y tabla temporal permiten desplazamiento interno.
Capturas ficticias y recibo técnico ignorados en `frontend/.tmp/research-panel/`.
El preview de producción mantuvo dashboard/mapa público sin controles ni peticiones
A/B. No se guardaron respuestas o diferencias de los resultados reales.
El inventario protegido de 745 archivos mantuvo tamaños y fechas; los diez
recursos públicos conservaron sus hashes aprobados. La API aplicó sus controles
de integridad habituales durante las lecturas autorizadas.

**Límites:** no acredita lector de pantalla, móvil físico, epidemiología ni PostGIS
actual. Los recursos externos se bloquearon en el navegador de prueba; no se
verificó disponibilidad de fuentes remotas. No se inició Docker, no se accedió
a 5432, no se entrenó ni ejecutó inferencia o auditoría científica. No se
modificaron artefactos, cartografía ni recursos públicos. Se conserva el alcance
global de 15 completas, ocho parciales y tres bloqueadas.

El recorrido reproducible está en `frontend/scripts/research-panel.browser.mjs`:
con el coordinador activo y Puppeteer existente, ejecutar desde la raíz
`node frontend/scripts/research-panel.browser.mjs`; si no se resuelve el módulo,
indicar su ruta mediante `SIGARD_BROWSER_MODULE`. No instala dependencias,
usa puertos fijos locales y cierra su navegador/preview, sin detener el coordinador.

## Referencias y criterio

El plan cita `SIGARD_Requerimientos_LineaBase_v0.1.md` y
`Relevamiento_requerimientos_md.md`, pero ninguno está disponible en este
checkout. Se usan referencias verificables de [plan-proyecto.md](plan-proyecto.md),
[mvp-funcionalidades.md](mvp-funcionalidades.md),
[arquitectura](architecture.md), [consolidación](technical-consolidation.md),
`PRODUCT.md` y `moduloInformativo.md`. Los RF/RNF agrupados por el plan no
permiten reconstruir la definición individual de cada identificador: no se
inventa esa correspondencia. La matriz cubre los módulos documentados disponibles;
su cotejo literal con la línea base original queda pendiente de recuperar esos documentos.

**Completa:** recorrido implementado en el alcance de demostración y con evidencia.
**Parcial:** base implementada con aspectos concretos sin completar/verificar.
**Pendiente:** no se encontró implementación equivalente.
**Bloqueada:** requiere una decisión o respaldo externo antes de desarrollar/operar.
Una prueba con SQLite o una respuesta estática no acredita PostGIS en vivo.

**Evidencia nueva de etapa 17:** PostgreSQL 17.5/PostGIS 3.5.2 descartables en
5435; migraciones completas reversibles, cuentas con concurrencia real, reportes
y geometrías ficticias. 56 pruebas seleccionadas y nueve grupos de navegador
aprobados. Se corrigió únicamente el ID de duplicado vacío, normalizado a NULL
en el backend por su FK. [Procedimiento, resultados y límites](../backend/README.md#ensayo-postgresqlpostgis-descartable--etapa-17).
La integración de pruebas queda verificada; no equivale a operación persistente,
importación completa de cartografía oficial o despliegue. Se conservan las
categorías de la matriz: 15 completas, ocho parciales y tres bloqueadas.

Limpieza propia verificada, sin conexión a 5432. En la revisión posterior Docker
ya estaba apagado; no se pudo comprobar el estado individual de los dos
contenedores existentes. El usuario decidió mantenerlo apagado. No se afirma
restauración global ni queda autorización pendiente para iniciarlo.

El importador existente se verificó después con 263 polígonos totalmente
ficticios: validación, importación transaccional, rollback/idempotencia y consultas
en SQLite aislado. Su recorrido completo contra PostGIS real **sigue pendiente**.
Ver [procedimiento y límites](../backend/README.md#verificación-ficticia-del-importador-territorial--sin-docker).
Estas comprobaciones no cambian las categorías funcionales ni habilitan datos reales.

## Matriz de cumplimiento

### Mejoras completadas del recorrido ciudadano y administrativo

Se completaron tres brechas del recorrido existente, sin crear módulos ni cambiar
el alcance epidemiológico:

1. **Alta y recuperación:** texto validado después de normalizar espacios tanto
   en frontend como backend, punto dentro del área operativa existente, mapa que
   sigue el marcador y rechazo de respuestas tardías de ubicación. El envío bloquea
   ediciones simultáneas; un reintento idéntico conserva la clave de idempotencia,
   mientras un contenido modificado o un reporte nuevo obtiene otra. Los errores
   conservan el formulario y se limpian al corregirlo. No se guardan borradores
   personales en almacenamiento del navegador.
2. **Código y seguimiento:** copiar código con alternativa de selección manual,
   foco visible en confirmación y salto al campo de seguimiento. Cambiar código
   cancela la consulta anterior y retira el resultado viejo; la respuesta identifica
   su código y conserva la proyección pública sin texto, dirección ni coordenadas.
3. **Revisión y exportación:** carga, vacío, error con reintento y limpieza de
   filtros; búsqueda con breve espera para evitar solicitudes por cada tecla;
   selección de detalle más reciente y cancelación al salir. El guardado bloquea
   cambios simultáneos. CSV aplica los mismos filtros que la bandeja (todas las
   páginas), conserva auditoría y rechaza rangos de fechas invertidos.

Verificados **177 backend aprobadas/seis omitidas PostgreSQL**, cuatro pruebas
frontend focalizadas, 15 de seguridad de recursos y 18 del coordinador; lint y
build aprobados. Navegador: siete grupos sobre React/FastAPI/SQLite descartables,
sin errores JavaScript, con recuperación de respuesta perdida, 404/503, descarga
real del CSV filtrado, actualización y cierre de sesión. Capturas de formulario,
confirmación, seguimiento y bandeja revisadas a 1440/390 px, sin desbordamiento.
No hubo geolocalización personal ni consulta al geocodificador: la respuesta
tardía de ubicación es controlada y ficticia. No acredita lector de pantalla,
dispositivo físico ni accesibilidad integral.

Los intentos iniciales corrigieron el harness (preflight frente a GET y lectura
de los bytes del Blob descargado). El cierre de procesos de Windows falló en
sandbox y pasó fuera; sólo se cerraron árboles propios. Se conservan deprecaciones
de dependencias y un aviso Proactor de Windows durante cancelaciones del ensayo.
Los intentos fallidos no se cuentan como aprobados. Recibos/capturas ignorados
en `frontend/.tmp/citizen-flow/` y `.tmp/mvp-functional/`.

La API ciudadana/administrativa sigue siendo independiente de `npm.cmd --prefix
frontend run dev`; el harness sólo la conecta en su propio navegador y elimina
SQLite al terminar. No se publican fixtures ni se modifica la API A/B. Permanecen
**15 completas, ocho parciales y tres bloqueadas** en el alcance global: estas
mejoras cierran las interacciones académicas, no la operación persistente,
vigencia institucional, elegibilidad epidemiológica o integración del importador
con PostGIS. Docker sigue apagado y no se utilizó PostgreSQL 5432.

| Requerimiento / referencia | Funcionalidad | Estado | Evidencia de implementación | Prioridad | Acción necesaria |
| --- | --- | --- | --- | --- | --- |
| Plan §6, etapa 4 (RF-01–05 agrupados) | Ingesta, normalización, calendario y trazabilidad offline | Completa | `ml/src/sigard_ml/official/`, contratos en `docs/official-*.md`, pruebas de calendario/validador/preflight/preparación | Alta | Mantener permisos por uso; no ejecutar nuevas ingestas en esta etapa. |
| Plan §3 y etapa 8; contrato epidemiológico P1–P6 | Target territorial epidemiológico acreditado y uso operativo | Bloqueada | `ml/src/sigard_ml/official/epidemiological_preflight.py`, `official/preparation_pipeline.py`, `docs/epidemiological-labeling-and-coverage-contract.md` | Alta | Obtener decisiones y evidencias institucionales; no convertir el escenario A/B en evidencia validada. |
| Plan etapas 4 y 8; MVP §3 | Asignación sintética y cartografía de 263 radios | Completa | `ml/src/sigard_ml/simulation/allocation.py`, `frontend/public/data/territorial_context.geojson`, `experimental_spatial_history.geojson`, validación en `services/sigardData.js` | Alta | Conservar datos/semillas y rotulación sintética. |
| Plan etapa 8 (RF-06–08 agrupados); MVP §1 y §4 | Predicción temporal departamental y baseline | Completa | Pipelines offline de `ml/src/sigard_ml/evaluation/`, artefactos públicos aprobados, `pages/Validacion.jsx` | Alta | Mantener límites del holdout exploratorio; no reentrenar. |
| Consolidación §2–5; contrato experimental | Consulta retrospectiva A/B: modelo, semana, 263 radios y scores | Completa | `components/ExperimentalSpatial.jsx`, `services/experimentalContract.mjs`, `backend/app/experimental_results.py`, pruebas backend/cliente | Alta | Conservar acceso sólo local y resultados congelados. |
| Consolidación §3–5 | Comparación A/B, historial y seis métricas por partición | Completa | `components/ExperimentalAnalysis.jsx`, `services/experimentalAnalysis.mjs`, rutas `/comparison`, `/history`, `/evaluation`, pruebas específicas | Alta | Mantener etiquetas retrospectivas y ausencia explícita de resultados. |
| Plan etapa 2 | Persistencia geoespacial y publicación versionada | Parcial | Etapa 17: cuatro migraciones aplicadas/revertidas/reaplicadas en PostgreSQL/PostGIS real; punto generado, polígono ficticio, SRID, FK/índices/GiST y GeoJSON | Alta | Integración descartable verificada; falta importador completo con lote territorial y operación persistente. No se utilizó 5432. |
| Plan etapas 3 y 6; MVP datos consumidos | API pública de semanas, predicciones, capas y evaluación | Parcial | `public.py`, regresión `test_public_api.py`; etapa 17 comprueba rutas espaciales/GeoJSON en PostGIS con geometrías ficticias, también desde navegador | Alta | Conserva evidencia previa de 263 radios por HTTP/SQLite y fallback; falta importación completa de esos datos en PostGIS y lote operativo. |
| MVP §1–5; consolidación §3 | Ingreso anónimo y navegación pública | Completa | `App.jsx`, seis rutas existentes y navegación compartida | Alta | Mantener separación de prevención/administración y datos analíticos. |
| MVP §1 | Resumen de la semana, estimación agregada y procedencia | Reemplazada (27/11/2026) | La portada ciudadana (`pages/Dashboard.jsx`, `services/publicHome.mjs`) ya no muestra estimación departamental, ranking ni modelo; la simulación y el contexto siguen en `/mapa` | Alta | Ver «Portada pública ciudadana — 27/11/2026». |
| MVP §2; plan etapa 7 | Cambio temporal alineado entre predicción y simulación | Completa | Estado compartido en `App.jsx`, `TemporalControls`, `getExperimentalCollection`, `assertCompleteData` | Alta | Mantener validación exacta de corte e inicio/fin de semana. |
| MVP §3; plan etapa 7 | Mapa público de contexto y simulación con detalle agregado | Completa | `pages/Mapa.jsx`, `TerritorialMap`, `RadioDetails`, geometrías públicas aprobadas | Alta | Conservar 263 radios y leyendas sin umbrales sanitarios. |
| Plan etapa 7: teclado y alternativa textual; PRODUCT accesibilidad | Consultar cualquier radio público sin pulsar un polígono | Completa | `TerritorialMap` incorpora selector nativo, detalle vivo, enfoque y contorno; `security/public-map.test.mjs` y recorrido real de teclado/clic en Chromium | Alta | **Resuelta en etapa 13.** Conservar selección por código y leer siempre los valores de la capa/semana vigente. |
| MVP §3 y §5; plan §3 y etapa 7 | Leyendas y distinción observado/sintético/predicho | Completa | `LevelLegend`, `MethodNotice`, `RadioDetails`, `Mapa.jsx`, metadatos aprobados | Alta | No rotular percentiles o scores como riesgo epidemiológico validado. |
| MVP §4 | Validación temporal pública con métricas y tabla de seis semanas | Completa | `pages/Validacion.jsx`, `BacktestChart`, `model_evaluation.json` | Media | Conservar alcance departamental y limitaciones exploratorias. |
| MVP §5 | Metodología y advertencias | Completa | `pages/Metodologia.jsx`, avisos junto a mapas | Media | Mantener coherencia con contratos de cada circuito. |
| MVP §6; plan etapa 10 (RF-19–20 agrupados); módulo §4 | Prevención, síntomas, fuentes y teléfonos | Completa | `pages/Prevencion.jsx`, `PreventionGuide`, `SymptomsAlert`, `prevention_content.json`, `services/preventionData.js` | Alta | Mantener revisión editorial; no se incorpora ni modifica consejo médico aquí. |
| Módulo §5; MVP §6 | Directorio con búsqueda, filtros, mapa y listado de 24 CAPS/3 hospitales | Parcial | `HealthFacilitiesMap.jsx`, `health_facilities.geojson`; navegador: 27 marcadores, filtros 24 CAPS/3 hospitales y búsqueda vacía, con listado textual | Media | Funciona para demostración. Confirmar vigencia de 23 CAPS con organismo competente; no equivale a disponibilidad actual. |
| Módulo §6; MVP §6 | Alta anónima y ubicación manual/opcional con código | Parcial | Evidencia PostGIS histórica conservada; cierre actual con validación normalizada, ubicación coherente y reintento idempotente en React/API/SQLite ficticios | Alta | Interacciones académicas completas; falta operación persistente. Geocodificador externo/geolocalización personal no utilizados. |
| Módulo §6; MVP §6 | Seguimiento público sin texto ni ubicación | Parcial | Código copiable, salto con foco, consultas cancelables y resultados vinculados al código; 404 y privacidad verificados en navegador | Alta | Recorrido académico completo y evidencia PostGIS histórica; falta operación persistente. |
| Módulo §7; plan etapa 5 | Administración protegida de reportes, auditoría, exportación y retención | Parcial | Bandeja con carga/vacío/reintento, detalles sin carreras, guardado protegido y CSV filtrado/auditado; pruebas API/SQLite y navegador | Alta | Interacciones académicas completas; faltan operación autorizada y programación/supervisión de retención. Evidencia PostGIS anterior conservada. |
| Plan etapa 5: ciclo de cuentas | Alta, desactivación y restablecimiento/rotación autorizada de administradores | Completa | Etapa 17: migración 04 reversible en PostgreSQL; JWT/roles/revocación, navegador y dos conexiones concurrentes; espera real del advisory lock observada | Media | Alcance académico con persistencia verificado. Operación/despliegue y recuperación del operador siguen fuera del ensayo; no hay recuperación por correo. |
| Plan etapa 9 (RF-12–14, RN-06, CA-08 agrupados) | Alertas candidatas→aprobadas/rechazadas→publicadas | Bloqueada | Existe tabla histórica `alertas` en `backend/database/schema.sql`, sin máquina de estados, modelo ORM, router ni bandeja vigente; el plan exige reglas institucionales | Alta | Acordar condiciones, responsable y reglas de publicación antes de implementar; nunca generar alertas sanitarias con scores A/B. |
| Plan etapa 10: gestión editorial | Editar, auditar y publicar contenido sanitario | Bloqueada | Lectura estática implementada; no hay modelo/editor/API editorial; responsable requerido por el plan | Media | Definir responsable editorial y política borrador/publicación; reutilizar contenido actual cuando se autorice ese alcance. |
| Plan etapa 11; RNF y PRODUCT accesibilidad | Seguridad, responsive y accesibilidad integral | Parcial | Auditoría de 178 controles; Chromium Accessibility/CDP y contraste de muestras; teclado y viewports 1440/390; cinco defectos corregidos en etapa 15 | Alta | Falta lector de pantalla, dispositivo físico y auditoría completa; la muestra automatizada no acredita conformidad WCAG integral ni despliegue seguro. |
| Plan etapa 0 y etapa 11 | Entorno reproducible, Docker y despliegue separado | Parcial | Etapa 17 histórica; 18 pruebas del coordinador vigentes, launcher habitual A/B intacto y harness ciudadano SQLite independiente | Media | Pendientes despliegue y operación. Docker permanece apagado; estado individual de contenedores no comprobado, sin autorización pendiente para iniciarlo. |

## Selección de la única mejora de etapa 13

Se prioriza la consulta accesible del mapa público, respaldada expresamente por
el plan, etapa 7, y por `PRODUCT.md`. Antes de esta etapa el detalle agregado
dependía de un clic sobre un polígono. El selector completa el recorrido
mapa→radio→información utilizando la capa ya cargada, sin datos adicionales,
dependencias o endpoints. A/B ya resuelve esa selección y debe conservarla.

Alternativas: reportes tienen implementación sustancial y su comprobación real
depende de servicios detenidos; alertas y edición sanitaria necesitan definiciones
externas; el ciclo de cuentas tiene mayor alcance que este cierre puntual.

## Comportamiento implementado

`TerritorialMap`, dentro de `SigardComponents.jsx`, reutiliza `RadioDetails` y
la colección vigente. El selector nativo ordena los 263 códigos textuales,
conserva ceros iniciales y ofrece etiqueta, ayuda, foco visible y detalle con
`aria-live="polite"`. Tanto clic como teclado sincronizan código y detalle;
la selección enfoca el polígono y dibuja un contorno discontinuo sin depender
sólo del color. Cambiar semana/capa mantiene el código y consulta sus nuevas
propiedades: no conserva una copia de valores antiguos. Elegir la opción vacía
retira el detalle y contorno. La ausencia de capa mantiene el estado de error
existente; el estado de carga no muestra valores anteriores.

El selector sólo aparece en el mapa público completo. El mapa compacto del
resumen y los controles A/B conservan sus recorridos. No cambia ningún campo,
unidad, endpoint, dataset, modelo ni contrato epidemiológico. `App.css` adapta
el control a los estilos y cortes responsive existentes; `package.json` añade
únicamente `test:public-map`, sin dependencias.

## Validación y cierre de etapa 13 (histórico)

Resultado final: **443 pruebas aprobadas, 0 fallidas y 0 omitidas en las suites
seleccionadas**. No se ejecutó la suite global ni pruebas de entrenamiento.

| Selección ejecutada | Aprobadas |
| --- | ---: |
| `npm.cmd --prefix frontend run test:public-map` | 5 |
| `npm.cmd --prefix frontend run test:research` | 13 |
| `npm.cmd --prefix frontend run test:dev` | 18 |
| `npm.cmd --prefix frontend run test:security` | 15 |
| `.\backend\.venv\Scripts\python.exe -m pytest backend/tests -q` | 49 |
| ML: calendario, validador, preflight, preparación controlada y seguridad | 343 |

La selección ML corresponde a `test_official_calendar.py` (51),
`test_epidemiological_validator.py` (64), `test_epidemiological_preflight.py` (58),
`test_official_preparation_pipeline.py` (35) y `test_repository_security.py` (135).
Se ejecutó con `-B -q -p no:cacheprovider --basetemp=ml/.tmp/stage13-check`.
Usa fixtures ficticias; no entrena ni carga modelos reales.

Lint, build, `security:check` y `git diff --check`: aprobados. La auditoría
`tools/check_repository_security.py` aprobó **178 controles**, verificó diez
recursos públicos con hashes aprobados y no detectó candidatos sensibles
versionados; no envió contextos Docker ni cargó modelos. Estos controles no
se suman otra vez al total de pruebas. Backend conserva cinco advertencias
de deprecación de dependencias existentes.

El primer intento ML tuvo 34 errores de preparación por permisos del directorio
temporal de pytest; la prueba del árbol de procesos del coordinador también
falló dentro del sandbox. Las repeticiones con permisos adecuados y temporales
locales pasaron completas; no se modificó producto para sortear esos errores.

**Navegador:** inicio con `npm.cmd --prefix frontend run dev`; Chromium sin
interfaz visible mediante Puppeteer ya disponible, con autorización para abrir
el navegador fuera del sandbox. Se aprobaron 11 grupos de comprobaciones:
estado vacío y 263 radios; selección real por teclado y foco; clic sincronizado;
cambio de capa; cambio de semana y valores; responsive; limpieza de selección;
navegación por cinco secciones y acceso administrativo protegido; recorrido A/B
con modelos/semanas/comparación/20 semanas de historial/seis métricas por cada
partición; fallo A/B; fallo público sin API ni respaldo. Se revisaron capturas
de escritorio de 1440 px y viewport móvil de 390 px, incluidos mapa público,
selector/detalle, mapa A/B y error público. Cero excepciones JavaScript o
advertencias React; sin desbordamiento horizontal. Los rechazos de red de la
API pública ausente y los fallos inyectados son esperados, no errores JavaScript.
Las capturas, scripts y recibo de revisión quedan en `frontend/.tmp/stage13-*`,
excluidos de Git y Docker.

**Límites:** Docker detenido, sin iniciar servicios adicionales. No se verifican
PostGIS, migraciones/importación vivas ni alta→seguimiento→administración contra
base real; las pruebas backend usan SQLite y fixtures. El directorio sanitario
sí se cargó y se comprobó su estado sin resultados en navegador; no se verificaron
horarios actuales. No se hizo prueba con lector de pantalla ni móvil físico.

Resultado de la matriz al cierre de etapa 13: **14 completas, 8 parciales, 1 pendiente y 3 bloqueadas**
(26 filas; componentes de demostración, no certificación operativa). La revisión
partió de un árbol limpio y deja siete archivos versionables nuevos/modificados,
sin staging, commit, push ni cambios de rama. Los artefactos públicos y resultados
A/B mantienen sus verificaciones de integridad; no se reentrenó ni se incorporaron
archivos epidemiológicos.

## Etapa 14 — gestión de cuentas administrativas

El plan, etapa 5, y el pedido de esta etapa respaldan el alcance. Se conservaron
JWT, PBKDF2-SHA256, rol `admin`, tabla `usuarios` e interfaz `/admin/reportes`.
No se reconstruyeron los requerimientos originales ausentes.

Se implementaron listado paginado y estado, alta protegida sin duplicados,
desactivación y rotación/restablecimiento por un administrador autorizado. Las
mutaciones requieren su contraseña actual y confirmación visual. La última
cuenta activa está protegida bajo bloqueo transaccional, con revalidación del
actor después de la espera. `token_version` revoca tokens al desactivar o rotar,
y el rol se consulta en la base. Los cambios propios cierran la sesión. Auditoría
sin credenciales y errores que no reflejan payloads; limitador existente
reutilizado. Bootstrap sólo con tabla vacía. No hay registro público, recuperación
por correo, reactivación, cambio de roles ni integración externa.

La migración reversible `20261020_04_admin_accounts.py` está preparada y probada
en SQLite ficticio y SQL PostgreSQL offline, **sin aplicarla a bases persistentes**.
Los tokens antiguos sin versión requieren nuevo login. El contrato, campos,
bootstrap y procedimiento están en [backend/README.md](../backend/README.md#cuentas-administrativas-y-autenticación--etapa-14).

Validación final de etapa 14: **265 pruebas aprobadas, 0 fallidas, 0 omitidas**
en las suites seleccionadas: 79 backend (30 nuevas), 135 de seguridad del
repositorio, 13 cliente A/B, 5 mapa público, 15 recursos públicos y 18 coordinador.
Lint, build, `security:check` y auditoría de 178 controles aprobados. No se
ejecutaron entrenamientos ni suites ML que ajusten modelos.

**Extremo a extremo:** Chromium recorrió interfaz→HTTP→SQLite temporal con
usuarios ficticios: alta y rechazo por contraseña incorrecta, rotación ajena,
rotación propia con cierre de sesión, rechazo de credenciales anteriores,
desactivación propia y bloqueo de login, protección visual del último admin,
error/reintento y retorno a reportes. Ocho grupos de comprobaciones; mapa público
y A/B sin tokens, 263 radios, comparación, historial y métricas conservados.
Se revisaron capturas a 1440/390 px y el formulario móvil, sin excepciones
JavaScript ni advertencias React. Se corrigió el listado móvil para mostrar las
acciones sin desplazamiento horizontal. La primera inyección de error del
harness afectaba sólo uno de los efectos duplicados de React en desarrollo;
se ajustó el harness y la ejecución final pasó.

La prueba reproducible es `npm.cmd --prefix frontend run test:accounts:browser`,
con Vite activo y Puppeteer disponible (ruta opcional `SIGARD_BROWSER_MODULE`).
`backend/tests/browser_admin_fixture.py` crea y elimina su propia base y escucha
sólo en loopback; no usa `.env` ni cuentas reales. Capturas y recibo local en
`frontend/.tmp/stage14-*`, excluidos de Git y Docker.

**Pendiente de integración real:** Docker/PostGIS no se iniciaron. No se aplicaron
migraciones ni se verificó el bloqueo advisory entre workers PostgreSQL, ni se
operaron cuentas persistentes. La comprobación end-to-end fue completa en el
entorno descartable, no en una instalación operativa. Recuperación por correo
queda fuera del alcance solicitado. No se modificó la API experimental, modelos,
resultados ni datasets. Se conserva todo el trabajo sin commit de etapa 13.

Estado actual de la matriz: **15 completas, 8 parciales, 0 pendientes y 3 bloqueadas**.
La integración real sigue reflejada como parcial en persistencia/infraestructura.
La evidencia anterior corresponde al cierre de etapa 14; se amplía a continuación.

## Etapa 15 — pruebas integrales y estabilización

No se añadieron módulos ni dependencias. Se conservaron los cambios de etapas
13/14 y se extendieron sus pruebas y fixture existentes, sin archivos nuevos
versionables. La fixture integral copia sólo los artefactos públicos aprobados
a SQLite descartable, con geometrías como texto JSON: esto no valida PostGIS.

### Defectos comprobados y corregidos

1. **Leaflet al navegar durante un zoom:** el temporizador de transición intentaba
   acceder a `_leaflet_pos` después de desmontar el mapa. Se desactivó únicamente
   la animación CSS de zoom en `TerritorialMap`; se conservan zoom, selección,
   capas y los 263 radios. La navegación rápida dejó de generar la excepción.
2. **Sesión revocada en reportes:** detalle/guardado no cerraban la sesión local,
   y exportación no conservaba el status HTTP del error. Se unificó el tratamiento
   de 401/403 y se limpian listado, detalle y campos privados al salir. El servidor
   ya rechazaba esos accesos: no se modificó ni debilitó JWT/autorización.
3. **Ubicación manual sólo con ratón:** Enter no marcaba un punto en el mapa
   enfocado. Ahora el teclado selecciona su centro tras desplazarse con flechas,
   con nombre, instrucciones y foco visible. Se reutiliza el mismo estado de
   ubicación; geolocalización y consentimiento opcionales permanecen separados.
4. **Contraste insuficiente:** texto del distintivo territorial 4,01→5,60 y foco
   del selector 1,70→5,16. Se oscurecieron sólo texto/foco; no cambiaron colores de
   niveles, clasificación, scores ni datos.
5. **Marcador privado como botón sin nombre:** era un elemento sin acción. Se
   retiró su interacción/foco; la ubicación sigue disponible en el detalle
   textual privado. El marcador del formulario conserva un título accesible.

### Evidencia final y comparación

**1.042 pruebas aprobadas, 0 fallidas, 1 omitida (PostgreSQL real):** 79 backend,
912 procesamiento/ML y 51 frontend (5 mapa, 13 A/B, 15 recursos, 18 coordinador).
La selección ML reutilizó en memoria el harness seguro de revisión anterior:
ocho módulos excluidos y cuatro casos deseleccionados por entrenamiento/artefactos;
`BaseForest.fit` y `joblib.load` prohibidos por una fixture. No se suman dos veces
las pruebas de seguridad incluidas entre las 912. Lint, build, `security:check`
y 178 controles de seguridad aprobados; `git diff --check` correcto.

Las 79 pruebas backend y 51 frontend mantienen los resultados de etapa 14; las
912 ML coinciden con la selección segura histórica de etapa 11. Los defectos
detectados pertenecen a recorridos ampliados que esas verificaciones no cubrían.
Se conservan advertencias de deprecación de dependencias, sin cambiar versiones.

**Navegador:** 11 grupos integrales con API HTTP/SQLite temporal: mapa público
servido por API, navegación, radios por teclado, capas/semanas; prevención y
directorio; alta→seguimiento→revisión administrativa de un reporte ficticio;
exportación CSV sólo en memoria; filtros vacíos; rechazo anónimo y cierre ante
401/403 en detalle, guardado y exportación; gestión completa de cuentas con datos
ficticios. Se comprobaron errores/reintento y estados vacíos. La revisión A/B
adicional concilió 40 colecciones/10.520 filas, 36 métricas congeladas y 20 semanas
de historial, para las seis rutas, desde la API exclusivamente loopback.

Se revisaron capturas de escritorio 1440 px y viewport móvil 390 px, incluido
el foco del mapa ciudadano. Cero excepciones JavaScript o advertencias React al
cierre; sin desbordamientos horizontales de página en los recorridos revisados.
La herramienta disponible fue el árbol de accesibilidad de Chromium (CDP), con
comprobación de nombres de controles y contraste de muestras en nueve contextos.
No se encontró axe ya instalado y no se instalaron dependencias. No se realizaron
pruebas con lector de pantalla ni móvil físico, ni una auditoría WCAG completa.

El harness se ejecuta con `SIGARD_INTEGRAL_REVIEW=1`, `SIGARD_EXPECT_STABLE=1` y
el comando de navegador existente; ver `frontend/README.md`. Los recibos/capturas
están en `frontend/.tmp/stage15-*` y el JUnit ML en
`ml/.tmp/stage15-safe-tests.xml`, excluidos de Git/Docker. Los reintentos iniciales
del harness corrigieron limpieza de inputs y la inyección del error de exportación:
el rechazo debe afectar al GET, no al preflight CORS OPTIONS. No fueron cambios
de producto ni relajaciones de controles.

### PostgreSQL y condiciones externas

El servicio nativo PostgreSQL 18 está activo y `pg_isready` confirmó aceptación
en `127.0.0.1:5432`. No hay una conexión de pruebas identificada: no se autenticó,
consultó ni modificó ninguna de sus bases. El puerto Compose 5433 no respondió;
Docker permanece detenido. No se encontró PostGIS en la instalación nativa.

Se compiló la cadena Alembic completa a SQL PostgreSQL de subida y reversión
(30/24 sentencias). La migración administrativa se aplicó/revirtió/reaplicó en
SQLite ficticio, preservando usuarios y verificando unicidad normalizada/default.
**No se probó concurrencia real en PostgreSQL.** Se dejó preparada una prueba
opcional en `test_admin_accounts.py`, omitida sin `SIGARD_TEST_POSTGRES_URL`, que
exige host loopback, puerto distinto de 5432/5433, rol/base ficticios
`sigard_stage15_test` y base vacía. Comprueba migración, NOT NULL/FK/unicidad,
revocación y desactivaciones simultáneas propias/cruzadas con ambos actores
autenticados antes del bloqueo. Su preparación no es evidencia de ejecución.

Está pendiente autorización para iniciar un clúster nativo **separado y descartable**
en `backend/.tmp/`, puerto loopback libre, cuentas ficticias, y detenerlo al cerrar.
Eso permitiría comprobar la parte administrativa. La cadena completa, importador
y geometrías requieren además un entorno **PostGIS** descartable autorizado
(por ejemplo Docker, sin reutilizar el volumen persistente). No se ejecutó
ninguna de esas acciones ni una migración sobre datos persistentes. La reversión
está documentada en `backend/README.md`.

### Revisión de las ocho funcionalidades parciales

| Funcionalidad | Evidencia académica actual | Dependencia pendiente |
| --- | --- | --- |
| Persistencia geoespacial | SQL Alembic completo y pruebas administrativas SQLite reversibles | PostgreSQL/PostGIS real e importación geográfica |
| API pública | Navegador consume semanas, capas y evaluación desde HTTP/SQLite temporal; fallback también conservado | Lote y geometrías PostGIS operativos |
| Directorio sanitario | 27 marcadores, búsquedas, filtro de tipo y listado funcionan | Confirmación institucional de vigencia de 23 CAPS |
| Reporte anónimo | Alta HTTP ficticia con teclado/clic, código y privacidad | PostGIS persistente; geocodificador externo no consultado |
| Seguimiento | Código y cambio de estado visibles, sin ubicación/descripción pública | Integración persistente/PostGIS |
| Gestión de reportes | Filtros, revisión, CSV, cierre por revocación; auditoría/purga con fixtures | PostGIS, operador y programación/supervisión de retención |
| Seguridad/accesibilidad integral | Controles Git/Docker, CDP, contraste, teclado, responsive y regresión | Lector de pantalla, dispositivo físico, auditoría completa y despliegue |
| Infraestructura | Inicio automático local A/B real y pruebas del coordinador | Contenedores/PostGIS y despliegue separado verificados en vivo |

Se mantienen **15 completas, 8 parciales y 3 bloqueadas**. Ningún estado parcial
se convirtió en completo por una prueba SQLite. Las definiciones institucionales
de target acreditado, alertas y gestión editorial siguen bloqueadas.

Para una futura etapa 16: autorizar/resolver la prueba PostgreSQL/PostGIS aislada,
acordar el entorno y guion de demostración con datos ficticios, probar lector de
pantalla/dispositivo físico y conservar advertencias sintéticas/retrospectivas.
No se inició esa etapa ni se realizaron operaciones de Git de escritura.

## Etapa 16 — preparación académica

**Preparado para demostración académica experimental local**, con el alcance
condicionado del [guion de siete minutos y lista de preparación](SIGARD-resumen-desarrollo.md#8-guion-académico-de-siete-minutos).
No equivale a un sistema completo y validado para utilización epidemiológica real.
Se mantienen **15 completas, ocho parciales y tres bloqueadas**; no se promovieron
estados por documentación o pruebas SQLite.

Inicio nuevo comprobado mediante `npm.cmd --prefix frontend run dev`: Vite en
`127.0.0.1:5173` y API A/B en `127.0.0.1:8765`, sin base de datos. Un intento con
5173 ocupado se rechazó sin detener procesos ajenos; después se cerró el comando
propio de la etapa anterior y se inició de nuevo. La API habitual de reportes,
cuentas y publicación persistente **no forma parte de ese comando**. La navegación,
mapa público con respaldo estático, prevención y directorio funcionan localmente;
la API pública también se probó mediante HTTP/SQLite descartable con artefactos
aprobados. Reportes/seguimiento y administración se verificaron en el navegador
del harness, que redirige sólo sus propias solicitudes a una API temporal y limpia
SQLite al terminar. No habilita ese circuito en el navegador normal del expositor.

**Un defecto adicional demostrado y corregido:** Chromium tabulaba los 263 polígonos
por los listeners de foco de los tooltips antes de llegar al selector público.
`TerritorialMap` asigna `tabindex=-1` a esos paths al añadirlos, sólo en vistas con
selector textual (pública completa e investigación). El mapa compacto permanece
igual, y la selección por clic/hover se conserva. Se amplió el harness existente
para comprobar Tab desde el mapa hasta el selector en menos de 12 pasos, sin
detenerse en paths. La prueba adicional recorrió navegación, selector público,
selector A/B, historial y reintento de catálogo fallido con Tab/Enter a 1440/390 px.

**Cierre de pruebas:** 79 backend aprobadas/una omitida PostgreSQL; 912 ML seguras
aprobadas/cuatro deseleccionadas y ocho módulos excluidos; 51 frontend aprobadas.
Total **1.042 aprobadas, cero fallidas, una omitida**, sin contar repeticiones.
Lint/build/recursos públicos y 178 controles de seguridad aprobados. Se conservan
las advertencias de deprecación de etapa 15. Navegador: 11 grupos integrales,
sin excepciones JavaScript/advertencias React; A/B concilió nuevamente 40
colecciones, 10.520 filas, 36 métricas y 20 semanas con resultados congelados.
Capturas revisadas en escritorio y viewport móvil; sin desbordamientos de página.
CDP comprobó nombres accesibles y contraste de muestras en nueve contextos, con
foco visible. No hubo lector de pantalla ni dispositivo físico; no es una auditoría
WCAG completa. La herramienta visual integrada falló al inicializar; Chromium
existente se ejecutó fuera del sandbox para completar estas verificaciones.

Los primeros intentos del harness temporal corrigieron etiquetas de recibos y
la secuencia de apertura de un selector nativo; no se modificó el producto para
eludirlos. Los recibos/capturas nuevos están en `frontend/.tmp/stage16-*`, JUnit
en `ml/.tmp/stage16-safe-tests.xml`, excluidos de Git y recursos públicos.

**PostgreSQL/PostGIS sigue sin verificar en vivo.** No se conectó, consultó ni
modificó ninguna base de 5432, ni se inició clúster, contenedor o servicio.
La cadena Alembic volvió a compilar 30/24 sentencias PostgreSQL offline en ambos
sentidos; el ensayo administrativo SQLite reversible pasó. El
[procedimiento pendiente](../backend/README.md#ensayo-postgresqlpostgis-descartable--preparación-de-etapa-16)
define opción nativa 5434, PostGIS aislado 5435, bases de esquema y concurrencia
separadas, prueba del último administrador y limpieza. Requiere autorización
explícita; no se usará el volumen persistente de Compose. Sin ese ensayo, la
concurrencia PostgreSQL y las geometrías/importador permanecen pendientes.

Las ocho parciales mantienen las dependencias detalladas en etapa 15: PostGIS y
operación persistente; vigencia institucional del directorio; retención y operación;
accesibilidad integral y despliegue. Las tres bloqueadas conservan sus requisitos
externos, incluidos el target acreditado, alertas y gestión editorial. No se
obtuvieron fuentes adicionales ni se relajó el preflight. El inventario protegido
de 706 archivos conservó tamaños y fechas; los diez recursos públicos aprobaron
sus hashes y la consulta A/B coincidió con los resultados congelados. No se
entrenaron ni deserializaron modelos. Etapa posterior sin iniciar.
