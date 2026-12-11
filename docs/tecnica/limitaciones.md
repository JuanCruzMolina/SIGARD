# Limitaciones conocidas y trabajo futuro (v1.0.0)

Documento único que consolida las limitaciones registradas durante la integración F0–F7
(noviembre de 2026). Cada una indica **qué pasa**, su **impacto** y una **posible solución**. El
detalle y la evidencia de cada fase están en `docs/diseno/admin-v2/inventario.md`,
`docs/tecnica/arquitectura.md` §6, `docs/predictive-module-final.md` y
`docs/verificacion-final.md`.

Ninguna de estas limitaciones expone datos personales ni valores protegidos. SIGARD sigue siendo
un **prototipo académico**: no es un sistema operativo de vigilancia.

## Resumen

| # | Limitación | Área | Impacto | Esfuerzo estimado de la solución |
|---|---|---|---|---|
| 1 | La auditoría no registra ingresos, intentos fallidos ni cierres de sesión | Auditoría | Medio | Medio |
| 2 | Las cuentas desactivadas no se pueden reactivar | Cuentas | Bajo | Bajo |
| 3 | El historial de un reporte se borra con el reporte al vencer la retención | Auditoría / reportes | Medio | Medio (requiere decisión) |
| 4 | Las fechas de la auditoría y de la situación actual usan un desfase fijo UTC−3 | Auditoría / situación actual | Bajo | Bajo |
| 5 | Alertas: sin conteo histórico en «Reglas activas» ni «próxima semana pendiente» | Alertas internas | Bajo | Bajo–medio |
| 6 | La auditoría no tiene pantalla en un despliegue | Auditoría | Medio | Medio |
| 7 | 6 pruebas PostGIS no se ejecutaron | Pruebas | Medio | Bajo (requiere autorización) |
| 8 | Aviso de seguridad de zod 3 por Puppeteer | Dependencias de desarrollo | Bajo | Bajo |
| 9 | Aviso de Vite: bloque principal > 500 kB | Rendimiento | Bajo | Medio |
| 10 | Carrera de Chromium con la interceptación en 12 suites de navegador | Pruebas | Bajo | Medio |
| 11 | Variabilidad de las mediciones de rendimiento | Rendimiento | Medio | Bajo |
| 12 | Clima de un único punto para toda la ciudad | Modelo / datos | Medio | Alto |
| 13 | Limitaciones conocidas del modelo predictivo | Modelo | Alto | Alto |
| 14 | Barrios digitalizados: límites aproximados, 49 nombres dudosos y PostGIS sin verificar | Modelo / datos | Medio | Medio |
| 15 | Situación actual: ventana de transmisión de 8–12 días (por defecto 10) sin validación epidemiológica | Situación actual | Medio | Medio (requiere decisión) |
| 16 | Situación actual: clima por SE sin fuente oficial definida | Situación actual / datos | Medio | Medio |
| 17 | Situación actual: PostGIS sin verificar (incluidas la migración de lotes de Excel SISA y las tablas de publicación del mapa por barrio) | Situación actual | Medio | Medio |
| 18 | Situación actual: calendario epidemiológico validado hasta el 02/01/2027 | Situación actual / datos | Medio | Medio |
| 19 | Carga manual: enlaces cortos de mapas sin resolver y coordenadas sólo por texto | Situación actual | Bajo | Bajo |
| 20 | Carga manual sin fecha de síntomas ni de notificación | Situación actual | Medio | Medio |
| 21 | Fecha de referencia FIS en importaciones: la ventana y la SE de los casos importados se cuentan desde el inicio de síntomas; los manuales, desde la confirmación | Situación actual | Medio | Medio |
| 22 | Excel SISA: importación síncrona (progreso indeterminado); duplicadas sólo por punto a 5 decimales y misma fecha de FIS | Situación actual | Bajo | Bajo |
| 23 | Excel SISA: la revisión muestra las primeras 200 filas; el resultado no informa barrios ni semanas cubiertas | Situación actual | Bajo | Bajo |
| 24 | Excel SISA: hoja elegida por coordenadas y columna combinada «lat, lng» (coma o punto y coma); sin columna de barrio; hasta 10 MB y 20.000 filas de datos | Situación actual | Bajo | Bajo |
| 25 | Excel SISA: tras importar, el staging de error y duplicadas de cada lote se conserva para el reporte; los lotes sin importar se purgan a los 7 días | Situación actual | Bajo | Bajo |
| 26 | Excel SISA: en PostgreSQL, dos lotes distintos confirmados a la vez pueden importar el mismo punto y la misma FIS | Situación actual / datos | Medio | Medio |
| 27 | Mapa público por barrio: publicado sin el paso de autorización del Ministerio (decisión del responsable del 11/12/2026); un servidor desplegado necesita `SIGARD_PUBLIC_NEIGHBORHOOD_COUNTS=on` | Mapa público por barrio | Alto | Alto (requiere autorización) |
| 28 | Mapa público por barrio: desde el umbral se publica la cantidad exacta y debajo «Menos de N»; el umbral (5 por defecto) y la población mínima por barrio siguen provisorios | Mapa público por barrio | Alto | Medio (requiere decisión) |
| 29 | Mapa público por barrio: las clases no están normalizadas por población; sin denominador ni tasa | Mapa público por barrio / datos | Medio | Medio |
| 30 | Mapa público por barrio: se puede publicar un bloque cerrado o el que está en curso («Datos parciales hasta…»); la foto no se actualiza sola | Mapa público por barrio | Bajo | Bajo |
| 31 | Mapa público por barrio: el ranking se puede publicar u ocultar por bloque; su redacción aún no fue revisada por el área de comunicación | Mapa público por barrio | Alto | Bajo (revisión con comunicación) |

