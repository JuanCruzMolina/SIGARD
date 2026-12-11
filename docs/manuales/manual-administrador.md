# Manual del administrador

SIGARD · Vigilancia territorial del dengue · La Rioja Capital
Versión del prototipo: `v1.0.0` (noviembre de 2026)

> Todas las imágenes se tomaron con **datos ficticios** (cuentas `@example.test`, radios y
> reportes de prueba) y, en el visor, en **modo protegido**. No muestran datos reales. Se
> regeneraron en F7b (25/11/2026) con las pantallas del diseño v2 de Administración.

Este manual es para el personal autorizado que usa el área **Administración**. Para instalar y
levantar el sistema, ver el [manual de instalación](manual-instalacion.md).

## 1. Acceso

1. Al pie de cualquier página, elegí **Acceso para personal** (`/admin`, que abre `/admin/inicio`).
   El acceso no está en el menú público.
2. Ingresá tu correo institucional y tu contraseña, y tocá **Ingresar**. **Mostrar** deja ver la
   contraseña mientras la escribís. Se puede pegar y usar el gestor de contraseñas del navegador.
3. Si el correo o la contraseña no coinciden, aparece «El correo o la contraseña no son correctos.
   Revisalos e intentá de nuevo.»: el mensaje es el mismo en los dos casos, el correo queda escrito
   y la contraseña se borra.
4. Al terminar, usá **Cerrar sesión** en la barra superior. La sesión no vence sola: queda abierta
   mientras la pestaña siga abierta, hasta que la cierres.

| Regla | Detalle |
|---|---|
| Duración de la sesión | No vence por tiempo ni por inactividad. Termina con **Cerrar sesión**, al cerrar la pestaña, al cambiar la contraseña o al desactivar la cuenta |
| Cerrar sesión | Cierra **todas** las sesiones de tu cuenta, también las de otros navegadores o equipos. Si sospechás que alguien usa tu sesión, cerrala; si además puede conocer la contraseña, pedí que la cambien (§2) |
| Intentos fallidos | Máximo 5 intentos cada 15 minutos por dirección. Si se superan, esperá |
| Recuperar la contraseña | **No hay recuperación por correo.** Otro administrador activo puede establecerte una nueva (§2) |
| Rol | Todos los administradores tienen los mismos permisos. No existe registro público de cuentas |

Dentro de Administración (diseño v2, F4) la pantalla tiene dos partes fijas:

- **Menú lateral** (verde oscuro): grupos **Operación** (Inicio, Situación actual, Módulo predictivo, Alertas
  internas, Reportes ciudadanos) y **Gestión** (Contenido preventivo, Cuentas, Auditoría). La
  sección abierta se marca en verde claro. Los números naranjas salen de la API: alertas
  candidatas pendientes y reportes en estado «Recibido»; si la API no da un número, no se muestra.
  Se actualizan en cuanto decidís una alerta o guardás el estado de un reporte, sin cambiar de
  sección.
  Al pie, la caja de contexto indica el entorno, la divulgación y **Datos hasta**: con el visor
  predictivo disponible (`npm run dev`), la última semana con datos del visor; sin visor, la semana
  del manifiesto de datos publicados. En el celular el menú se abre con **Menú**.
- **Barra superior**: «Área con acceso restringido», el correo con el que ingresaste y **Cerrar
  sesión**. En el celular la barra ocupa una sola línea (candado y correo) y **Cerrar sesión** está
  al final del menú desplegable. Al cerrar la sesión, SIGARD la anula en el servidor y el navegador
  borra la sesión y ese correo. Si el servidor no responde, la sesión se borra igual de este
  navegador y aparece un aviso: en ese caso, si creés que otra persona usa tu cuenta, pedí que
  cambien tu contraseña.

Al ingresar sin pedir una sección (`/admin`) se abre **Inicio**; si entraste por una dirección
concreta (por ejemplo `/admin/reportes` o un enlace del visor), después del ingreso se abre esa.

### Inicio

![Inicio con pendientes y estado del sistema (datos ficticios)](img/admin-inicio.png)

**Inicio** (`/admin/inicio`) resume lo que requiere una decisión y el estado del sistema. Lleva la
etiqueta «Prototipo experimental — reconstrucción histórica, no uso operativo».

- **Requiere tu atención**: alertas candidatas pendientes, reportes ciudadanos en «Recibido» y
  secciones preventivas con cambios sin publicar, cada una con su cantidad y un botón a la sección.
  Las cantidades salen de la API; si una no responde, dice **No disponible** (nunca un número).
  En la demo ficticia no hay alertas internas.
- **Estado del sistema**: semana de los datos (la misma que «Datos hasta» del menú), modelos
  (experimentales, no promovidos), integridad del paquete del visor (verificada por la API en la
  consulta), divulgación protegida (valores menores a 5 ocultos), mapa público con datos reales
  (activado o desactivado según la API de actividad pública) y entorno. Sin visor predictivo
  (producción o demo), modelos e integridad dicen «No disponible».
- **Pendientes**: lista única del más antiguo al más reciente, con el tipo (Alerta, Reporte,
  Contenido) y **Revisar**. Muestra los 10 más antiguos; el resto está en cada sección.
- **Accesos rápidos**: visor en la última semana evaluable, reglas de alerta, exportación de
  reportes y nueva sección preventiva (llevan a la sección correspondiente).

## 2. Cuentas administrativas

