"""Situación actual, Iteración C: importación de Excel SISA (admin). Prefijo `/api/v1/admin/situation/imports`.

Flujo: POST preview (lee en memoria y crea un lote `validado`) → PATCH mapping (elige la columna de cada campo y
revalida) → POST confirm (importa las válidas; idempotente) → GET errors.csv. Ninguna ruta guarda el archivo ni
valores de identidad: el staging sólo tiene celdas normalizadas de columnas de caso (ver sisa_rows.py).
Al confirmar, las filas válidas salen del staging (ya son casos); error y duplicadas quedan para errors.csv.
Los lotes sin importar (validado o fallido) con más de STALE_DAYS se purgan al crear un lote nuevo.
Cambiar de hoja = volver a enviar el archivo con otro `sheet`, que crea un lote nuevo (el archivo no se guarda).
La fecha de referencia de los casos importados es la FIS (decisión del responsable del 01/12/2026); la fila sin FIS
usa la fecha de toma de muestra (decisión del 09/12/2026) y el lote registra el origen: fis, muestra o mixta.
Todas las rutas exigen `get_current_admin`; `Cache-Control: no-store` lo aplica `main.py`.
"""

import csv
import hashlib
import io
import json
from dataclasses import asdict
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import Response
from sqlalchemy import delete, func, select, update
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from . import situation
from .database import get_db
from .models import CaseImportBatch, CaseImportRow, ConfirmedCase, ConfirmedCaseAudit, Neighborhood, User, utcnow
from .security import get_current_admin
from .situation_schemas import ImportMappingUpdate, as_utc
from .sisa_columns import CASE, IDENTITY
from .sisa_rows import (
    AVAILABLE, DUPLICATE, ERROR, SOURCE_FIS, SOURCE_SAMPLE, USED, VALID, classify, existing_keys, normalize_cell,
    providers_of, reference_source_of, row_view,
)
from .sisa_workbook import (
    ImportFileError, TEMPLATE_NAME, UploadedFile, XLSX_MIME, build_template, read_sheets, read_upload,
)


router = APIRouter(prefix="/api/v1/admin/situation", tags=["situación actual"])
PREVIEW_ROWS = 200
LIST_LIMIT = 10
STALE_DAYS = 7
STALE_STATUSES = ("validado", "fallido")
ENTRY_IDENTITY, ENTRY_IGNORED = "identidad", "ignorada"
REFERENCE_FIS, REFERENCE_MIXED = SOURCE_FIS, "mixta"
DELETE_ONLY_IMPORTED = "Sólo se borra una carga importada"
CSV_HEADERS = ["fila", "estado", "motivo", "latitud", "longitud", "domicilio", "fis", "toma_muestra", "origen_fecha"]


def safe_cell(value):
    """Neutraliza fórmulas en CSV (mismo criterio que `admin.py`)."""
    if not isinstance(value, str):
        return value
    if value.lstrip().startswith(("=", "+", "-", "@", "\t", "\r")):
        return "'" + value
    return value


# ---------------------------------------------------------------- vistas

def _rows_sample(db: Session, batch: CaseImportBatch) -> int:
    """Filas válidas del lote cuya fecha de referencia es la toma de muestra. Un lote validado las cuenta en el
    staging; uno importado, en sus casos (los de muestra no tienen `symptoms_on`)."""
    if batch.status == "validado":
        providers = providers_of(batch.mapping_json)
        return sum(1 for row in _rows(db, batch.id) if row.status == VALID and reference_source_of(row, providers) == SOURCE_SAMPLE)
    return db.scalar(
        select(func.count()).select_from(ConfirmedCase).where(ConfirmedCase.batch_id == batch.id, ConfirmedCase.symptoms_on.is_(None))
    ) or 0


