# Arquitectura de SIGARD

Estado de la rama `entrenamiento-ML` · `v1.0.0` (noviembre de 2026). Este documento
reemplaza como referencia vigente a `docs/architecture.md`, que describe la versión `v0.1` y se
conserva como registro histórico.

## 1. Principios

1. **Separación estricta** entre preparación/ML offline (`ml/`), persistencia y API
   (`backend/`), visualización (`frontend/`) y contratos (`docs/`).
2. **Nada se entrena ni se infiere al navegar.** Los modelos se ajustaron en campañas offline
   prerregistradas. La aplicación sólo lee **paquetes congelados** y verificados por SHA-256.
3. **Privacidad por diseño.** No hay casos individuales en ninguna vista. Los valores menores a
   5 se protegen siempre, los reportes ciudadanos son anónimos y la ubicación exacta sólo se ve
   en el panel autenticado.
4. **Falla cerrada.** Un archivo alterado, una autorización ausente o una entrada desactualizada
   bloquean la respuesta (404/503). Nunca se sirve un valor sin verificar.
5. **Dos bases independientes.** La API pública y la base de investigación no comparten tablas
   ni credenciales (ver [modelo de datos](modelo-datos.md)).

## 2. Diagrama de contexto

```mermaid
flowchart LR
    ciudadania([Ciudadanía])
    admin([Administrador/a<br/>rol admin])
    investigacion([Equipo de investigación<br/>operador local])
    ministerio[[Ministerio de Salud de La Rioja<br/>entregas SISA · autorización de publicación]]
    osm[[OpenStreetMap<br/>teselas de calles, opcionales]]

    subgraph SIGARD
        web[Sitio web React/Vite<br/>Leaflet]
        api[API pública FastAPI<br/>:8000]
        dbpub[(PostgreSQL/PostGIS<br/>API pública)]
        local[Servicios locales de investigación<br/>API administrativa :8767<br/>alertas · visor predictivo con sesión]
        offline[Preparación y ML offline<br/>paquetes verificados por hash]
        dbinv[(PostgreSQL/PostGIS<br/>investigación :55439)]
    end

    ciudadania -- prevención, reportes anónimos,<br/>actividad registrada --> web
    admin -- reportes, cuentas, contenido,<br/>visor y alertas internas --> web
    web --> api --> dbpub
    web -. sólo en el equipo local .-> local
    local --> offline
    investigacion -- importa entregas, genera paquetes --> offline
    offline --> dbinv
    ministerio -- entregas de datos agregados --> investigacion
    ministerio -. autorización formal .-> api
    web -. teselas .-> osm
```

| Elemento | Despliegue previsto | Estado en el prototipo |
|---|---|---|
| Sitio web | Vercel (sólo el frontend estático) | Local con Vite (`npm run dev` unificado en `:5173` + `:8767`; `dev:demo` conservado como legado sin borrar y `dev:alerts` como alias de `dev`) y build de producción probado con `vite preview` |
| API pública | Servidor institucional con PostgreSQL/PostGIS | Probada en SQLite y con la cadena de migraciones en PostGIS real (11/11) hasta `20261114_06`; `20261201_01` (barrios), `20261201_02` (casos y clima) y `20261211_01` (publicación del mapa por barrio) pendientes en PostGIS |
| API predictiva de investigación | **Sólo loopback local**, dentro de la API administrativa local (127.0.0.1:8767, sesión de administrador; F2) | No se despliega: `app.main` no contiene sus rutas. El bundle público no la contiene |
| API de alertas internas | Local (127.0.0.1:8767) con SQLite privado | Prototipo. En un despliegue sería parte de la API administrativa |
| Consulta de la auditoría (F6.6) | **Sólo la API administrativa local** (127.0.0.1:8767) | En un despliegue la auditoría **se registra** (tablas de `app.main`) pero **no tiene pantalla**: `app.main` y la demo no exponen `GET /api/v1/admin/audit` |
| Base de investigación | Clúster propio en WSL, puerto 55439 | Encendida sólo para importar o generar paquetes |