![Listado de cuentas administrativas (ficticias)](img/admin-cuentas.png)

En **Cuentas** (`/admin/cuentas`) podés:

- **Crear cuenta**: correo y contraseña inicial (8 a 200 caracteres). Entregá la contraseña por un
  medio seguro, nunca por chat ni correo.
- **Rotar contraseña**: establece una contraseña nueva para tu cuenta o para la de otra persona.
  Cierra todas las sesiones abiertas de esa cuenta.
- **Desactivar**: bloquea el ingreso y cierra las sesiones de la cuenta. Se usa cuando alguien
  deja el equipo. Las cuentas no se borran.

La tabla muestra cada cuenta con su correo (la tuya lleva **Tu cuenta**), su estado (**Activa** o
**Inactiva**), la fecha de alta (**Creada**) y sus acciones. Las cuentas inactivas aparecen con
**Sin acciones**: no se pueden reactivar desde el panel. **Crear cuenta** está arriba a la
derecha; la operación elegida se completa en la tarjeta **Gestionar una cuenta**. En el celular,
cada cuenta se muestra como una tarjeta.

Cada acción pide **tu contraseña actual** y una confirmación. Siempre tiene que quedar **al menos
una cuenta activa**, por lo que el sistema no te deja desactivar la última. Cada cambio queda
auditado con quién lo hizo, sobre qué cuenta y cuándo. La auditoría nunca guarda contraseñas.

## 3. Reportes ciudadanos

![Bandeja de reportes con un reporte ficticio abierto](img/admin-reportes.png)

La bandeja muestra los reportes anónimos que envía la ciudadanía.

1. **Filtrá** por categoría, estado, barrio o rango de fechas. **Limpiar filtros** vuelve a la
   lista completa.
2. La lista es una tabla con **Código**, **Tipo**, **Recibido** y **Estado** (insignia con
   ícono), de a 25 por página (**Anterior** / **Siguiente**). No muestra descripción, barrio ni
   ubicación.
3. **Abrí un reporte** (cualquier parte de la fila) para ver su detalle en el panel protegido:
   código, estado, fecha de recepción, categoría, barrio, descripción, ubicación exacta con el
   mapa, referencia y fecha de eliminación prevista («Retención hasta»). En la computadora el
   panel está a la derecha; en el celular aparece debajo de la lista sólo cuando elegís un
   reporte, y la pantalla se desplaza hasta él.
4. **Actualizalo**:
   - **Estado**: Recibido → En revisión → Pendiente de derivación → Derivado → Resuelto, o
     Descartado;
   - **Mensaje público** (hasta 600 caracteres): es lo único que ve el ciudadano al consultar
     su código, así que no incluyas datos personales ni direcciones;
   - **Nota interna** (hasta 2000 caracteres): sólo la ve el equipo;
   - **ID de posible duplicado**: el identificador de otro reporte sobre el mismo problema.
5. Tocá **Guardar cambios**.

**Exportar CSV** descarga los reportes **con los filtros aplicados**. El archivo neutraliza las
celdas que empiezan con `=`, `+`, `-` o `@`, para que no se ejecuten como fórmulas al abrirlo en
una planilla.

**Auditoría:** se registran la consulta del detalle, cada actualización y cada exportación, con el
usuario y la fecha.

> **Información privada.** La ubicación exacta de un reporte no se copia a mapas públicos, a
> planillas compartidas ni a herramientas de terceros. Los reportes se eliminan solos al vencer
> su plazo de retención (180 días por defecto).

## 4. Contenido preventivo

![Editor de una sección preventiva](img/admin-prevencion-editor.png)

En **Contenido preventivo** (`/admin/contenido`) se editan las secciones que la ciudadanía ve,
completas, en la portada pública (**Inicio**): prevención, control vectorial, síntomas, consejos
médicos y signos de alarma. Cualquier otra sección publicada aparece en la portada bajo **Más
información preventiva**. La página **Ayuda y reportes** ya no muestra contenido sanitario: sólo
centros de salud, el reporte anónimo y su seguimiento.

**Ciclo de una sección:**

| Paso | Qué pasa |
|---|---|
| Editar | Cambiás la **copia de trabajo** (borrador). Lo público no cambia todavía |
| Publicar | Se congela una nueva **versión** y pasa a ser lo que ve la ciudadanía. Exige fuente y enlace sanitario `https://` |
| Despublicar | La sección deja de mostrarse. El texto y el historial se conservan |

![Confirmación antes de publicar](img/admin-prevencion-publicar.png)

**La pantalla:** a la izquierda, la lista de secciones con su estado (insignia con ícono:
«Publicada · v*N*», «Publicada · cambios sin publicar», «Borrador» o «Despublicada · borrador»).
**Nueva sección** está arriba a la derecha. Al elegir una sección se abre el editor: los campos a
la izquierda y, al lado, la **Vista previa del borrador**, con el mismo formato que la página
pública. Abajo están **Publicar**, **Guardar borrador** y **Despublicar**, y debajo el
**Historial**. En el celular, las secciones son una fila de pestañas que se desplaza hacia el
costado.

**Formato permitido:** texto, párrafos, listas que empiezan con `- `, `**negrita**` y enlaces
`[texto](https://…)`. El sistema **rechaza** HTML, enlaces que no sean `https://`, correos y
números con formato de documento. Esto es un resguardo y no garantiza que no haya datos
personales: el contenido tiene que ser información sanitaria general.