def _batch_out(db: Session, batch: CaseImportBatch) -> dict:
    return {
        "id": batch.id, "code": batch.code, "file_name": batch.file_name, "file_sha256": batch.file_sha256,
        "status": batch.status, "rows_read": batch.rows_read, "rows_valid": batch.rows_valid,
        "rows_error": batch.rows_error, "rows_duplicate": batch.rows_duplicate,
        "sheet": batch.sheet_name, "reference_date_source": batch.reference_date_source,
        "rows_sample": _rows_sample(db, batch),
        "ignored_columns": batch.ignored_columns,
        "created_at": as_utc(batch.created_at),
        "finished_at": as_utc(batch.finished_at) if batch.finished_at else None,
        "deleted_at": as_utc(batch.deleted_at) if batch.deleted_at else None,
        "deleted_cases": batch.deleted_cases,
    }


def _counts(batch: CaseImportBatch) -> dict:
    return {
        "rows_read": batch.rows_read, "rows_valid": batch.rows_valid,
        "rows_error": batch.rows_error, "rows_duplicate": batch.rows_duplicate,
    }


def _names(db: Session) -> dict[int, str]:
    return dict(db.execute(select(Neighborhood.id, Neighborhood.name)).all())


def _rows(db: Session, batch_id: int) -> list[CaseImportRow]:
    return list(db.scalars(select(CaseImportRow).where(CaseImportRow.batch_id == batch_id).order_by(CaseImportRow.source_row)).all())


def _payload(db: Session, batch: CaseImportBatch, rows: list[CaseImportRow] | None) -> dict:
    """Respuesta de preview, mapeo, confirmación y estado. `rows` (primeras 200) sólo cuando se pasan."""
    out = {
        "batch": _batch_out(db, batch),
        "mapping": [dict(entry) for entry in batch.mapping_json],
        "counts": _counts(batch),
        # Sólo nombres de columnas reconocidas sin uso o no reconocidas: nunca se leen sus valores.
        "unused_columns": [entry["source"] for entry in batch.mapping_json if entry["status"] == ENTRY_IGNORED],
    }
    if rows is not None:
        names = _names(db)
        providers = providers_of(batch.mapping_json)
        out["rows"] = [row_view(row, providers, names) for row in rows[:PREVIEW_ROWS]]
    return out


def _load(db: Session, batch_id: int) -> CaseImportBatch:
    batch = db.get(CaseImportBatch, batch_id)
    if batch is None:
        raise HTTPException(status_code=404, detail="Lote no encontrado")
    return batch


def _confirmed_out(db: Session, batch: CaseImportBatch) -> dict:
    """Resultado de confirmar: el estado del lote más el año epidemiológico más reciente de sus casos activos."""
    out = _payload(db, batch, None)
    out["latest_epi_year"] = db.scalar(
        select(func.max(ConfirmedCase.epi_year)).where(ConfirmedCase.batch_id == batch.id, ConfirmedCase.status == "activo")
    )
    return out


def _set_counts(batch: CaseImportBatch, rows: list[CaseImportRow]) -> None:
    batch.rows_read = len(rows)
    batch.rows_valid = sum(1 for row in rows if row.status == VALID)
    batch.rows_error = sum(1 for row in rows if row.status == ERROR)
    batch.rows_duplicate = sum(1 for row in rows if row.status == DUPLICATE)


def _set_reference_source(batch: CaseImportBatch, valid: list) -> None:
    """Origen de la fecha de referencia del lote, según las filas válidas que devolvió `classify`."""
    sources = {facts["reference_source"] for _row, facts in valid}
    if sources == {SOURCE_FIS, SOURCE_SAMPLE}:
        batch.reference_date_source = REFERENCE_MIXED
    elif sources == {SOURCE_SAMPLE}:
        batch.reference_date_source = SOURCE_SAMPLE
    else:
        batch.reference_date_source = REFERENCE_FIS


# ---------------------------------------------------------------- preview

def _entry(column: int, source: str, target: str | None, status: str) -> dict:
    return {"column": column, "source": source, "target": target, "status": status}


def _initial_mapping(columns) -> list[dict]:
    """Primera columna de cada campo en uso; las demás del mismo campo quedan disponibles. Identidad, no leída."""
    entries, provided = [], set()
    for column in columns:
        if column.kind == CASE:
            status = AVAILABLE if column.name in provided else USED
            provided.add(column.name)
            entries.append(_entry(column.column, column.source, column.name, status))
        elif column.kind == IDENTITY:
            entries.append(_entry(column.column, column.source, None, "identidad"))
        else:
            entries.append(_entry(column.column, column.source, None, ENTRY_IGNORED))
    return entries


