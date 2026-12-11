# Funcionalidades del MVP de SIGARD

## Propósito

SIGARD es un MVP académico que permite consultar una estimación **temporal**
de casos de dengue para la semana siguiente en el Departamento Capital de La
Rioja y explorar información territorial asociada a sus radios censales.

El MVP valida la publicación y visualización de artefactos reproducibles. No
debe utilizarse para tomar decisiones sanitarias: la componente territorial
dinámica es una simulación experimental y no una predicción espacial validada.

## Qué puede hacer una persona usuaria

### 1. Consultar el resumen del período seleccionado

La pantalla **Resumen SIGARD** presenta, para cada corte de datos disponible:

- la semana epidemiológica objetivo;
- la cantidad esperada de casos en Capital para la semana siguiente;
- la cantidad de radios censales incluidos (263);
- la variante del modelo y la fecha de corte;
- una vista abreviada del componente territorial elegido.

La estimación de casos corresponde a un modelo temporal Random Forest. Es una
predicción agregada para Capital, no un conteo estimado por radio censal.

### 2. Cambiar el corte temporal

El selector temporal permite elegir uno de los cortes publicados. Al cambiarlo,
el sistema actualiza en conjunto:

- el rango de la semana objetivo;
- la predicción temporal departamental;
- la simulación espacial experimental de esa misma semana, cuando está activa.

El contrato del frontend exige que estos elementos estén alineados por fecha de
corte y por inicio y fin de semana objetivo.

### 3. Explorar el mapa público por barrio

La página **Mapa público** (`/mapa`) abre directo en «Casos de dengue por barrio». Muestra los
límites aproximados de los 296 barrios del Departamento Capital, con buscador, tarjeta del barrio,
ranking y notas «Sobre estos datos». Los casos aparecen sólo cuando el administrador publica un
bloque de 4 semanas (ver §7). Sin publicaciones, o sin API, se ven los límites y el mensaje
«Todavía no hay datos publicados».

Las cantidades se muestran desde el umbral (5 por defecto); debajo aparece «Menos de N», sin cifra.
El total de la ciudad no se publica.

El 11/12/2026 se retiró la pantalla «Mapa territorial» de `/mapa`: sus dos vistas por radio
(«Contexto territorial relativo» y «Simulación espacial experimental») y la semana de corte ya no
están en la interfaz. Los archivos por radio se conservan para las pantallas que los usan (ver la
lista de artefactos más abajo).

### 4. Consultar la validación temporal

La pantalla **Validación** muestra una evaluación exploratoria con seis semanas
de holdout temporal. Incluye:

- error absoluto medio (MAE) del Random Forest;
- MAE de un baseline de persistencia;
- reducción de MAE respecto del baseline;
- exactitud al anticipar la dirección del cambio;
- gráfico y tabla de backtest, con los casos oficiales, ambas estimaciones y
  sus errores para cada corte.

La comparación emplea cortes temporales, por lo que simula el uso futuro de un
modelo. Sus métricas evalúan sólo la predicción agregada departamental y no
validan el componente espacial.

### 5. Consultar la metodología y las advertencias

La pantalla **Metodología** se retiró: `/metodologia` redirige a `/`. Desde el 11/12/2026, `/mapa`
no muestra resultados sintéticos por radio. Sus notas «Sobre estos datos» explican el origen de los
casos por barrio (el barrio asignado a cada caso, según el equipo de salud) y los límites aproximados
de los barrios. La línea de presentación de la página dice que no se muestran domicilios ni datos de
personas.

### 6. Prevenir, buscar atención y reportar un problema

La ruta pública **Prevención y ayuda** funciona de manera independiente de los
artefactos experimentales. Permite:

- consultar recomendaciones y signos de alarma con fuentes oficiales;
- explorar 24 CAPS públicos y 3 hospitales mediante mapa, búsqueda, filtros y
  listado textual;
- llamar a contactos oficiales publicados, sin afirmar que exista un celular
  municipal vigente dedicado exclusivamente a fumigación;
- registrar un problema de forma anónima con ubicación manual o geolocalización
  opcional;
- guardar un código no predecible y consultar un estado que nunca revela
  descripción ni coordenadas.

La ruta administrativa `/admin/reportes` permite al personal autorizado filtrar,
revisar, actualizar, auditar y exportar los registros. Hasta confirmar un
organismo receptor, el backend bloquea el estado `derivado`.

El inventario incluye 24 CAPS y 3 hospitales. En la revisión vigente, 23 CAPS
están marcados `vigencia_por_confirmar`; la interfaz no los presenta como
abiertos en tiempo real.