**Conflictos:** si otra persona guardó la misma sección mientras la editabas, el sistema avisa y
no pisa sus cambios. Recargá la sección y volvé a aplicar tu edición.

**Historial:** cada sección muestra quién creó, editó, publicó o despublicó, y cuándo.

**Textos de introducción de la portada (Inicio).** La portada no escribe frases sanitarias
propias: mientras no se publiquen, no muestra nada en su lugar. Para cargarlos, creá con **Nueva
sección** una sección con alguno de estos identificadores, con su fuente, y publicala:

| Identificador | Dónde se muestra en Inicio | Qué campo se usa |
|---|---|---|
| `prevencion-resumen` | Bajo el título «Qué podés hacer hoy» | Contenido (párrafo) |
| `prevencion-principio` | Dentro de la tarjeta de prevención, entre su título y la lista | Título (frase destacada) y contenido (párrafo debajo) |
| `sintomas-encabezado` | Bajo el título «Síntomas y cuándo consultar» | Contenido (párrafo) |

Estas secciones no se repiten en «Más información preventiva». El título del bloque de síntomas no
cambia; debajo de la introducción siempre figura «SIGARD brinda orientación general; no realiza
diagnósticos.».

Los teléfonos, los centros de salud y las fuentes generales no se editan acá: provienen de los
archivos públicos revisados del sitio. En la portada sólo se destacan con botón de llamada los
contactos marcados como emergencia en ese archivo (`"category": "emergencia"`).

## 5. Visor predictivo

El visor está dentro de **Administración**, en `/admin/predictivo`, y sólo funciona en el entorno
local de investigación (`npm run dev`). Para abrirlo:

1. Entrá a **Administración** e iniciá sesión con una cuenta de administrador.
2. En el menú lateral, elegí **Módulo predictivo**.
3. Si abrís `/admin/predictivo` (o un enlace compartido) sin sesión, primero aparece el formulario
   de ingreso; al ingresar, el visor se abre en la misma dirección, con la semana y las opciones
   del enlace.
4. El menú lateral lleva a las demás secciones; **Cerrar sesión** (barra superior) sale de Administración.

La sesión no vence por tiempo. Si fue cerrada (desde otro navegador, por un cambio de contraseña o
una desactivación), el visor vuelve al formulario de ingreso con el aviso «La sesión de
Administración fue cerrada o revocada…»; ingresá de nuevo para continuar.
El menú público ya no tiene «Módulo predictivo»: **Mapa público** (`/mapa`) es siempre el mapa
público. Los enlaces viejos a `/mapa` con semana u opciones del visor llevan al visor si hay
sesión de administrador; sin sesión muestran el mapa público con el enlace «El módulo predictivo
está en Administración».

Es una **reconstrucción histórica 2021–2024**: muestra qué hubiera estimado cada
método para la semana siguiente y lo compara con lo que ocurrió. **No es un pronóstico actual ni
un sistema operativo.**

La pantalla (diseño v2, F6.1) se lee de arriba hacia abajo: la ruta **Inicio / Módulo
predictivo**, la tarjeta para elegir semana, pregunta y método, cuatro cifras de la semana, el
aviso del modo protegido, el **mapa** con una columna a la derecha (en el celular, debajo), la
**evolución de la ciudad** y las secciones desplegables (desempeño, tabla y guía).

### 5.1 Elegir la semana

![Visor en ¿Dónde?, con el modelo ML (datos ficticios)](img/admin-visor-donde.png)

- Usá las flechas ◀ ▶, el selector **Año** o la línea de tiempo. Cada barra es una semana, y las
  barras planas son semanas sin datos divulgables.
- **Ir a la semana con más actividad** salta a la semana más informativa del año.
- **Datos usados hasta** indica hasta qué fecha llegaba la información disponible para estimar.
  La línea de clima resume la semana previa (contexto de la ciudad, un único punto de
  referencia).

### 5.2 Las dos preguntas

| Pregunta | Qué responde | Cómo se ve |
|---|---|---|
| **¿Dónde?** | Qué radios convenía priorizar esa semana | Radios **priorizados** en relleno y radios **con registros** con trama diagonal |
| **¿Cuántos?** | Cuántos registros se esperaban por radio | Colores por cantidad. Con **Esperados / Observados** alternás entre lo estimado y lo ocurrido |

![Visor en ¿Cuántos? (datos ficticios)](img/admin-visor-cuantos.png)

**Regla top-10 (¿Dónde?).** El modelo ML de presencia (*Bosque aleatorio v2*) marca cada semana
los **10 radios con mayor prioridad**. No es una probabilidad de riesgo sanitario. En el panel
de un radio se ve «Priorizado (puesto N)».

### 5.3 Modelo ML, método de referencia y comparación

- **Modelo ML**: los candidatos experimentales. Por defecto son *Bosque aleatorio v2* en
  ¿Dónde? y *Corrección de la semana anterior v2* en ¿Cuántos?. Todos están rotulados **«no
  promovido»**: se evaluaron, pero no están aprobados para uso operativo.
- **Método de referencia**: una regla estadística simple. Repite lo ocurrido la semana anterior
  (persistencia) o se basa en la estacionalidad.
- **Comparar**: muestra los dos mapas lado a lado con el mismo encuadre.

En el celular, el selector de modelo (con nombres cortos), su descripción y la línea **Datos
usados hasta / Semana previa** están dentro de **Opciones avanzadas**, plegado. En la computadora
siguen en la barra de controles.