## Administración y auditoría

### 1. Sesiones no auditadas
- **Qué pasa:** no se registran los inicios de sesión, los intentos fallidos ni los cierres de
  sesión. Los intentos fallidos sólo se cuentan en memoria para el límite de 5 cada 15 minutos.
  Sí queda registrada la revocación de sesiones al rotar una contraseña o desactivar una cuenta.
- **Impacto:** ante un acceso indebido no se puede reconstruir quién ingresó y cuándo; la
  auditoría sólo muestra lo que se hizo después de ingresar.
- **Posible solución:** una tabla de eventos de sesión (ingreso, fallo, cierre, vencimiento) con
  la misma política de la auditoría actual: sin contraseñas ni datos libres, con listas cerradas,
  y una categoría «Sesiones» en la pantalla de Auditoría. Requiere un cambio de escritura en el
  ingreso y su prueba.

### 2. Sin reactivación de cuentas
- **Qué pasa:** la API no tiene un endpoint para reactivar una cuenta. En **Cuentas** una cuenta
  inactiva muestra «Sin acciones».
- **Impacto:** si se desactiva una cuenta por error, hay que crear otra con otro correo (el correo
  ya existe); el historial de la persona queda repartido en dos cuentas.
- **Posible solución:** un endpoint de reactivación con la misma protección que la desactivación
  (contraseña de quien autoriza, confirmación explícita, auditoría) que obligue a fijar una
  contraseña nueva al reactivar.

### 3. El historial de un reporte se borra con el reporte (dilema de la retención)
- **Qué pasa:** `citizen_report_audit` se borra en cascada con su reporte. Cuando la retención
  (180 días por defecto) elimina un reporte, desaparece su historial de auditoría.
- **El dilema:** conservar el historial completo retendría, más allá del plazo de retención, el
  texto libre de notas internas y mensajes públicos que guardan los cambios. Borrarlo pierde la
  trazabilidad de quién atendió el reporte.
- **Impacto:** después del vencimiento no se puede saber quién cambió el estado de un reporte ni
  cuándo.
- **Posible solución:** al vencer el plazo, conservar sólo metadatos (acción, actor, fecha y
  nombres de campos) y borrar los valores. Exige una decisión del responsable institucional sobre
  el plazo y el contenido que se conserva.