### 7. Ver la situación actual (sólo administración)

La ruta administrativa `/admin/situacion` muestra los casos confirmados que siguen en su
ventana de transmisión, sobre el mapa y con la delimitación aproximada de barrios. Permite
filtrar por semana, fechas, ventana (8 a 12 días) y barrio; cargar el clima de cada semana y
quitar un caso del mapa sin borrarlo. La ubicación exacta es sólo para uso interno y no
forma parte del mapa público. Los datos de prueba son ficticios.
Desde la Iteración B también se carga un caso a mano (ubicación por mapa, enlace o coordenadas, barrio sugerido y
semana calculada) y se editan su dirección, barrio o fechas; la ubicación no se edita. Los enlaces cortos de mapas
no se admiten: se pega la URL completa o las coordenadas.
Desde la Iteración C también se importan casos desde un Excel SISA (`.xlsx`, hasta 10 MB): se elige la hoja, se revisa el mapeo y cada fila con su motivo, se descarga un reporte de errores y reimportar el mismo archivo no duplica casos. La ventana y la SE de los casos importados se cuentan desde el inicio de síntomas. Los datos identificatorios del archivo no se leen.

Desde la Iteración D, la pantalla «Así lo verá el público» (`/admin/situacion/publico`) muestra la vista previa del mapa público por barrio con los casos cargados. Desde el 11/12/2026 también publica, actualiza y despublica bloques de 4 semanas en ese mapa, con cantidades desde el umbral y «Menos de N» por debajo. La autorización del Ministerio no está acreditada (ver `docs/tecnica/limitaciones.md`, ítem 27).

## Datos que consume el frontend

El MVP carga artefactos estáticos versionados desde `frontend/public/data/`:

- `available_weeks.json`: semanas y cortes disponibles; es la fuente única del
  selector temporal.
- `temporal_predictions.json`: una predicción temporal agregada por corte.
- `territorial_context.geojson`: contexto territorial real y estable.
- `experimental_spatial_history.geojson`: capa territorial sintética y
  dinámica por semana.
- `model_evaluation.json`: métricas y backtest temporal.
- `mvp_metadata.json`: identidad del MVP y advertencias que debe mostrar la
  interfaz.

Desde el 11/12/2026, `/mapa` no carga `territorial_context.geojson`, `experimental_spatial_history.geojson`
ni `GET /api/v1/public/weeks`. Esos archivos y rutas se conservan porque los usan la pantalla de
reportes de Administración (`AdminReports.jsx`), la página `/actividad` (`Actividad.jsx`) y el backend
para los resultados experimentales (`app/experimental_results.py`) y el importador territorial
(`app/publication_import.py`, que los lee como documentos de la publicación). El frontend de este
repositorio ya no llama a `GET /api/v1/public/weeks`.

Hasta el 11/12/2026, antes de mostrar la aplicación, el frontend validaba que hubiera 263 radios y que
la predicción temporal y la capa experimental correspondieran exactamente a la misma semana objetivo.
Esa carga se retiró el 11/12/2026 junto con las vistas por radio.

## Límites del MVP

1. Los casos oficiales disponibles están agregados para Capital; no incluyen
   ubicaciones individuales ni observaciones por radio censal.
2. La distribución por radio y cualquier punto de visualización son sintéticos.
3. La predicción temporal agregada y la simulación espacial son componentes
   independientes: no se deben sumar ni presentar como una predicción por
   radio.
4. La evaluación actual es exploratoria y se apoya en un holdout temporal
   limitado.
5. El frontend puede desplegarse de forma independiente; el entrenamiento se
   ejecuta fuera del backend y la API sólo debe servir resultados ya generados.
6. La situación actual es de uso interno en Administración. Los
   casos confirmados se cargan a mano desde la pantalla o por API, y el Excel SISA llega con la
   Iteración C. La ventana de 8 a 12 días no está validada y el clima por
   semana no tiene fuente oficial. El mapa público por barrio se publica bloque por bloque desde
   la pantalla admin. En un servidor, apagado por defecto: sin `SIGARD_PUBLIC_NEIGHBORHOOD_COUNTS=on`, la ciudadanía ve sólo la
   delimitación de barrios.

## Próximo paso para evolucionar el producto

Para incorporar una predicción territorial real se necesitarían casos
epidemiológicos con referencia territorial apta para entrenamiento y validación.
Eso permitiría reemplazar la simulación espacial por un modelo evaluado contra
observaciones reales, conservando la predicción temporal departamental como un
componente complementario.