def _require_columns(providers: dict[str, int]) -> None:
    if not (("latitude" in providers and "longitude" in providers) or "coordinates" in providers):
        raise HTTPException(
            status_code=422,
            detail="El archivo no tiene columnas de coordenadas (latitud y longitud, o georreferencia combinada).",
        )
    if "street" not in providers and "address" not in providers:
        raise HTTPException(
            status_code=422,
            detail="El archivo no tiene columnas de domicilio (calle y número, o domicilio).",
        )
    if "symptoms_on" not in providers and "sampled_on" not in providers:
        raise HTTPException(status_code=422, detail="Falta la columna Fecha de inicio de síntomas (FIS) o Fecha de toma de muestra.")


def _next_code(db: Session, today) -> str:
    prefix = f"SISA-{today.isoformat()}-"
    suffixes = [code[len(prefix):] for code in db.scalars(select(CaseImportBatch.code).where(CaseImportBatch.code.like(f"{prefix}%")))]
    numbers = [int(suffix) for suffix in suffixes if suffix.isdigit()]
    return f"{prefix}{max(numbers, default=0) + 1:02d}"


def _purge_stale(db: Session) -> None:
    """Quita lotes sin importar con más de STALE_DAYS, con su staging. Nunca toca un lote importado: sus casos
    no dependen del staging, y los lotes validado o fallido no tienen casos (fallido se revierte completo)."""
    cutoff = utcnow() - timedelta(days=STALE_DAYS)
    stale = select(CaseImportBatch.id).where(CaseImportBatch.status.in_(STALE_STATUSES), CaseImportBatch.created_at < cutoff)
    db.execute(delete(CaseImportRow).where(CaseImportRow.batch_id.in_(stale)))
    db.execute(delete(CaseImportBatch).where(CaseImportBatch.id.in_(stale)))


def _create_batch(db: Session, admin: User, upload: UploadedFile) -> dict:
    sheets, sheet = read_sheets(upload.data, upload.sheet)
    if not sheet.rows:
        raise HTTPException(status_code=422, detail="El archivo no tiene filas de datos para importar.")
    mapping = _initial_mapping(sheet.columns)
    _require_columns(providers_of(mapping))
    fields = {column.column: column.name for column in sheet.columns if column.kind == CASE}
    today = situation.argentina_today()
    _purge_stale(db)
    batch = CaseImportBatch(
        code=_next_code(db, today), file_name=upload.name, file_sha256=hashlib.sha256(upload.data).hexdigest(),
        sheet_name=sheet.name, reference_date_source=REFERENCE_FIS,
        status="validado", rows_read=0, rows_valid=0, rows_error=0, rows_duplicate=0,
        ignored_columns=sorted({column.name for column in sheet.columns if column.kind == IDENTITY}),
        mapping_json=mapping, created_by=admin.id, created_at=utcnow(),
    )
    db.add(batch)
    db.flush()
    rows = [
        CaseImportRow(
            batch_id=batch.id, source_row=excel_row, status=VALID, reason=None,
            cells_json={str(column): normalize_cell(fields[column], value) for column, value in cells.items()},
        )
        for excel_row, cells in sheet.rows
    ]
    db.add_all(rows)
    db.flush()
    _set_reference_source(batch, classify(db, rows, providers_of(mapping), today, existing_keys(db)))
    _set_counts(batch, rows)
    db.commit()
    out = _payload(db, batch, rows)
    # Hojas del libro (sin valores) y la hoja usada: el selector de la pantalla reenvía el archivo con otra hoja.
    out["sheet"] = sheet.name
    out["sheets"] = [asdict(summary) for summary in sheets]
    return out