### 4. Desfase fijo UTC−3
- **Qué pasa:** los filtros de fecha de la auditoría y las fechas de referencia de la situación actual
  usan un desfase fijo UTC−3. Argentina no
  tiene horario de verano desde 2009 y en Windows la biblioteca estándar de Python no trae base de
  zonas horarias (no se agregó `tzdata`).
- **Impacto:** ninguno hoy. Si volviera el horario de verano, los eventos cerca de la medianoche
  quedarían en el día equivocado durante ese período.
- **Posible solución:** agregar `tzdata` y usar `America/Argentina/Buenos_Aires` con `zoneinfo`.

### 5. Alertas: sin conteo histórico guardado ni «próxima semana pendiente»
- **Qué pasa:**
  - «Reglas activas» no muestra «Se habría activado N veces»: ese dato sólo existe al calcular la
    vista previa de una regla y no se guarda.
  - No hay botón «Evaluar la próxima semana pendiente»: la API no informa cuál es; se elige la
    semana con un selector.
- **Impacto:** quien revisa una regla tiene que volver a calcular su frecuencia para recordarla, y
  quien evalúa tiene que saber qué semana falta.
- **Posible solución:** guardar la frecuencia calculada con cada versión de la regla (con la
  versión de datos usada) y agregar a la API un campo con la última semana evaluada por regla.

### 6. La auditoría no tiene pantalla en un despliegue
- **Qué pasa:** la consulta (`GET /api/v1/admin/audit`) existe sólo en la API administrativa local
  (8767). En un despliegue de `app.main` las acciones se registran igual, pero `/admin/auditoria`
  muestra «La auditoría se consulta en el entorno local de administración (npm run dev).»
- **Impacto:** en un despliegue institucional sólo se puede revisar la auditoría con acceso directo
  a la base de datos.
- **Posible solución:** montar el mismo router de sólo lectura en `app.main`, con sus mismas listas
  cerradas y la consulta auditada, después de revisar CORS y el control de acceso del despliegue.

## Pruebas y dependencias

### 7. Pruebas PostGIS no ejecutadas
- **Qué pasa:** 6 pruebas se omiten en cada regresión del backend: 5 de
  `test_postgis_integration.py` (sin `SIGARD_POSTGIS_URL`) y 1 de `test_admin_accounts.py` (sin
  `SIGARD_TEST_POSTGRES_URL`). Usan un contenedor Docker descartable propio (PostGIS 17-3.5 en
  127.0.0.1:5435), y `AGENTS.md` prohíbe iniciar Docker.
- **Impacto:** la cadena de migraciones, el SRID, los índices, el bloqueo consultivo y la
  persistencia tras reinicio sólo están probados con SQLite y con evidencia histórica de PostGIS,
  no en la versión actual. El importador territorial tampoco recorrió PostGIS real.
- **Posible solución:** que el responsable autorice Docker para ese contenedor descartable, o
  adaptar las pruebas a la base de prueba del clúster WSL (`sigard_epi_test_v1`, puerto 55439).
  También pueden correr en un CI con servicio PostGIS.

### 8. zod 3 por Puppeteer
- **Qué pasa:** `npm audit` informa 4 avisos altos encadenados de zod 3.25.76, que llega por
  chromium-bidi → puppeteer-core → puppeteer 25.9.0. La corrección exige Puppeteer 25.18.1, y
  F7a fijó 25.9.0 exacto.
- **Impacto:** no alcanzable en la práctica: es una dependencia de desarrollo, no llega al sitio, y
  con Chrome Puppeteer usa CDP (no WebDriver BiDi) con mensajes del Chromium local.
- **Posible solución:** subir Puppeteer a ≥ 25.18.1 (con su Chrome), correr todas las suites de
  navegador y actualizar el manual de instalación.

### 9. Aviso de bundle > 500 kB
- **Qué pasa:** `vite build` avisa que el bloque principal supera 500 kB (unos 642 kB, 194 kB
  comprimido). No rompe el build.
