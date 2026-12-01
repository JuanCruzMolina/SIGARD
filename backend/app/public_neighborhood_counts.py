"""Conteos públicos por barrio (Situación actual, Iteración D). Apagados por defecto: responden 404.

Sólo `SIGARD_PUBLIC_NEIGHBORHOOD_COUNTS=fixture` cambia la respuesta, y sirve conteos ficticios deterministas sobre
los barrios cargados. No lee casos, no devuelve coordenadas ni ids internos. Un modo real no está implementado: falta
la autorización del Ministerio de Salud, el umbral definitivo y la población mínima por barrio.
"""

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy.orm import Session

from .database import get_db
from .models import utcnow
from .neighborhood_counts import FLAG_FIXTURE, Period, neighborhood_period, neighborhood_rows, public_payload
from .situation_schemas import as_utc


router = APIRouter(prefix="/api/v1/public", tags=["información pública"])
CACHE_CONTROL = "public, max-age=300"
DISABLED = "La vista de conteos por barrio no está habilitada"
NO_NEIGHBORHOODS = "No hay barrios cargados para mostrar conteos"


def require_enabled(request: Request) -> None:
    """Va primero en la ruta: con el flag apagado responde 404 antes de validar el período."""
    if request.app.state.public_neighborhood_counts["mode"] != FLAG_FIXTURE:
        raise HTTPException(status_code=404, detail=DISABLED)


@router.get("/neighborhood-counts", dependencies=[Depends(require_enabled)])
def get_neighborhood_counts(
    request: Request,
    response: Response,
    period: Period = Depends(neighborhood_period),
    db: Session = Depends(get_db),
):
    if not neighborhood_rows(db):
        raise HTTPException(status_code=404, detail=NO_NEIGHBORHOODS)
    response.headers["Cache-Control"] = CACHE_CONTROL
    threshold = request.app.state.public_neighborhood_counts["min_count"]
    return public_payload(db, period, threshold, as_utc(utcnow()).isoformat())