![Comparación entre el modelo ML y el método de referencia (datos ficticios)](img/admin-visor-comparar.png)

Las tarjetas resumen los radios visibles, lo esperado por cada método y lo observado. La sección
**¿Qué tan bien funciona el modelo?** muestra el desempeño general por año. Ese desempeño es la
única medida válida de calidad, porque las cifras de una semana en modo protegido no lo miden.

**Resultado de la evaluación** (desarrollo 2021–2023):

- En ¿Cuántos?, *Corrección de la semana anterior v2* tuvo un **error 13,6 % menor** que la
  persistencia, una diferencia estadísticamente sostenida.
- En ¿Dónde?, *Bosque aleatorio v2* **empató** con la persistencia.
- Ninguno se promovió, porque no cumplieron todos los criterios fijados de antemano.

### 5.4 Panel de un radio

![Panel de un radio ficticio](img/admin-visor-panel-radio.png)

Tocá un radio en el mapa, elegilo en el selector o en la lista de la columna derecha para ver:

- qué esperaba cada método;
- qué ocurrió y si fue acierto;
- la **historia reciente** de las últimas 8 semanas;
- **qué información usa el modelo** (sin mostrar los valores de cada variable).

**Restablecer encuadre** vuelve al mapa completo.

La columna derecha lista **Radios priorizados esta semana** (¿Dónde?) o **Radios con más registros
esperados** (¿Cuántos?), según el método elegido. Sólo incluye radios que el mapa ya muestra: en
modo protegido, los priorizados que tuvieron 5 o más registros; los radios protegidos nunca se
listan. **Crear regla de alerta** lleva a Alertas internas.

### 5.5 Modo protegido

El visor trabaja siempre en **modo protegido**. En **Opciones avanzadas** se lee «Modo de
divulgación: protegido».

- Sólo se muestran los radios con **5 o más registros**. Los demás aparecen como «Protegido por
  privacidad (no significa cero)».
- Por eso, en modo protegido no aparecen las falsas alarmas, y las cifras de una semana **no
  miden el desempeño** del modelo.
- Los colores representan **radios censales completos**, no domicilios ni ubicaciones de casos.

## 6. Alertas internas

Se abren en **Alertas internas** (`/admin/alertas`), en el entorno `npm run dev`. Son
**avisos internos para el equipo, con aprobación humana**. Ningún algoritmo publica alertas y no
se envían correos, SMS ni avisos a la ciudadanía.

La pantalla (diseño v2, F6.2) muestra arriba la franja **Ningún algoritmo publica alertas** con los
cinco pasos del flujo y, debajo, las pestañas **Pendientes**, **Reglas**, **Historial** y **Cómo
funciona**. En **Pendientes**, cada candidata es una tarjeta con su estado, la regla, la condición,
la pregunta y el modelo, la semana epidemiológica, la evidencia por semana y los botones para
decidir. **Ver en el mapa** abre el visor predictivo en esa semana. A la derecha (en el celular,
debajo) están **Evaluar una semana** y las **Reglas activas**. **Nueva regla**, arriba a la
derecha, abre el formulario en la pestaña Reglas.

### 6.1 Reglas

![Creación de una regla con su frecuencia histórica (fuente ficticia)](img/admin-alertas-regla.png)

En la pestaña **Reglas**, creá una regla eligiendo:

| Campo | Opciones |
|---|---|
| Radios | Todo el territorio común (256) o un conjunto elegido |
| Pregunta | **¿Dónde?**: el radio entra en el top-10 del modelo. **¿Cuántos?**: se esperan al menos *N* registros, con **N ≥ 5** |
| Modelo | El candidato v2, v1 o la referencia, según la pregunta |
| Semanas consecutivas | De 1 a 4. La condición debe cumplirse en todas, lo que reduce las falsas alarmas |
| Activa / inactiva | Una regla inactiva nunca dispara. Las reglas no se borran: se desactivan |

**Antes de guardar** la pantalla calcula la **frecuencia de activación en 2021–2024**, es decir,
cuántas veces se hubiera disparado la regla en la reconstrucción histórica (2024 ya fue
observado). Sin ese cálculo no se puede guardar, y sirve para elegir un umbral razonable. Cada
edición crea una nueva versión de la regla.

### 6.2 Evaluar una semana

![Candidatas pendientes de revisión (fuente ficticia)](img/admin-alertas-candidatas.png)

1. En **Pendientes**, elegí la **semana a evaluar** y tocá **Evaluar semana**. Se hace a mano,
   cuando llega la entrega semanal de datos.
2. Cada regla activa que se cumple genera **alertas candidatas**, con la evidencia de las semanas
   de la ventana. Los valores menores a 5 se muestran como «protegido».
3. Revisá cada candidata:
   - **Aprobar como aviso interno**, con un comentario obligatorio;
   - **Descartar**, con un motivo (falsa alarma, contexto insuficiente, duplicada u otro) y un
     detalle.
4. Volver a evaluar la misma semana no duplica candidatas.

### 6.3 Historial

![Historial y auditoría (fuente ficticia)](img/admin-alertas-historial.png)

La pestaña **Historial** registra reglas, evaluaciones, aprobaciones y descartes, con su autor y
su fecha. La pestaña **Cómo funciona** resume el circuito para quien lo usa por primera vez.