- **Impacto:** la primera carga en conexiones lentas tarda más de lo necesario, porque baja el
  código de Administración y del visor aunque se visite sólo el sitio público.
- **Posible solución:** dividir por rutas con `React.lazy` (Administración y visor). Exige cambiar
  el contrato de `security/local-entry.test.mjs`, que renderiza `App` en forma síncrona, y Leaflet
  seguiría en el bloque principal porque lo usan el mapa público y Prevención.

### 10. Carrera de la interceptación en 12 suites de navegador
- **Qué pasa:** con la interceptación de peticiones de DevTools activa, Chromium a veces cancela
  un `POST` con preflight CORS justo cuando termina el preflight (medido: 3–6 ingresos fallidos de
  cada ~75–100; 0 de 60 sin interceptación). `test:predictive:browser --real` y
  `test:demo:browser` ya no interceptan. Otras 12 suites siguen interceptando porque inyectan
  errores o sirven fixtures.
- **Impacto:** no afecta a usuarios reales. Esas suites pueden fallar de forma intermitente; pasaron
  en todas las regresiones, pero un fallo aislado obliga a repetirlas.
- **Posible solución:** activar la interceptación sólo durante el estado que la necesita (como ya
  hacen las suites de contenido y cuentas), o servir las fixtures desde una API descartable en vez
  de interceptar.

### 11. Variabilidad de las mediciones de rendimiento
- **Qué pasa:** `performance.browser.mjs` mide en el mismo equipo de desarrollo. En el cierre de F6,
  de 3 corridas seguidas, la primera dio p95 7.601 ms en la carga del visor con 5 usuarios; las
  otras dos, 4.242 y 4.333 ms. Durante la corrida 2 había otra aplicación pesada abierta y el
  sistema llegó a memoria crítica. Las medianas de todas las operaciones quedaron bajo 5 s.
- **Impacto:** una sola corrida puede dar un resultado que no representa el sistema; el criterio
  (c) se apoya en medianas de varias corridas y en el entorno de producción.
- **Posible solución:** medir en una máquina dedicada o en un runner limpio, con varias corridas
  y su dispersión publicada, y repetir la medición antes de una aceptación formal.

Además, la prueba `test_local_launcher_process_serves_the_viewer_behind_login` de la regresión
backend se omite (sin fallar) si 8767 está ocupado; la regresión del backend debe correr con los
puertos libres, no en paralelo con las suites de navegador.

## Modelo y datos

### 12. Clima de un único punto
- **Qué pasa:** el clima es un export diario de Open-Meteo para un solo punto de la ciudad
  (2015–2024, sin faltantes), sin variación espacial y con procedencia no acreditada
  institucionalmente. El visor lo muestra como contexto de la semana previa.
- **Impacto:** las variables climáticas sólo explican variaciones en el tiempo, no diferencias entre
  radios; no se pueden atribuir diferencias territoriales al clima.
- **Posible solución:** estaciones meteorológicas institucionales o una grilla con varios puntos
  dentro de la ciudad, con su procedencia documentada, en un experimento nuevo y prerregistrado.

### 13. Limitaciones conocidas del modelo predictivo
- **Resultados:** ningún candidato ML está promovido.
  - ¿Cuántos?: *Corrección de la semana anterior v2* redujo el error medio (MAE) un 13,6 % frente
    a la persistencia en desarrollo 2021–2023, pero no cumplió todos los criterios prefijados
    (sesgo y error en semanas de mucha actividad).
  - ¿Dónde?: *Bosque aleatorio v2* empató con la persistencia (recall@10 0,160 contra 0,156, con un
    intervalo que incluye el cero).
  - El visor usa como referencia métodos estadísticos simples (persistencia, estacionalidad).
- **Datos:** registros no son episodios ni casos confirmados; la asignación a radio es mayormente
  aproximada (geocodificación); los ceros significan «semana cubierta sin registros», no ausencia
  de casos; 2022 incluye sospechosos, probables y descartados como positivos experimentales; el
  Censo 2022 aplicado a 2020–2021 es retrospectivo.