## 3. Diagrama lógico (flujo de datos)

```mermaid
flowchart TB
    subgraph Entrada
        sisa["Libros SISA<br/>datos oficiales — inmutables"]
        censo["Radios censales 2022 · Censo · clima"]
    end
    subgraph "Preparación offline (ml/)"
        imp[Importador por hash<br/>db_import]
        cons[Consolidación etapa 1<br/>radio × semana]
        camp[Campañas ML prerregistradas<br/>walk-forward con purga · congeladas]
        bt[Paquete de backtest<br/>referencia estadística]
        ml2[Bundle ML v2<br/>top-10 y conteos]
        hist[Historia anual precalculada]
        act[Paquete «Actividad registrada»<br/>supresión + informe de riesgo]
    end
    subgraph "Investigación local (backend/app)"
        rapi[Visor predictivo en :8767<br/>JWT admin · verifica hashes · modo protegido]
        aapi[API de alertas :8767<br/>reglas · candidatas · auditoría]
    end
    subgraph "API pública (backend/app)"
        pact["/api/v1/public/activity<br/>404 sin autorización"]
        prev["/api/v1/public/prevention"]
        rep["/api/v1/citizen-reports"]
        adm["/api/v1/admin/*<br/>JWT + rol admin"]
    end
    subgraph "Frontend (frontend/src)"
        visor["Visor predictivo /admin/predictivo"]
        alertas[Alertas internas]
        actividad["Actividad registrada /actividad"]
        prevencion["Prevención y reporte /prevencion"]
        panel[Panel administrativo]
    end

    sisa --> imp --> dbinv[(Base de investigación)]
    censo --> imp
    dbinv --> cons --> camp
    cons --> bt
    camp --> ml2
    bt --> hist
    ml2 --> hist
    cons --> act
    bt --> rapi
    ml2 --> rapi
    hist --> rapi
    rapi --> visor
    rapi -- modo privado, sólo en memoria --> aapi --> alertas
    act -- autorización ligada al SHA del manifiesto --> pact --> actividad
    prev --> prevencion
    rep --> prevencion
    adm --> panel
    adm --> alertas
```

## 4. Componentes

### 4.1 Frontend (`frontend/`)

- SPA React 19 + Vite 8 + Leaflet. Rutas públicas: `/`, `/mapa`, `/actividad` y `/prevencion`;
  las retiradas `/validacion` y `/metodologia` redirigen a `/`. Rutas administrativas: `/admin/reportes` y, desde la Iteración A, `/admin/situacion`
  (mapa de situación actual: casos, barrios, clima por SE) y, desde la Iteración B, `/admin/situacion/cargar` (carga manual) y `/admin/situacion/casos/:id/editar` (edición); desde la Iteración C, `/admin/situacion/excel` (importación de Excel SISA); desde la Iteración D, `/admin/situacion/publico` (publicar, actualizar y despublicar el mapa público por barrio, con vista previa). `/mapa` muestra el mapa por barrio con los bloques publicados. Sin API o sin publicaciones muestra sólo la delimitación, el buscador y «Todavía no hay datos publicados», con enlace a `/prevencion`.
- El **visor predictivo** existe sólo con `import.meta.env.DEV` y origen `127.0.0.1:5173`. El
  bundle público no lo incluye: `/mapa` muestra sólo el mapa por barrio (desde el 11/12/2026 ya no tiene las vistas por radio).
- Las lecturas iniciales se reintentan **una vez** ante falla de red o 5xx
  (`services/readRetry.mjs`). Las escrituras nunca se reintentan.
- `frontend/public` sólo contiene recursos públicos aprobados por hash
  (`security/public-assets.json`). Incluye la capa estática `data/barrios_la_rioja_2025.geojson`
  (delimitación aproximada de barrios, Situación actual, Iteración 0).