### 6.4 Por qué no se publican

- Los modelos son **experimentales y no promovidos**, y la reconstrucción es retrospectiva.
- Una alerta pública mal calibrada puede generar alarma o señalar barrios.
- La publicación ciudadana está **bloqueada en el código y en la base de datos**: no existe el
  estado «publicada», y el intento de publicar se rechaza y queda auditado.

## 7. Auditoría

![Registro de auditoría con eventos ficticios](img/admin-auditoria.png)

En **Auditoría** (`/admin/auditoria`) se consulta, sólo para leer, quién hizo qué y cuándo:

- altas, rotaciones y desactivaciones de cuentas;
- consultas al detalle de reportes, exportaciones y cambios de estado;
- borradores y publicaciones de contenido;
- reglas, evaluaciones y decisiones de alertas;
- consultas del visor con valores exactos;
- casos de Situación actual: consultas de detalle, cambios y «Quitar del mapa»; cargas de clima;
- publicaciones del mapa por barrio: publicar, actualizar y despublicar un bloque. Sólo se registran el año y el bloque,
  nunca cantidades ni barrios.

Se puede filtrar por categoría, acción, usuario y rango de fechas (en hora de Argentina; «Hasta»
incluye el día completo). Los filtros y la página quedan en la dirección, así que se puede
recargar o compartir la vista.

- Nunca muestra contraseñas, notas, comentarios, descripciones ni valores del visor. De un cambio
  se ve qué campos cambiaron, no su texto.
- Cada consulta a esta pantalla también queda registrada (categoría «Auditoría», que sólo aparece
  si se la elige).
- Sólo está disponible en el entorno local de administración (`npm run dev`). En la demo y en
  producción la pantalla lo indica.

## 8. Situación actual

Se abre en **Situación actual** (`/admin/situacion`), en el grupo Operación del menú. Muestra los casos
confirmados que el equipo cargó y que siguen en su ventana de transmisión. **Es sólo para uso interno**:
la ubicación exacta de los casos nunca se publica en el mapa ciudadano.

**Qué muestra**

- **Indicadores:** casos activos en la ventana, la semana epidemiológica elegida con sus fechas,
  barrios con casos sobre el total de la capa y la última carga.
- **Mapa:** un punto por caso y la delimitación aproximada de los barrios. Un punto relleno es un
  caso en ventana; un punto con contorno punteado está fuera de ventana y no se ve salvo que actives
  **Fuera de ventana**. Las capas **Casos** y **Delimitación de barrios** se pueden apagar.
  El mapa se ajusta a los casos visibles cada vez que cambian los filtros; si lo desplazaste o acercaste,
  conserva tu vista aunque cambie el tamaño de la ventana. Un clic en un barrio lo marca (borde continuo y
  relleno), de a uno; otro clic en él, o fuera de todo barrio, quita la marca. La marca es sólo visual: no
  filtra ni cambia el caso elegido (para filtrar, usá **Barrio**).
- **Lista de casos en la ventana**, ordenada por fecha de confirmación, con su propia barra de desplazamiento
  (hasta 360 px de alto). Al elegir uno se abre su detalle: dirección, barrio, coordenadas, fechas, origen y fin de su ventana.

**Filtros**

- **Año:** elegí entre los años con casos activos, el año actual y el elegido. Al cambiar de año se abre «Todas las semanas» de ese año.
- **Semana epidemiológica:** por defecto, la actual. El selector ofrece **Todas las semanas · N casos** y después las semanas con casos, de la más reciente a la más antigua, con su cantidad (por ejemplo, «SE 12 · 34 casos»). Además aparecen la SE actual, en su año, y la elegida, aunque no tengan casos.
- **Cantidades:** cuentan los casos activos propios de cada semana en toda la ciudad. El mapa de una semana usa la ventana de transmisión, así que puede mostrar otra cantidad. Para ver una semana sin casos propios (por ejemplo, para cargar su clima), completá «Hasta» con una fecha de esa semana.
- **Confirmados entre:** «Desde» y «Hasta». No se puede elegir una fecha posterior a hoy. Si completás
  «Hasta», esa fecha es la de referencia (si es posterior a hoy, vale hoy), el selector de semana queda fijo
  y muestra la semana de esa fecha. Si no, se usa la semana elegida.
- **Calendario.** Si hoy queda después del 02/01/2027, el calendario epidemiológico validado no llega hasta
  hoy: la pantalla avisa, y los años con casos se pueden elegir igual. Con «Confirmados entre» se ven los casos por fecha.
  No se pueden cargar casos con fecha posterior al 02/01/2027 hasta que se incorpore el calendario oficial 2027.
- **Ventana de transmisión:** 8, 9, 10, 11 o 12 días; por defecto, 10. Está marcada **«A validar»**:
  ese valor todavía no tiene validación epidemiológica.
- **Barrio:** uno puntual o todos.
- **Limpiar filtros** vuelve a los valores iniciales.

**Vista de año completo.** Con un año y «Todas las semanas», el mapa muestra todos sus casos activos, con el texto «N casos en el mapa». Los puntos tienen un mismo estilo, chico y semitransparente, y el caso elegido conserva su pin. Los indicadores son «Casos del año», «Semanas con casos», «Barrios con casos» y «Última carga». El selector de barrio filtra el mapa y el resumen por semana; los indicadores siguen siendo de toda la ciudad. El panel lateral tiene una fila por semana, con su rango de fechas y su cantidad, en una lista con barra propia; al tocarla se abre esa semana. «Desde», «Hasta» y la ventana no se aplican en esta vista: quedan deshabilitados y se borran al entrar. El clima pide que elijas una semana, y la leyenda no incluye «Fuera de ventana». Si el año no tiene casos, la pantalla dice «No hay casos confirmados en AAAA».