- **Evaluación:** 2021–2023 se usaron mucho en desarrollo y 2024 ya fue observado: no queda un
  tramo futuro intacto. Desbalance extremo (muy pocas radio-semanas con registros), una sola
  semilla y bootstrap descriptivo. Es una **reconstrucción retrospectiva**, no un pronóstico.
- **Impacto:** los resultados no sirven para decisiones sanitarias ni para alertas públicas; las
  alertas internas exigen aprobación humana y la publicación ciudadana está bloqueada.
- **Posible solución:** una evaluación prospectiva con entregas semanales nuevas (2025 en adelante)
  y un protocolo prerregistrado; resolver los criterios epidemiológicos pendientes (episodios,
  cobertura, llegada de los datos) con el Ministerio; mejorar la representación de las
  transiciones de cero a positivo y la señal espacial, sin búsqueda masiva de hiperparámetros.

### 14. Barrios digitalizados: límites aproximados
- **Qué pasa:** la capa de barrios (`frontend/public/data/barrios_la_rioja_2025.geojson`) se digitalizó
  del plano DGEyC 2025 con un método semiautomático. Sus 296 polígonos son aproximados y no oficiales:
  la segmentación por color puede fusionar barrios vecinos o partir uno cruzado por una avenida, y
  la división entre barrios fusionados es Voronoi entre rótulos, no la frontera real. Los 49 polígonos
  `dudoso` no tienen revisión fina. Dos nombres de la leyenda (JULIO CESAR CORZO y LA QUEBRADA) no se
  hallaron en el mapa. La precisión se informa con un RMSE de 18,99 m, medido sobre los mismos 8 puntos del ajuste (sin puntos independientes).
- **Impacto:** un caso cerca del borde de dos barrios puede asignarse al equivocado, y un barrio
  `dudoso` puede ser una división aproximada o un fragmento asignado. La tabla `neighborhoods` y la
  búsqueda por punto (`ST_Contains`) no se verificaron en PostGIS.
- **Posible solución:** revisar a mano los `dudoso` contra el plano y la cartografía vigente, resolver
  los dos nombres faltantes y ejecutar la migración `20261201_01` y la búsqueda por punto en PostGIS
  real. Detalle en [barrios DGEyC 2025](../barrios-dgeyc-2025.md).

## Situación actual (administración)

### 15. Ventana de transmisión sin validar
- **Qué pasa:** la ventana de 8 a 12 días (por defecto 10) que decide qué casos cuentan como activos
  es un supuesto técnico. La pantalla lo marca «A validar» y el README del backend lo indica igual.
- **Impacto:** los indicadores «casos activos en ventana» y el mapa dependen de ese valor; con otra
  ventana cambian los conteos, aunque los casos no cambien.
- **Posible solución:** validar la duración con el área epidemiológica competente antes de usar los
  indicadores para algo más que el estudio retrospectivo; fijar el valor definitivo en la API y en
  el SPEC.

### 16. Clima por semana sin fuente oficial
- **Qué pasa:** el clima se carga a mano por semana epidemiológica para toda la ciudad. La fuente por
  defecto es «Pendiente de definir» y no hay integración con un servicio meteorológico.
- **Impacto:** el dato es de contexto, no un valor verificado; una carga errónea no tiene validación
  contra fuente alguna. El clima no se asocia a casos ni a barrios.
- **Posible solución:** definir la fuente oficial (servicio meteorológico o institucional), registrarla
  en el campo `source` y, si corresponde, importar el dato de forma automática y auditada.

### 17. PostGIS sin verificar (Situación actual)
- **Qué pasa:** la carga manual (Iteración B) y la importación de Excel SISA (Iteración C) están en la pantalla. La migración
  `20261201_02` y la de lotes `20261201_03`, el punto-en-polígono (`ST_Contains`) y la consulta de lotes no se verificaron en PostGIS.
  Tampoco se probaron en PostGIS la migración `20261211_01` y las tablas de publicación del mapa por barrio.