- Archivos por radio, conservados desde el 11/12/2026: `frontend/public/data/territorial_context.geojson` y
  `experimental_spatial_history.geojson`. `/mapa` ya no los descarga. Los usan `AdminReports.jsx` (reportes de
  Administración) y `Actividad.jsx` (`/actividad`); el backend los usa para los resultados experimentales
  (`app/experimental_results.py`) y el visor predictivo.

### 4.2 API pública (`backend/app/main.py`)

- FastAPI + SQLAlchemy + Alembic. Prefijo `/api/v1`.
- Público: reportes anónimos y su estado, geocodificación, prevención publicada, actividad
  registrada (404 salvo autorización) y delimitación de barrios (`/api/v1/public/neighborhoods`, 404 si no hay carga). Se conserva la ruta por radio
  `GET /api/v1/public/weeks`; el frontend de este repositorio ya no la llama.
- Administrativo: 49 rutas protegidas además del login (`POST /api/v1/admin/session`, 50 rutas bajo `/api/v1/admin` en total): las 27 de los módulos de reportes, cuentas, prevención y alertas, y 22 de situación actual (barrios `GET /situation/neighborhoods` y `GET /situation/neighborhoods/locate`; casos `GET` y `POST /situation/cases`, `GET` y `PATCH /situation/cases/{id}`; `GET /situation/summary`; semanas y años `GET /situation/weeks` y `GET /situation/years/{epi_year}/cases`; clima `GET /situation/weather/{epi_year}/{epi_week}` y `POST /situation/weather`; `GET /situation/public-preview`; publicación del mapa por barrio `GET` y `POST /situation/publications`, y `DELETE /situation/publications/{epi_year}/{block}`; y siete de importación, `/situation/imports/*`). Todas con `get_current_admin` (JWT HS256 con `token_version`).
- Auditoría transaccional de reportes, cuentas, contenido y alertas. Retención de reportes
  fuera del proceso web (`app/retention.py`).
- Situación actual (Iteración 0): tabla `neighborhoods` (migración `20261201_01`), importador
  `app/neighborhood_import.py` y punto-en-polígono en `app/geo_utils.py` (`ST_Contains` en
  PostgreSQL/PostGIS; Python puro en SQLite). PostGIS todavía no verificado.
- Situación actual (Iteración A): tablas `confirmed_cases`, `confirmed_case_audit` y `weekly_weather`
  (migración `20261201_02`, nuevo head), rutas `/api/v1/admin/situation/*` en `app/situation.py` y
  calendario epidemiológico portado a `app/epi_calendar.py`. La auditoría de casos y clima se une a
  la consulta de `app.admin_audit` (categoría «casos»). La ubicación exacta de los casos es sólo para
  administración: ninguna ruta pública la expone. PostGIS todavía no verificado.
- Situación actual (Iteración C): sin tablas nuevas en el frontend. La importación usa la FIS como fecha de referencia (contrato del backend), elige la hoja por `sheet` y muestra las columnas no usadas por separado de la identidad. `services/citizenReports.js` suma `apiUpload` (multipart) y `apiDownload` (Blob con autenticación) junto a `apiRequest`, que no cambia.
- Situación actual (Iteración B): sin migración. `POST /api/v1/admin/situation/cases` da de alta un caso con origen `manual` y
  auditoría `create`; `GET /api/v1/admin/situation/neighborhoods/locate` sugiere el barrio por punto-en-polígono, sin red externa.
  Frontend: `pages/AdminSituacionCargar.jsx` (alta y edición, en `/admin/situacion/cargar` y `/admin/situacion/casos/:id/editar`),
  `services/coordinates.mjs` (parser de enlaces y coordenadas; no resuelve enlaces cortos) y `components/SituationLocationMap.jsx`.
  PostGIS todavía no verificado.
