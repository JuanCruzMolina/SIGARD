"""Delimitación pública de barrios: límites aproximados, sin casos, conteos ni coordenadas de casos."""

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from .database import get_db
from .geo_utils import geojson_column, parse_geojson
from .models import Neighborhood


router = APIRouter(prefix="/api/v1/public", tags=["información pública"])
CACHE_CONTROL = "public, max-age=300"
NOTICE = "Límites aproximados; no oficiales."


@router.get("/neighborhoods")
def get_neighborhoods(response: Response, db: Session = Depends(get_db)):
    rows = db.execute(select(Neighborhood, geojson_column(db)).order_by(Neighborhood.code)).all()
    if not rows:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No hay delimitación de barrios cargada",
        )
    response.headers["Cache-Control"] = CACHE_CONTROL
    first = rows[0][0]
    return {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "properties": {"code": neighborhood.code, "name": neighborhood.name, "review_status": neighborhood.review_status},
                "geometry": parse_geojson(geometry),
            }
            for neighborhood, geometry in rows
        ],
        "metadata": {"source": first.source, "notice": NOTICE, "source_version": first.source_version},
    }