- **Impacto:** las pruebas de las Iteraciones A, B y C corren sobre SQLite; la verificación en PostgreSQL/PostGIS está pendiente.
  Resultados en el informe de verificación.

### 18. Calendario epidemiológico validado hasta el 02/01/2027
- **Qué pasa:** el calendario `ar-snvs-2020-2026-v1` llega hasta el sábado 02/01/2027. Desde el 03/01/2027 no
  se pueden guardar ni editar casos con fecha posterior a ese límite, porque la SE no se puede derivar, y el
  resumen sin filtros responde `current_epi_week: null`.
- **Impacto:** la pantalla avisa del límite, deshabilita el selector de SE y muestra los casos por fecha
  («Confirmados entre»). La consulta por fecha sigue funcionando. La carga manual (B) y el Excel SISA (C) ya
  aplican la misma regla. No se extrapola el calendario.
- **Posible solución:** incorporar el calendario oficial 2027 como una nueva versión de `epi_calendar.py`, con
  su prueba de límites, y actualizar `calendar_rules.py` del ML en el mismo cambio.

### 19. Carga manual: enlaces cortos y coordenadas sin resolver
- **Qué pasa:** los enlaces cortos de Google Maps (`maps.app.goo.gl`, `goo.gl/maps`) no traen coordenadas y no se
  resuelven: la pantalla pide la URL completa o «Compartir › Copiar coordenadas». No hay geocodificación externa; el
  barrio se sugiere sólo por punto-en-polígono sobre la capa DGEyC aproximada.
- **Impacto:** cargar desde un enlace corto obliga a un paso manual. Un punto mal copiado puede caer en otro barrio;
  el admin lo ve en el mapa y en el campo antes de guardar.
- **Posible solución:** decidir si se admite resolver enlaces cortos con un servicio aprobado y con consentimiento
  registrado. Mientras tanto, se mantiene el rechazo sin red.

### 20. Carga manual sin fecha de síntomas ni de notificación
- **Qué pasa:** el formulario de la Iteración B no pide la fecha de síntomas ni la de notificación, porque el diseño
  no las muestra. La API las acepta y la edición no las cambia; un caso cargado a mano queda sin esas fechas.
- **Impacto:** los análisis que usen inicio de síntomas o notificación sólo tendrán datos de la carga por lote (Excel
  SISA, Iteración C).
- **Posible solución:** sumar los campos al formulario si el diseño lo incorpora, o tomarlos del Excel SISA.

### 21. Fecha de referencia FIS en importaciones
- **Qué pasa:** por decisión del responsable (01/12/2026), los casos importados desde el Excel SISA toman como fecha de
  referencia la FIS (inicio de síntomas): `confirmed_on = symptoms_on = FIS`. Los casos cargados a mano usan la fecha de
  confirmación.
- **Impacto:** la ventana de transmisión de los casos importados se cuenta desde el inicio de síntomas y la de los manuales,
  desde la confirmación. Las dos fuentes no son directamente comparables en un mismo análisis.
- **Posible solución:** si el análisis necesita una sola referencia, separar la fuente en las consultas
  (`origin`/`batch_id`, `reference_date_source` del lote) o recalcular con un criterio común, con nueva decisión.

### 22. Importación síncrona y duplicadas por punto
- **Qué pasa:** la importación es una sola petición: el progreso es indeterminado hasta la respuesta. Una fila es duplicada
  si el punto (redondeado a 5 decimales) y la fecha de inicio de síntomas coinciden, dentro del archivo o contra la base,
  también contra casos retirados. La revalidación al confirmar se hace dentro de la transacción del reclamo del lote; el
  caso de dos lotes en paralelo sobre PostgreSQL es el ítem 26.
- **Impacto:** un archivo grande puede tardar sin avance visible. Dos casos distintos en el mismo punto y el mismo día se
  marcan como duplicados y no se importan.
- **Posible solución:** progreso real por lotes y un criterio de duplicado que use el identificador del evento, con
  decisión del responsable.

