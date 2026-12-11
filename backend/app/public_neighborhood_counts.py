"""Mapa público por barrio: sirve las fotos que publicó el admin, por bloque de 4 SE.

Habilitado sólo con `SIGARD_PUBLIC_NEIGHBORHOOD_COUNTS=on`; apagado responde 404 antes de validar parámetros y sin abrir
la base. Lee sólo `neighborhood_publications`: nunca consulta casos, no devuelve coordenadas, ids internos ni quién
publicó. `Cache-Control: no-cache` para que despublicar tenga efecto inmediato.
"""

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy.orm import Session

from .database import get_db
from .neighborhood_counts import block_query, public_payload


router = APIRouter(prefix="/api/v1/public", tags=["información pública"])
CACHE_CONTROL = "no-cache"
DISABLED = "La vista de conteos por barrio no está habilitada"


def require_enabled(request: Request) -> None:
    """Va primero en la ruta: con la publicación apagada responde 404 antes de validar parámetros."""
    if not request.app.state.public_neighborhood_counts["enabled"]:
        raise HTTPException(status_code=404, detail=DISABLED)


@router.get("/neighborhood-counts", dependencies=[Depends(require_enabled)])
def get_neighborhood_counts(
    response: Response,
    query: tuple[int, int] | None = Depends(block_query),
    db: Session = Depends(get_db),
):
    payload = public_payload(db, query)
    response.headers["Cache-Control"] = CACHE_CONTROL
    return payload