- Situación actual (Iteración D, sin migración): `app/neighborhood_counts.py` (períodos de bloques de 4 SE, clases según
  el umbral, ranking y agregación; sin HTTP salvo la dependencia de período), `app/public_neighborhood_counts.py`
  (`GET /api/v1/public/neighborhood-counts`, 404 con el flag en `off`, que es el valor por defecto) y
  `GET /api/v1/admin/situation/public-preview` en `app/situation.py` (vista previa del admin: `total_cases`,
  `unassigned_cases`, `internal_counts` y `fictitious`). Configuración: `SIGARD_PUBLIC_NEIGHBORHOOD_COUNTS` y
  `SIGARD_PUBLIC_MIN_COUNT` (`config.py`). Las respuestas públicas no traen conteos menores al umbral ni coordenadas.
  Publicación (SPEC `docs/specs/publicacion-mapa-barrios.md`, migración `20261211_01`): tablas
  `neighborhood_publications` y `neighborhood_publication_audit`; `GET` y `POST /api/v1/admin/situation/publications`, y
  `DELETE /api/v1/admin/situation/publications/{epi_year}/{block}`, en `app/situation.py` y `app/neighborhood_counts.py`.
  `items_json` guarda sólo lo público: nunca una cantidad entre 1 y el umbral menos 1. La auditoría de la publicación la lee
  `app/admin_audit.py` (categoría «publicacion», sólo año y bloque).
  Frontend: `services/publicNeighborhoods.mjs` (funciones puras y lectura pública con `readRetry`),
  `components/NeighborhoodMap.jsx` (delimitación, calor por clase con puntos para «Menos de N», leyenda, tarjeta, buscador, ranking, tabla y aviso),
  `components/PublicNeighborhoods.jsx` (capa «Barrios» en `/mapa`, que sin API muestra sólo la delimitación),
  `pages/AdminSituacionPublico.jsx` (`/admin/situacion/publico`, «Así lo verá el público»). `services/situation.mjs`
  suma `neighborhoodPreview`. La delimitación se lee del recurso estático, no de la API.
- Situación actual (semanas históricas, SPEC `docs/specs/situacion-semanas-historicas.md`, sin migración): `GET /api/v1/admin/situation/weeks`
  (semanas con casos activos y su cantidad) y `GET /api/v1/admin/situation/years/{epi_year}/cases` (casos activos del año, sin dirección
  ni campos de ventana), en `app/situation.py`. La confirmación de un lote de importación suma `latest_epi_year` (el año epidemiológico
  más reciente de sus casos activos, o `null`): «Ver en el mapa» lo usa para abrir `/admin/situacion?anio=AAAA`. Frontend: el año completo
  dibuja sus puntos en canvas (`components/SituationMap.jsx`), para soportar miles de casos; `services/situation.mjs` suma `importMapPath(epiYear)`
  y retira `reviewEpiKey`.

### 4.3 Servicios locales de investigación

- `app.predictive_admin`, montado sólo por `app.alerts_local` (127.0.0.1:8767; desde F2 reemplaza
  a `app.research_local`, 8765, que no tenía autenticación): `/api/v1/research/predictive/*` detrás
  del guard local (loopback, Host, Origin, sólo GET, sin cabeceras de proxy) y de un JWT de
  administrador; las consultas en modo privado quedan en `predictive_view_audit`.
  - Lee el paquete de backtest, los candidatos ML v1/v2 y la historia anual precalculada.
  - Verifica cada archivo con SHA-256 y una caché por proceso.
  - Aplica la protección de celdas menores a 5.
- `app.admin_audit`, montado sólo por `app.alerts_local` (F6.6): `GET /api/v1/admin/audit`, de sólo
  lectura.
  - **Protección:** pasa el mismo control local que el visor y después el JWT de administrador.
  - **Contenido:** une los eventos de cuentas, reportes, contenido, alertas, consultas privadas del
    visor y las propias consultas, del más reciente al más antiguo.
  - **Resúmenes:** se arman con listas cerradas de campos permitidos.
  - **Registro de la consulta:** cada consulta queda en `admin_audit_view` (actor, fecha y filtros;
    nunca resultados) y falla cerrada si no se puede registrar.
  - **Fechas:** en hora de Argentina, con un desfase fijo UTC−3.