### 23. Revisión limitada y resultado sin barrios ni semanas
- **Qué pasa:** la API devuelve las primeras 200 filas del lote; las pestañas filtran sólo esas. El resultado no muestra
  barrios ni semanas cubiertas porque la respuesta de confirmación no los trae.
- **Impacto:** en lotes de más de 200 filas, la revisión en pantalla no cubre todas; el resto se ve en el reporte de errores
  y en el mapa.
- **Posible solución:** paginar las filas en la API y agregar a la respuesta de confirmación el resumen por barrio y SE.

### 24. Hoja y formato de la importación
- **Qué pasa:** se usa la primera hoja con coordenadas con valor, o la que se elige en «Hoja». La coordenada combinada
  «lat, lng» acepta coma o punto y coma como separador. No se usa una columna de barrio del archivo: el barrio se calcula con
  la ubicación. Las columnas sin alias conocido no se leen. El archivo tiene como máximo 10 MB y 20.000 filas de datos en la
  hoja elegida; por encima, responde 422 y no crea lote. El número de domicilio admite hasta 10 caracteres alfanuméricos
  («123», «123 B», «S/N»).
- **Impacto:** un libro con otro formato (por ejemplo, sin encabezado SISA) se rechaza con mensaje; la pantalla no adapta
  columnas por su cuenta.
- **Posible solución:** ampliar los alias o ofrecer un mapeo manual de columnas no reconocidas, con decisión de alcance.

### 25. Staging de Excel SISA tras la importación
- **Qué pasa:** al confirmar, las filas válidas salen de `case_import_rows` porque ya son casos. Las de error y duplicadas
  se conservan, con sólo celdas ya validadas y sin columnas de identidad, para que `errors.csv` siga disponible después de
  importar. Quedan mientras exista el lote importado: no tienen purga propia. Los lotes validado o fallido, sin importar, se
  purgan con su staging al crear un lote nuevo si tienen más de 7 días; hasta entonces conservan su staging.
- **Impacto:** un lote importado con muchos errores deja filas de staging sin valores de identidad. El tamaño es el de
  su archivo, como mucho 20.000 filas.
- **Posible solución:** generar el reporte al confirmar y guardarlo en el lote, o purgar las filas de un lote importado a
  los N días; con decisión del responsable sobre la retención.

### 26. Duplicados entre lotes confirmados a la vez en PostgreSQL
- **Qué pasa:** el reclamo del lote (`validado` → `importando`) y la revalidación de duplicadas van en una sola transacción.
  En SQLite el bloqueo de escritura serializa las confirmaciones, así que dos lotes no se pisan. En PostgreSQL, dos lotes
  distintos confirmados en paralelo leen la base antes de que el otro confirme y pueden importar el mismo punto con la misma
  FIS. El mismo lote sí se protege: el reclamo lo bloquea.
- **Impacto:** no se da con el uso previsto (un archivo a la vez por admin). Un doble envío de dos archivos simultáneos
  puede duplicar casos. La verificación en PostgreSQL sigue pendiente (ítem 17).
- **Posible solución:** serializar las importaciones con un bloqueo de aplicación (bloqueo consultivo de PostgreSQL) o una
  restricción única sobre el punto redondeado y la fecha. Esta última necesita migración y tratar los casos existentes.

## Mapa público por barrio (Situación actual, publicación desde 11/12/2026)

### 27. Publicación sin autorización del Ministerio
- **Qué pasa:** el responsable decidió el 11/12/2026 publicar el mapa por barrio sin el paso de autorización del Ministerio de
  Salud de La Rioja, para poder probar el sistema. Un servidor desplegado necesita `SIGARD_PUBLIC_NEIGHBORHOOD_COUNTS=on`; con
  `off`, que es el valor por defecto fuera de `npm run dev`, `/api/v1/public/neighborhood-counts` responde 404 y la ciudadanía
  sólo ve la delimitación.
- **Impacto:** no hay una autorización institucional acreditada para los datos que se publican. La decisión es del responsable
  del proyecto, no de la institución.