@router.post("/imports/preview", status_code=201)
async def preview_import(
    request: Request,
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    try:
        upload = await read_upload(request)
        return await run_in_threadpool(_create_batch, db, admin, upload)
    except ImportFileError as error:
        raise HTTPException(status_code=422, detail=str(error)) from None


# ---------------------------------------------------------------- plantilla, listado y estado

@router.get("/imports/template.xlsx")
def import_template(_: User = Depends(get_current_admin)):
    """Declarada antes de `/imports/{batch_id}`: si no, la ruta con parámetro la capturaría."""
    return Response(
        content=build_template(),
        media_type=XLSX_MIME,
        headers={"Content-Disposition": f"attachment; filename={TEMPLATE_NAME}", "Cache-Control": "no-store"},
    )


@router.get("/imports")
def list_imports(db: Session = Depends(get_db), _: User = Depends(get_current_admin)):
    batches = db.scalars(
        select(CaseImportBatch).order_by(CaseImportBatch.created_at.desc(), CaseImportBatch.id.desc()).limit(LIST_LIMIT)
    ).all()
    return {"items": [_batch_out(db, batch) for batch in batches]}


@router.get("/imports/{batch_id}")
def get_import(batch_id: int, db: Session = Depends(get_db), _: User = Depends(get_current_admin)):
    batch = _load(db, batch_id)
    out = _payload(db, batch, None)
    # La importación es síncrona: el progreso sólo pasa de 0 a total al terminar.
    total = batch.rows_read
    out["progress"] = {"total": total, "processed": total if batch.status in ("importado", "fallido") else 0}
    return out


# ---------------------------------------------------------------- mapeo

def _lock_validated(db: Session, batch: CaseImportBatch) -> None:
    """Toma escritura sobre el lote sólo si sigue `validado` y lo relee. Así el mapeo no cambia entre la comprobación
    y el guardado, y una confirmación en paralelo (que reclama el mismo lote) no queda a medio camino: 409."""
    locked = db.execute(
        update(CaseImportBatch)
        .where(CaseImportBatch.id == batch.id, CaseImportBatch.status == "validado")
        .values(status="validado")
    ).rowcount
    if not locked:
        db.rollback()
        raise HTTPException(status_code=409, detail="Sólo se corrige el mapeo de un lote validado")
    db.refresh(batch)


@router.patch("/imports/{batch_id}/mapping")
def update_mapping(
    batch_id: int,
    payload: ImportMappingUpdate,
    db: Session = Depends(get_db),
    _: User = Depends(get_current_admin),
):
    batch = _load(db, batch_id)
    _lock_validated(db, batch)
    if payload.column is not None:
        entry = next((item for item in batch.mapping_json if item["column"] == payload.column), None)
        if entry is None:
            raise HTTPException(status_code=422, detail="La columna indicada no existe en el archivo")
        if entry["status"] == ENTRY_IDENTITY:
            raise HTTPException(status_code=422, detail="Una columna de identidad no se lee ni puede asignarse a un campo del caso")
        if entry["target"] != payload.target:
            raise HTTPException(status_code=422, detail="La columna elegida no tiene valores para ese campo")
    mapping = [dict(entry) for entry in batch.mapping_json]
    for entry in mapping:
        if entry["target"] == payload.target and entry["status"] in (USED, AVAILABLE):
            entry["status"] = USED if entry["column"] == payload.column else AVAILABLE
    batch.mapping_json = mapping
    rows = _rows(db, batch.id)
    _set_reference_source(batch, classify(db, rows, providers_of(mapping), situation.argentina_today(), existing_keys(db)))
    _set_counts(batch, rows)
    db.commit()
    return _payload(db, batch, rows)


# ---------------------------------------------------------------- confirmación

def _import_rows(db: Session, batch: CaseImportBatch, admin: User) -> dict:
    rows = _rows(db, batch.id)
    valid = classify(db, rows, providers_of(batch.mapping_json), situation.argentina_today(), existing_keys(db))
    now = utcnow()
    for _row, facts in valid:
        db.add(ConfirmedCase(
            latitude=facts["latitude"], longitude=facts["longitude"], address=facts["address"],
            neighborhood_id=facts["neighborhood_id"], confirmed_on=facts["confirmed_on"], symptoms_on=facts["symptoms_on"],
            notified_on=None, epi_year=facts["epi_year"], epi_week=facts["epi_week"], classification="confirmado",
            origin="excel_sisa", batch_id=batch.id, source_row=_row.source_row, status="activo", is_fictitious=False,
            created_by=admin.id, created_at=now, updated_at=now,
        ))
    _set_counts(batch, rows)
    _set_reference_source(batch, valid)
    batch.status = "importado"
    batch.finished_at = now
    # La auditoría guarda sólo el código del lote y los conteos: nunca valores de los casos.
    db.add(ConfirmedCaseAudit(
        case_id=None,
        actor_id=admin.id,
        action="import",
        changes_json=json.dumps({
            "batch_code": batch.code, "rows_read": batch.rows_read, "rows_inserted": len(valid),
            "rows_error": batch.rows_error, "rows_duplicate": batch.rows_duplicate,
        }, ensure_ascii=False),
    ))
    # Las válidas ya son casos: salen del staging. Error y duplicadas se conservan para errors.csv; sólo tienen
    # celdas normalizadas (los valores no válidos quedan como null con su motivo).
    # Antes del borrado: las filas que la revalidación pasó a duplicada deben quedar actualizadas en la base.
    db.flush()
    db.execute(delete(CaseImportRow).where(CaseImportRow.batch_id == batch.id, CaseImportRow.status == VALID))
    db.commit()
    # Misma respuesta que una reconfirmación: el resultado es el lote y sus conteos, sin filas.
    return _confirmed_out(db, batch)


@router.post("/imports/{batch_id}/confirm")
def confirm_import(batch_id: int, db: Session = Depends(get_db), admin: User = Depends(get_current_admin)):
    batch = _load(db, batch_id)
    if batch.status == "importado":
        # Idempotente: reconfirmar un lote ya importado devuelve el mismo resultado sin crear casos.
        return _confirmed_out(db, batch)
    # Reclamo (validado → importando) y importación en una sola transacción: el bloqueo de escritura del reclamo deja
    # fuera un PATCH de mapeo o una confirmación del mismo lote, y la revalidación de duplicadas ve la base ya bloqueada.
    # Dos lotes distintos con el mismo punto en paralelo sobre PostgreSQL no se serializan: ver limitaciones.md.
    claimed = db.execute(
        update(CaseImportBatch)
        .where(CaseImportBatch.id == batch_id, CaseImportBatch.status == "validado")
        .values(status="importando")
    ).rowcount
    if not claimed:
        db.rollback()
        db.refresh(batch)
        if batch.status == "importado":
            return _confirmed_out(db, batch)
        detail = "La importación ya está en curso" if batch.status == "importando" else "El lote falló: subí el archivo nuevamente"
        raise HTTPException(status_code=409, detail=detail)
    try:
        return _import_rows(db, batch, admin)
    except Exception:
        db.rollback()
        db.execute(update(CaseImportBatch).where(CaseImportBatch.id == batch_id).values(status="fallido", finished_at=utcnow()))
        db.commit()
        raise HTTPException(
            status_code=500,
            detail="La importación falló y no se guardó ningún caso. Subí el archivo nuevamente.",
        ) from None


# ---------------------------------------------------------------- borrado de una carga

def _imported_batch(db: Session, batch_id: int) -> CaseImportBatch:
    batch = _load(db, batch_id)
    if batch.status != "importado":
        raise HTTPException(status_code=409, detail=DELETE_ONLY_IMPORTED)
    return batch


def _epi(year: int | None, week: int | None) -> dict | None:
    return None if year is None else {"epi_year": year, "epi_week": week}


@router.get("/imports/{batch_id}/withdrawal")
def withdrawal_summary(batch_id: int, db: Session = Depends(get_db), _: User = Depends(get_current_admin)):
    """Resumen previo al borrado: qué se retiraría. Sólo cuenta casos activos del lote."""
    batch = _imported_batch(db, batch_id)
    active = (ConfirmedCase.batch_id == batch.id, ConfirmedCase.status == "activo")
    edited = db.scalar(
        select(func.count(func.distinct(ConfirmedCaseAudit.case_id)))
        .join(ConfirmedCase, ConfirmedCase.id == ConfirmedCaseAudit.case_id)
        .where(*active, ConfirmedCaseAudit.action == "update")
    )
    # (año, semana) se ordena como par: el mínimo y el máximo son los de la primera y la última SE.
    first = db.execute(select(ConfirmedCase.epi_year, ConfirmedCase.epi_week).where(*active)
                       .order_by(ConfirmedCase.epi_year, ConfirmedCase.epi_week).limit(1)).first()
    last = db.execute(select(ConfirmedCase.epi_year, ConfirmedCase.epi_week).where(*active)
                      .order_by(ConfirmedCase.epi_year.desc(), ConfirmedCase.epi_week.desc()).limit(1)).first()
    return {
        "batch_id": batch.id, "file_name": batch.file_name, "created_at": as_utc(batch.created_at),
        "active_cases": db.scalar(select(func.count()).select_from(ConfirmedCase).where(*active)),
        "edited_cases": edited,
        "first_epi": _epi(*first) if first else None,
        "last_epi": _epi(*last) if last else None,
    }


def _lock_imported(db: Session, batch: CaseImportBatch) -> None:
    """Como `_lock_validated`, para `importado`: dos borrados en paralelo no retiran ni auditan dos veces (el segundo: 409)."""
    locked = db.execute(
        update(CaseImportBatch)
        .where(CaseImportBatch.id == batch.id, CaseImportBatch.status == "importado")
        .values(status="importado")
    ).rowcount
    if not locked:
        db.rollback()
        raise HTTPException(status_code=409, detail=DELETE_ONLY_IMPORTED)
    db.refresh(batch)


@router.delete("/imports/{batch_id}")
def delete_import(batch_id: int, db: Session = Depends(get_db), admin: User = Depends(get_current_admin)):
    """Retira los casos activos del lote (con auditoría `withdraw`) y lo marca `borrado`, todo en una transacción."""
    batch = _imported_batch(db, batch_id)
    _lock_imported(db, batch)
    try:
        now = utcnow()
        case_ids = list(db.scalars(
            select(ConfirmedCase.id).where(ConfirmedCase.batch_id == batch.id, ConfirmedCase.status == "activo").order_by(ConfirmedCase.id)
        ).all())
        if case_ids:
            db.execute(update(ConfirmedCase).where(ConfirmedCase.id.in_(case_ids)).values(status="retirado", updated_at=now))
            changes = json.dumps({"status": {"from": "activo", "to": "retirado"}, "batch": batch.code}, ensure_ascii=False)
            db.add_all(
                ConfirmedCaseAudit(case_id=case_id, actor_id=admin.id, action="withdraw", changes_json=changes, created_at=now)
                for case_id in case_ids
            )
        batch.status = "borrado"
        batch.deleted_at, batch.deleted_by, batch.deleted_cases = now, admin.id, len(case_ids)
        db.commit()
    except Exception:
        db.rollback()
        raise HTTPException(status_code=500, detail="No se pudo borrar la carga y no se cambió ningún caso.") from None
    db.refresh(batch)
    return _batch_out(db, batch)


# ---------------------------------------------------------------- reporte de errores

@router.get("/imports/{batch_id}/errors.csv")
def errors_csv(batch_id: int, db: Session = Depends(get_db), _: User = Depends(get_current_admin)):
    batch = _load(db, batch_id)
    providers = providers_of(batch.mapping_json)
    rows = db.scalars(
        select(CaseImportRow)
        .where(CaseImportRow.batch_id == batch.id, CaseImportRow.status.in_((ERROR, DUPLICATE)))
        .order_by(CaseImportRow.source_row)
    ).all()
    stream = io.StringIO()
    writer = csv.writer(stream)
    writer.writerow(CSV_HEADERS)
    for row in rows:
        view = row_view(row, providers, {})
        writer.writerow([safe_cell(value) for value in (
            row.source_row, row.status, row.reason, view["latitude"], view["longitude"], view["address"], view["symptoms_on"],
            view["reference_date"] if view["reference_source"] == SOURCE_SAMPLE else None, view["reference_source"],
        )])
    return Response(
        content=stream.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f"attachment; filename=sigard-importacion-{batch.code}-errores.csv", "Cache-Control": "no-store"},
    )