- `app.alerts_local` (127.0.0.1:8767, iniciada por `npm run dev`): API administrativa completa
  (login, reportes, contenido, cuentas, alertas, auditoría y visor predictivo) con SQLite privado. Las
  alertas leen el servicio predictivo en el mismo proceso (modo privado, sólo en memoria) y
  guardan únicamente valores ya protegidos.

### 4.4 Preparación y ML (`ml/src/sigard_ml/`)

- `ingestion/`: importación por hash, territorio, clima y analítica.
- `forecasting/`: consolidación, protocolos y campañas (v1, v2), bundles (backtest, ML v1/v2).
- `publication/activity_package.py`: paquete público con supresión primaria y complementaria.
- Todo escribe en carpetas nuevas de `data/interim/official` o `data/processed/official`
  (ignoradas por Git), sin sobrescribir.

## 5. Seguridad y privacidad (resumen)

| Medida | Dónde |
|---|---|
| Mínimo 5 en toda salida derivada de datos epidemiológicos | `predictive_service.protect_week`, `alert_rules`, `activity_package` |
| Supresión complementaria (atacante del peor caso) | `activity_package.disclosure` |
| Publicación real sólo con autorización ligada al SHA del manifiesto | `public_activity.load_authorized_package` |
| Paquetes verificados por SHA-256 en cada lectura | `experimental_results.local_bytes` |
| Historia precalculada ligada a sus entradas y al código | `predictive_history.bindings` |
| RBAC y revocación de sesiones | `security.py` (`get_current_admin`), `admin_accounts.py` |
| Publicación ciudadana de alertas imposible | Ruta 409 auditada + `CHECK` de estado |
| Auditoría estática del repositorio | `tools/check_repository_security.py` |
| Consulta de la auditoría administrativa sin texto libre ni secretos, sólo local | `admin_audit.py` (listas cerradas, `admin_audit_view`) |
| Situación actual: casos sin columnas de identidad; ubicación exacta sólo para administración | `situation_schemas.py` (`extra="forbid"`), `situation.py` (`get_current_admin`) |

Las decisiones de diseño están justificadas en el [registro de decisiones](decisiones.md).

## 6. Limitaciones conocidas de la auditoría administrativa (F6.6)

- **Sin pantalla en un despliegue.**
  - La consulta (`GET /api/v1/admin/audit`) existe sólo en la API administrativa local (8767).
  - En un despliegue de `app.main` las acciones se siguen registrando en sus tablas, pero no hay
    pantalla para consultarlas.
  - La pantalla `/admin/auditoria` muestra entonces «La auditoría se consulta en el entorno local de
    administración (npm run dev).»
- **Sesiones no auditadas.**
  - No se registran los inicios de sesión, los intentos fallidos (que sólo cuentan, en memoria, para
    el límite de intentos) ni los cierres de sesión.
  - La revocación de sesiones sí queda registrada, porque ocurre al rotar la contraseña o desactivar
    la cuenta.
  - Es trabajo futuro: requiere una tabla y un cambio de escritura en el ingreso.
- **El historial de un reporte se borra con él.**
  - `citizen_report_audit` se borra en cascada con su reporte: cuando la retención elimina un
    reporte, desaparece su historial de auditoría.
  - El dilema: conservarlo retendría, más allá del plazo de retención, el texto libre de las notas
    internas y los mensajes públicos que guardan los cambios.
  - No se cambia en esta fase. Una alternativa futura sería conservar sólo metadatos (acción, actor,
    fecha y nombres de campos) y borrar los valores al vencer el plazo.
- **Desfase fijo UTC−3.**
  - Los filtros de fecha usan ese desfase fijo: Argentina no tiene horario de verano desde 2009, y en
    Windows la biblioteca estándar no trae base de zonas horarias (no se agregó `tzdata`).
  - Si volviera el horario de verano habría que revisarlo.