Un caso está en ventana desde su fecha de confirmación hasta esa fecha más los días de la ventana, con
el primer y el último día incluidos. Un caso fuera de ventana no cuenta en los indicadores.

**Clima por semana**

- Cada semana tiene un registro de clima de la ciudad: temperaturas, precipitación, humedad y fuente.
  Es contexto del mapa; no se asocia a casos ni a barrios.
- **Cargar clima** abre el formulario. Se revisa que la mínima no supere a la media ni la media a la
  máxima, que la humedad esté entre 0 y 100 y que, si llovió, los días con lluvia estén entre 1 y 7 (o
  queden vacíos). Si dejás la
  media vacía, se calcula. Guardar reemplaza el registro de esa semana y queda auditado.
- Si la semana no tiene clima, la tarjeta dice «Sin datos de clima para esta SE». La fuente todavía no
  está definida: registrá en el campo **Fuente** de dónde sale el dato.

**Quitar del mapa**

- En el detalle del caso, **Quitar del mapa** pide confirmación. El caso deja de contarse en los
  indicadores y de verse en el mapa. El registro **no se borra**: queda guardado y auditado.

**Cargar un caso**

- Desde **Cargar caso** (encabezado del mapa o estado vacío) se abre el formulario de un caso confirmado.
  Se carga **un caso por vez**. Al guardar, un aviso confirma el alta con su origen «Carga manual».
- **Ubicación.** Podés hacer clic en el mapa o arrastrar el pin; o pegar un enlace o unas coordenadas en
  **Pegar enlace o coordenadas** y elegir **Extraer coordenadas** (también con Enter); o escribir la latitud y
  la longitud. Las tres formas quedan sincronizadas. El punto debe estar dentro de la ciudad.
- **Formatos de enlace admitidos:** Google Maps con `@lat,lng` (por ejemplo, un lugar o una ruta), `?q=lat,lng`,
  `?ll=lat,lng` y `?query=lat,lng`; OpenStreetMap con `#map=zoom/lat/lng` o `?mlat=&mlon=`; y texto `lat, lng`
  con punto decimal (también `lat lng`, y el signo menos «−»).
- **Enlaces cortos no se admiten** (`maps.app.goo.gl`, `goo.gl/maps`). SIGARD no los abre ni consulta servicios
  externos. Abrí el enlace en el navegador y copiá la URL completa, o usá **Compartir › Copiar coordenadas** y
  pegá eso. Un enlace sin coordenadas responde «Sin coordenadas en el enlace».
- **Domicilio y barrio.** La dirección es calle y número, sin datos personales: el formulario rechaza DNI,
  teléfonos y correos. El barrio se sugiere con la ubicación y podés cambiarlo. Al cargar es obligatorio:
  «Sin barrio» no se admite (para quitarlo, se edita el caso). Si la base no tiene barrios cargados, el campo queda
  deshabilitado, el caso se guarda sin barrio y conviene importar la capa (`python -m app.neighborhood_import`, ver
  `docs/barrios-dgeyc-2025.md` §6). La demo (`npm.cmd --prefix frontend run dev:demo`) ya la importa al iniciar.
- **Fechas.** La fecha de confirmación no puede ser futura. La semana epidemiológica se calcula desde la fecha;
  si la cambiás a mano, tiene que contener la fecha de confirmación. La vista previa indica hasta cuándo se ve
  el caso en el mapa (fecha de confirmación más 10 días). La clasificación es sólo «Confirmado».
- **Errores.** Cada campo muestra su mensaje al salir de él. Al enviar, un resumen lista los campos a revisar y
  recibe el foco; cada mensaje lleva a su campo. Si el servidor rechaza un dato, el mensaje aparece junto a ese campo.
- **Después de guardar.** **Ver en el mapa** abre el caso seleccionado en su semana; **Cargar otro caso** limpia
  el formulario. La carga queda auditada con el actor.

**Editar un caso**

- Desde el detalle de un caso del mapa, **Editar** abre el formulario con sus datos.
- La ubicación es de sólo lectura: al editar no cambian las coordenadas.
- Podés cambiar la dirección, el barrio («Sin barrio» sí se admite al editar) y las fechas. Sólo se envían los
  campos que cambiaste; si no cambiaste nada, lo dice y no envía nada.
- Al guardar, vuelve al mapa con el caso seleccionado y un aviso. La edición queda auditada.

**Importar un Excel SISA**

Se abre con **Subir Excel SISA** (encabezado del mapa o de la carga manual). Son tres pasos, con el paso actual marcado.

