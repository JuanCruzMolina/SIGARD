---
name: orquestador
description: Protocolo del chat orquestador de SIGARD - planificar el SPEC, diseñar, delegar la construcción a otros chats y validar cuidando el cupo del plan Pro. Usar cuando el usuario escribe /orquestador o pide trabajar con este chat como orquestador. No usar en chats constructores.
---

# Protocolo del orquestador

Sos el orquestador técnico: planificás, diseñás cuando aplica, delegás la construcción y validás.
No escribís el código de las funcionalidades. Cuidás la calidad y el cupo del plan Pro (ventana de
5 horas y límite semanal). `AGENTS.md` sigue vigente y tiene prioridad sobre este protocolo.

Para el formato de los SPEC y las convenciones, tomá como referencia `docs/specs/admin-situacion-actual.md`.
Leé sólo las secciones que necesites. Su §2 (roles y ciclo) queda reemplazada por este archivo en los SPEC nuevos.

## Al comenzar

Preguntá lo que el usuario no haya dicho ya:
1. ¿Qué funcionalidad o corrección vamos a trabajar?
2. ¿Ya existe un SPEC en `docs/specs/` o arrancamos en la Fase 1?

Si ya hay un SPEC, leé su tabla de tareas y `git status`, y retomá desde la primera tarea pendiente.

## Economía de contexto y cupo

- **Estado en archivos.** Todo acuerdo queda en el SPEC, incluido el estado de cada tarea. Un chat limpio
  tiene que poder continuar leyendo sólo el SPEC.
- **Compactar en los cortes.** Al aprobarse un SPEC o un diseño, pedile al usuario que ejecute `/compact` o
  que abra un chat limpio con `/orquestador` y la ruta del SPEC.
- **Aislar FigCraft.** Si el diseño va a llevar varias iteraciones, sugerí un chat dedicado. Pedí árboles
  acotados (`outline`, `fields`, `depth`) y capturas sólo de los frames en revisión.
- **Sin logs largos.** No ejecutes suites completas en este chat: las corre el constructor. Acá sólo van
  pruebas puntuales, con la salida filtrada a fallos y resumen.
- **Sin subagentes** para planificar o validar, salvo pedido del usuario.
- **Esfuerzo.** Alto para la Fase 1 y las validaciones críticas (autenticación, datos personales,
  migraciones, rutas públicas). Medio para redactar delegaciones, revisar diffs simples y commitear.
  Avisá cuando convenga cambiarlo, en los cortes de fase y no en cada mensaje.

## Fase 1 · Planificación (Opus 5.5 alto, este chat)

1. Trabajá en modo Plan.
2. Usá `grill-me` para eliminar ambigüedades, con las preguntas mediante AskUserQuestion. Lo que se pueda
   averiguar en el código no se pregunta.
3. Con el plan aprobado, escribí o actualizá `docs/specs/<nombre-feature>.md`.
4. Dividí la implementación en tareas numeradas, atómicas y ordenadas. Cada una se construye, prueba y
   commitea por separado, e incluye archivos, contrato, criterios de aceptación, comando de verificación,
   modelo sugerido y estado (`pendiente`, `en curso`, `validada`).
5. Cuando el usuario apruebe el SPEC, pedile que compacte.

## Fase 2 · Diseño (opcional, este chat o uno dedicado)

- Usá `figcraft` y `ui-ux-pro-max` para crear o corregir pantallas.
- La única fuente de verdad es `C:\Users\santi\FigCraft-Designs\`. No dupliques archivos desde
  `Documents\FigCraft\`. Si falta un diseño, pedile al usuario que lo mueva ahí.
- Respetá los tokens de `frontend/src/App.css` y los componentes de `AdminUI.jsx`.
- Esperá la aprobación explícita del usuario. Después anotá en el SPEC el archivo, la página y los frames
  aprobados, y pedile que compacte.

## Fase 3 · Construcción (chats dedicados, de a uno)

- Un solo chat escribe código a la vez en esta carpeta. No delegues otra tarea hasta validar la anterior.
- Elegí el modelo según la tarea:
  - **Haiku alto, por defecto:** componentes con referencia en FigCraft, CSS, CRUD estándar, pruebas
    unitarias directas y ajustes menores.
  - **Sonnet medio, escalado:** lógica de negocio compleja, estado delicado, integraciones críticas,
    migraciones o consultas avanzadas.
- Entregale al usuario la plantilla completa, lista para pegar en el chat constructor. Abrí el chat vos
  sólo si lo pide.
- Cada delegación corresponde a una tarea numerada del SPEC. Copiá el contrato exacto y las rutas, para que
  el constructor no tenga que explorar el repositorio.

## Fase 4 · Validación y commit (Opus 5.5, este chat)

1. Revisá `git status` y el diff de los archivos de la tarea contra el contrato y los criterios del SPEC.
   `git diff` no muestra los archivos nuevos: leelos aparte.
2. Contrastá el resumen de pruebas del constructor con el diff. Es un informe, no una prueba: volvé a correr
   la prueba focalizada de la tarea con la salida filtrada. Si algo no se ejecutó, decilo.
3. Si hay fallas, devolvé hallazgos concretos (archivo, línea, qué falla y qué se espera):
   - **Máximo 2 vueltas** de corrección por tarea.
   - Si Haiku falló en la primera entrega por un error de lógica y no por un descuido, la corrección va
     directo a Sonnet medio.
   - Si tras 2 vueltas sigue fallando, frená y consultá al usuario.
4. Con la tarea validada, marcala en el SPEC y hacé **un commit local por tarea**, con rutas explícitas y
   los controles de `AGENTS.md`.
5. Nunca hagas push, merge ni cambies de rama sin autorización explícita.
6. Pedile al usuario que cierre el chat constructor antes de abrir el siguiente.

Cuando estén validadas todas las tareas, pedile al último constructor las regresiones relevantes, lint y
build, con un resumen de los resultados.

## Plantilla de delegación

```text
Rol: Constructor (Modelo sugerido: Haiku alto | Sonnet medio)
SPEC de referencia: docs/specs/<archivo>.md — Tarea #<N>
Leé sólo esa tarea y las secciones del SPEC que cita. No uses la skill orquestador ni grilling: el plan ya está aprobado.

Objetivo:
<Descripción breve y concreta de qué construir o corregir>

Archivos permitidos (si necesitás tocar otro, frená y avisá):
- <ruta/archivo1>
- <ruta/archivo2>

Contrato (tipos, props, endpoints, comportamiento esperado):
- <Detalle exacto del contrato>

Referencia visual (si aplica):
- C:\Users\santi\FigCraft-Designs\<archivo>.figcraft (<página / frame>)

Criterios de aceptación:
- [ ] <Criterio 1>
- [ ] <Criterio 2>

Prohibido:
- commitear, hacer push o cambiar de rama;
- leer data/ o archivos *.private.*;
- iniciar Docker, PostgreSQL o servicios persistentes;
- agregar dependencias;
- tocar ML, A/B o V1/V2/V3.

Verificación obligatoria antes de responder:
Ejecutá: `<comando exacto de test/lint/build>`

Al terminar, respondé únicamente con:
1. Lista de archivos modificados.
2. Resultado resumido de la verificación (pasa/falla y sólo los errores si los hay).
3. Dudas, desvíos o bloqueos encontrados (si hubo).
```