- **Posible solución:** obtener la autorización formal del Ministerio antes de usar el mapa con datos reales fuera de la
  prueba, y registrarla en este documento y en el SPEC. Requiere decisión institucional, no técnica.

### 28. Umbral provisorio y población mínima sin definir
- **Qué pasa:** desde el umbral se publica la cantidad exacta y, debajo, «Menos de N». El total de la ciudad no se publica, porque
  permitiría deducir por resta un barrio con menos de N casos. El umbral (`SIGARD_PUBLIC_MIN_COUNT`, 5 por defecto, entre 3 y 50) es
  configurable y no tiene valor final. Con
  U=2 «Menos de 2» equivale a exactamente 1 caso, por eso el mínimo es 3. Las bandas se ajustan al umbral: con U=5 son 5–10,
  11–20 y 21+; con U=10, 10–20 y 21+ (la banda de un solo valor se fusiona con la siguiente, sin publicar un conteo exacto);
  con U=20, sólo 20+. Tampoco hay población mínima por barrio: un barrio con pocos
  habitantes podría quedar protegido o no según el criterio que se adopte.
- **Impacto:** los cortes visibles pueden cambiar cuando se fije el valor definitivo. «Actividad registrada» usa su propio
  mínimo de 5 y su supresión complementaria; los dos valores no se relacionan.
- **Posible solución:** fijar U y la población mínima con el responsable y el área de epidemiología, y revisar la supresión
  complementaria antes de publicar.

### 29. Clases sin población
- **Qué pasa:** las clases cuentan casos, no tasas. Un barrio grande y uno pequeño con el mismo número de casos quedan en la
  misma clase. No hay población de referencia por barrio en la capa.
- **Impacto:** el mapa puede sugerir más riesgo en barrios muy poblados, o menos en los pequeños, aunque el número de casos sea
  igual. Por eso el aviso dice «casos registrados», no incidencia.
- **Posible solución:** denominador censal por barrio (requiere el censo a esa escala) y, sólo después, tasas con su
  incertidumbre. Sin eso, no se debe presentar como incidencia.

### 30. Bloques de 4 SE: cerrados y en curso
- **Qué pasa:** se puede publicar cualquier bloque con casos y también el que está en curso. En ese caso el público ve «Datos
  parciales hasta DD/MM/AAAA», y la foto no se actualiza sola: hay que actualizarla desde el admin. Un bloque que todavía no
  empezó responde 422. No hay selector de semana ni de «últimas 4 semanas».
- **Impacto:** lo que ve el público puede estar atrasado respecto de los casos cargados hasta que alguien actualiza la
  publicación.
- **Posible solución:** decisión de producto sobre actualizar los bloques en curso automáticamente o sobre un período móvil; con
  él se necesitaría su propio criterio de supresión.

### 31. Ranking y lecturas estigmatizantes
- **Qué pasa:** el ranking «Barrios con más casos registrados» ordena por cantidad de casos y nombra barrios. Puede leerse como una lista de
  barrios «peligrosos». El texto de la interfaz habla de casos registrados y aclara que un número alto indica dónde reforzar la
  prevención, no la responsabilidad de los vecinos. Esa redacción aún no fue revisada con el área de comunicación.
  El admin publica u oculta el ranking por bloque, con el interruptor «Mostrar ranking de barrios».
- **Impacto:** si se publica el ranking sin esa revisión, puede estigmatizar barrios.
- **Posible solución:** revisión de la redacción con comunicación antes de publicar el ranking; mientras tanto, dejar el
  interruptor apagado en los bloques publicados.

## Pendientes institucionales relacionados

- Sesiones de aceptación con dos referentes del Ministerio (kit en `docs/aceptacion/`).
- Autorización institucional para publicar «Actividad registrada» con datos reales.
- Autorización del Ministerio para el mapa público por barrio: no acreditada (ver el ítem 27).
- Tarea programada de retención en un despliegue institucional.
- Licencia y condiciones de uso del plano DGEyC 2025, a confirmar con la DGEyC.