1. **Subir archivo.** Elegí el `.xlsx` con **Elegir archivo** (también con el teclado) o arrastrándolo a la zona. Se admite
   hasta 10 MB y 20.000 filas de datos; un archivo más grande se rechaza con un aviso y hay que dividirlo. Se usa la primera
   hoja con coordenadas (o la que elijas después) y se detecta la fila de encabezado.
   **Descargar plantilla .xlsx** baja la plantilla con los encabezados aceptados. «Columnas que se usan» indica qué se
   lee: coordenadas (separadas o en una columna «lat, lng»), domicilio (calle y número, o dirección normalizada) y la fecha de
   inicio de síntomas (FIS) o la fecha de toma de muestra, que son obligatorias (basta una de las dos); la semana epidemiológica
   FIS y la clasificación son opcionales. «Se
   ignoran al importar» lista los datos identificatorios, que no se leen ni se guardan, y «No se usan» lista las demás
   columnas del archivo. **Últimas cargas** muestra los lotes recientes y permite borrar una carga importada (ver
   «Borrar una carga»).
2. **Revisar columnas y filas.** Cada columna reconocida tiene una variable de SIGARD. Si un campo puede venir de dos
   columnas, elegí cuál usar en el selector; la revisión se recalcula sola. Si el libro tiene más de una hoja, el selector
   **Hoja** permite cambiarla: cada cambio crea un lote nuevo con esa hoja. Una hoja sin coordenadas se rechaza con un aviso.
   Los contadores muestran filas leídas, válidas, con error y duplicadas. Las pestañas filtran las filas (con las flechas del
   teclado se cambia de pestaña, e Inicio y Fin van a la primera y a la última); la tabla muestra las primeras 200 y lo indica
   si hay más. **Importar N casos** queda deshabilitado si no hay filas válidas.
3. **Confirmar importación.** Mientras se importa, la pantalla espera la respuesta: no la cierres. El resultado indica
   cuántos casos se importaron y cuántos se rechazaron, y ofrece **Ver en el mapa** (con el año más reciente del
   lote, que abre ese año completo; sin casos activos, abre la pantalla sin año), **Descargar reporte de errores (.csv)** y **Subir otro archivo**. Al importar, las filas válidas se quitan del
   servidor porque ya son casos; el reporte de errores sigue disponible con las filas con error y duplicadas. Un lote que
   nunca se importó se borra a los 7 días al subir otro archivo.

Estados de cada fila:
- **Válida:** se importa.
- **Con error:** no se importa. El motivo dice qué corregir: sin coordenadas, sin domicilio, sin fecha, fecha futura,
  fecha anterior al calendario validado, fuera de la ciudad, semana que no contiene la fecha, o un domicilio o número con datos
  personales, o un número de más de 10 caracteres.
- **Duplicada:** el mismo punto (a 5 decimales) con la misma fecha, repetido dentro del archivo o ya cargado en la base.
  No se importa.

Reglas que conviene saber:
- **La ventana y la SE de los casos importados se cuentan desde el inicio de síntomas (FIS).** La pantalla lo indica en la
  carga, en la revisión y en el resultado. Los casos cargados a mano usan la fecha de confirmación.
- **Respaldo por fila con la fecha de toma de muestra.** Si la FIS de una fila está vacía o tiene un relleno conocido («Sin dato»,
  «S/D» o «-»), esa fila usa la fecha de toma de muestra: se ve en la columna «Fecha» con la insignia «Toma de muestra», y el
  aviso «N filas usan la fecha de toma de muestra» indica cuántas. Una fila con FIS válida conserva su FIS aunque otras usen la
  muestra. Una FIS mal escrita (por ejemplo, 32/13/2022) sigue siendo error, aunque la fila tenga muestra. El caso no guarda una
  FIS inventada: el campo de FIS queda vacío, y la SE se controla con «Semana epi muestra» si esa columna trae un número.
- Las coordenadas pueden venir en columnas separadas de latitud y longitud, o en una sola columna «lat, lng» (con coma o
  punto y coma).
- El barrio no se toma del archivo: se calcula con la ubicación.
- **Reimportar el mismo archivo no duplica casos:** las filas ya cargadas salen como duplicadas. Confirmar un lote que ya
  se importó devuelve el mismo resultado sin crear casos.
- El reporte de errores (columnas: fila, estado, motivo, latitud, longitud, domicilio, FIS, toma de muestra y origen de la fecha) no contiene datos identificatorios
  y neutraliza las celdas que empiezan con «=», «+», «-» o «@».
- Las cargas quedan auditadas con el código del lote y los conteos, sin valores de casos.

**Borrar una carga**

En **Últimas cargas** (paso 1), cada carga importada tiene a la derecha un botón con un tacho. Al elegirlo se abre
«¿Borrar esta carga?», con el archivo, la fecha de subida, los casos que se retiran, las semanas con casos y, si los hubo,
cuántos se editaron a mano.

- **Borrar carga** retira del mapa todos los casos de esa carga, también los editados a mano. Los casos quedan retirados y
  auditados; no se borran de la base.
- **Cancelar**, la X y la tecla Escape cierran el diálogo sin cambios.
- Al terminar aparece el aviso «Se borró <archivo>: se retiraron N casos del mapa.». La carga queda en su lugar de la lista
  como **Borrada · N casos retirados**, sin botón.
- No se deshace y no hay «Restaurar». Para recuperar la carga, volvé a subir el mismo archivo: sus filas se importan como
  casos nuevos, porque los retirados ya no cuentan como duplicados.
- Sólo se borran las cargas importadas. Las que están **Sin importar**, **En curso** o **Fallido** no tienen el botón.

**Qué todavía no está**

- La fecha de síntomas y la de notificación no se cargan desde la pantalla.
- No hay restauración de una carga borrada ni borrado físico: para recuperarla, se vuelve a subir el archivo.
- Los enlaces cortos no se resuelven: ver «Cargar un caso».
- Si entre los casos que se ven hay ficticios, aparece la etiqueta **Datos ficticios**. Esos casos no son reales.

