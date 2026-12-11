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

### 3. Explorar el mapa territorial

La pantalla **Mapa territorial** ofrece dos vistas alternativas para los 263
radios censales del Departamento Capital:

| Vista | Contenido | Uso correcto |
| --- | --- | --- |
| Contexto territorial relativo | Indicador estable derivado de población, hogares, viviendas y densidad. | Describir características relativas del territorio; no es riesgo epidemiológico. |
| Simulación espacial experimental | Índice relativo y dinámico basado en una distribución sintética de los totales semanales observados. | Demostrar el comportamiento visual y técnico del MVP; no localizar casos reales ni afirmar predicción espacial validada. |

El mapa y los listados destacados clasifican radios en niveles relativos
(`muy bajo`, `bajo`, `medio`, `alto`). Estos niveles son de visualización y no
representan umbrales sanitarios oficiales.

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

La pantalla **Metodología** explica las fuentes, el flujo de predicción
temporal, el contexto censal y la razón de usar simulación espacial. Las
advertencias metodológicas también se muestran junto a las vistas territoriales
para que los resultados sintéticos no se interpreten como evidencia
epidemiológica observada.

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

Antes de mostrar la aplicación, el frontend valida que haya 263 radios y que
la predicción temporal y la capa experimental correspondan exactamente a la
misma semana objetivo.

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
