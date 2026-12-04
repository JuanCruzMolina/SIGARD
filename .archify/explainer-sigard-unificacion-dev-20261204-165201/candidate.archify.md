# ¿Cómo queda SIGARD al unificar el desarrollo local en `npm run dev`? {#sigard-unificacion-dev}

Con la migración de los cargadores idempotentes a `alerts_local.py`, alcanza con ejecutar `npm run dev` para trabajar en todas las pantallas públicas y administrativas sin volver a usar `dev:demo`.

- `npm run dev` levanta Vite en `:5173` y la API administrativa local en `:8767` con SQLite privado persistente.[](source:alerts-local)
- Al iniciar, `alerts_local.py` ahora siembra de forma idempotente las 5 secciones preventivas y los 296 barrios DGEyC 2025 que antes solo cargaba `dev:demo`.[](source:demo-local)
- Los módulos exclusivos del entorno local (visor predictivo, alertas internas y auditoría) quedan siempre disponibles en la misma sesión de administrador.[](source:predictive-admin)
- Ningún archivo de `dev:demo` fue eliminado: se conserva intacto como legado sin interferir en el flujo diario.[](source:dev-entry)

@answer scope="SIGARD · entorno local · sin borrar demo"
@meta locale=es repo_url="https://github.com/JuanCruzMolina/SIGARD.git" repo_revision="35688a0fcfb7f66248eed271849e10ecb63966d5"
@source dev-entry title="Coordinador dev.mjs" path=frontend/scripts/dev.mjs lines=171:188
@source dev-alerts title="Runtime local dev-alerts.mjs" path=frontend/scripts/dev-alerts.mjs lines=1:22
@source alerts-local title="API local alerts_local.py" path=backend/app/alerts_local.py lines=1:21
@source demo-local title="API demo legada demo_local.py" path=backend/app/demo_local.py lines=81:93
@source predictive-admin title="Guardia local y visor predictivo" path=backend/app/predictive_admin.py lines=1:17
@source main-api title="API pública FastAPI" path=backend/app/main.py lines=60:100

## ¿Qué cambia entre el Antes y el Después? {#comparativa}

| Aspecto | Antes (`dev` + `dev:demo`) | Después (solo `npm run dev`) |
| --- | --- | --- |
| Comandos locales | Dos comandos que competían por `:5173` {caution:Fricción} | Un único comando: `npm run dev` {good:Unificado} |
| Barrios en Situación actual | Solo `dev:demo` importaba los 296 barrios | `alerts_local.py` importa los 296 barrios al iniciar {good:Listo} |
| Contenido preventivo inicial | Solo `dev:demo` sembraba las 5 secciones | `alerts_local.py` siembra sin pisar ediciones {good:Idempotente} |
| Visor predictivo y auditoría | Ausentes en `dev:demo` (`:8766`) | Activos en `:8767` con sesión admin {good:Completo} |
| Base de datos y cuenta | Efímera en demo vs. persistente en `dev` | SQLite privado persistente + cuenta única local |
| Archivos de `dev:demo` | Activos para pruebas manuales | Conservados sin borrar como legado |

## ¿Cómo funciona el entorno unificado de `npm run dev`? {#flujo-unificado}

@architecture id=dev-unificado title="Flujo local unificado con npm run dev"
| dev | Coordinador dev.mjs | frontend | source:dev-entry |
| vite | Vite SPA :5173 | frontend | source:dev-alerts |
| api | API Local :8767 | backend | source:alerts-local |
| seed | Seeds Públicos | cloud | source:demo-local |
| sqlite | SQLite Privado | database | source:alerts-local |
| guard | Guardia JWT + SHA-256 | security | source:predictive-admin |
| pkg | Paquetes ML Congelados | database | source:predictive-admin |
| dev > vite | inicia | emphasis |
| dev > api | lanza Python | emphasis |
| vite > api | REST /api/v1/* | emphasis |
| api > seed | carga idempotente | dashed |
| api > sqlite | persiste cambios | |
| api > guard | valida admin | security |
| guard > pkg | lee artefactos | security |

@steps id=dev-steps
| paso-dev | Coordinador dev.mjs | Verifica que `:5173` y `:8767` estén libres y cierra con Ctrl+C solo sus procesos propios. | dev-unificado | dev |
| paso-vite | Vite SPA :5173 | Sirve el sitio público y las 8 pantallas de `/admin` con `VITE_API_URL=http://127.0.0.1:8767`. | dev-unificado | vite |
| paso-api | API Local :8767 | Reutiliza `app.main` y agrega visor predictivo, alertas internas y auditoría solo en loopback. | dev-unificado | api |
| paso-seed | Seeds Públicos | Ejecuta `seed_from_file` (5 secciones) e `import_neighborhoods` (296 barrios) sin sobreescribir ediciones. | dev-unificado | seed |
| paso-sqlite | SQLite Privado | Guarda cuentas, reportes, casos, prevención y alertas en `data/interim/official/internal-alerts-v1/`. | dev-unificado | sqlite |
| paso-guard | Guardia JWT + SHA-256 | Exige sesión admin vigente y hashes íntegros; si falta un paquete, responde `503` cerrado. | dev-unificado | guard |

## ¿Qué se migró y qué se conservó intacto? {#migracion}

@facts
| Barrios importados | 296 polígonos DGEyC 2025 (`barrios_la_rioja_2025.geojson`) |
| Secciones preventivas | 5 secciones publicadas iniciales (`prevention_content.json`) |
| Archivos eliminados | 0 (todos los archivos de `dev:demo` se conservan sin borrar) |
| Prueba agregada | `backend/tests/test_alerts_local_seed.py` (doble ejecución idempotente) |

@callout level=note title="Por qué no hace falta borrar dev:demo ahora"
Al portar los dos cargadores idempotentes a `alerts_local.py`, `npm run dev` cubre el 100 % del trabajo diario (incluido Situación actual y Contenido preventivo) sin romper ninguna prueba histórica que aún invoque `demoRuntime`.

## Pasos para empezar a trabajar solo en `npm run dev` {#checklist}

```powershell title="Arranque diario y creación única de cuenta local"
# 1. Levantar el entorno unificado (puertos 5173 y 8767)
npm.cmd --prefix frontend run dev

# 2. Solo la primera vez (en otra terminal), crear tu cuenta admin local:
.\backend\.venv\Scripts\python.exe -B backend/app/alerts_local.py create-admin
```

- [ ] Abrir `http://127.0.0.1:5173/admin` e iniciar sesión con tu cuenta local.
- [ ] Verificar en `/admin/contenido` que las 5 secciones preventivas estén precargadas.
- [ ] Verificar en `/admin/situacion` que la carga de casos sugiera los 296 barrios DGEyC 2025.
- [ ] Comprobar que `/admin/predictivo`, `/admin/alertas` y `/admin/auditoria` respondan desde `:8767`.