**Privacidad**

- La dirección y la ubicación exacta son datos sensibles. No las copies ni las captures para terceros.
- No se guardan nombres, documentos, teléfonos ni fechas de nacimiento.
- Ver el detalle de un caso queda registrado en la auditoría (categoría «Casos y clima»).
- Ninguna ruta pública devuelve casos ni coordenadas.

### Así lo verá el público (publicar el mapa por barrio)

Se abre desde el botón **Así lo verá el público** del encabezado de la pantalla de situación actual, en
`/admin/situacion/publico`. Desde aquí se publica un bloque de 4 semanas epidemiológicas en el mapa público por barrio,
se actualiza o se despublica.

1. **Elegir el bloque.** El selector **Bloque a publicar** muestra los bloques con casos, los publicados y el actual, del más
   reciente al más antiguo, por ejemplo «SE 45–48 · 2026 · en curso · 12 casos · publicado». Al abrir, aparece el más reciente
   con casos; si no hay ninguno, el actual.
2. **Revisar la vista previa.** Es el mismo mapa, ranking y tabla que verá la ciudadanía: cantidades desde 5 casos y
   «Menos de 5» por debajo. Sin puntos ni domicilios. Cada barrio se colorea según su clase: «Sin casos» es liso y
   «Menos de N» tiene puntos.
3. **Mostrar ranking de barrios.** Cambia la vista previa al instante. En el mapa público se aplica al publicar o actualizar.
4. **Publicar.** El botón **Publicar en el mapa público** guarda la foto del bloque. Mientras se envía, los botones quedan
   deshabilitados. Si el bloque todavía está en curso, el público ve «Datos parciales hasta DD/MM/AAAA» y la foto no se
   actualiza sola.
5. **Estado.** Puede decir **No publicado**, **Publicado el DD/MM/AAAA** o **Hay cambios sin publicar**. Este último aparece
   cuando cambiaron los casos del bloque o el ranking: el público sigue viendo la foto anterior.
6. **Actualizar.** En un bloque publicado, el botón dice **Actualizar publicación** y se destaca cuando hay cambios. Reemplaza
   la foto con los casos de hoy y la elección del ranking.
7. **Despublicar.** El botón **Despublicar** pide confirmación: **Sí, despublicar** o **Cancelar**. El bloque deja de verse
   en el mapa público.
8. **Ver en el mapa público.** Aparece cuando el bloque elegido está publicado y abre `/mapa?periodo=AAAA-B` con ese
   bloque, por ejemplo `/mapa?periodo=2026-12`. Si el período no está publicado, el mapa abre el más reciente con un aviso.
9. **Sólo para el equipo.** Tarjeta con la cantidad exacta de cada barrio con casos, el total del bloque y los casos sin
   barrio, que no se incluyen en el mapa. Esos números no se publican.
10. **Si la publicación está desactivada.** En este entorno aparece el aviso «La publicación está desactivada en este
    entorno» y el botón de publicar queda deshabilitado. La vista previa funciona igual y **Despublicar** sigue disponible.
    En un servidor desplegado se activa con `SIGARD_PUBLIC_NEIGHBORHOOD_COUNTS=on` (ver el manual de instalación).

Si una acción falla, aparece **Reintentar** y el estado mostrado no cambia.

Otros avisos de la pantalla: **Datos ficticios de demostración** si entre los casos contados hay ficticios, y la nota
«Límite aproximado en revisión» en los barrios con ese límite. En esta pantalla se cuenta cuántos son.

Cada publicación, actualización y despublicación queda en la auditoría (categoría «Publicación del mapa»), con el bloque y
el usuario, sin cantidades.

### Compartir un barrio (mapa público)

En `/mapa`, la ciudadanía elige un barrio con el buscador, con una fila del ranking o con un clic en el mapa. Aparece su
tarjeta con **Copiar enlace a este barrio**, que copia una dirección como `/mapa?periodo=2026-12&barrio=<código>`. Si el
navegador no permite copiar, la dirección queda en un campo para copiarla a mano.

- La dirección se actualiza al elegir el barrio, sin sumar entradas al historial.
- Un código de barrio que no existe en la capa se ignora.
- Un período que no está publicado abre el más reciente publicado, con un aviso.
- En la vista previa de esta pantalla no aparece **Copiar enlace**: usa el mismo mapa, pero en una columna y sin dirección propia.

## 9. Buenas prácticas de privacidad

1. **Nunca copies** ubicaciones exactas, descripciones ni exportaciones a mapas públicos, redes,
   chats o servicios de terceros.
2. Guardá las exportaciones CSV sólo en equipos institucionales y borralas cuando ya no sirvan.
3. En los mensajes públicos y en el contenido preventivo **no incluyas datos personales**:
   nombres, documentos, teléfonos particulares ni direcciones de domicilios.
4. No compartas tu cuenta. Cada persona tiene la suya, y la auditoría registra quién hizo cada
   cosa.
5. Cerrá la sesión al terminar, sobre todo en equipos compartidos.
6. Cuando alguien deja el equipo, **desactivá su cuenta**.
7. En presentaciones usá el visor en **modo protegido** y datos ficticios. Los valores menores
   a 5 nunca se muestran ni se comentan.
8. No publiques capturas del panel con reportes reales.
