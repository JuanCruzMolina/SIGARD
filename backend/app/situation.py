"""Situación actual (administración). Iteración 0: capa de barrios; casos y clima llegan en la Iteración A."""

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from .database import get_db
from .geo_utils import geojson_column, parse_geojson
from .models import Neighborhood, User
from .security import get_current_admin


router = APIRouter(prefix="/api/v1/admin/situation", tags=["situación actual"])


@router.get("/neighborhoods")
def list_neighborhoods(db: Session = Depends(get_db), _: User = Depends(get_current_admin)):
    rows = db.execute(
        select(Neighborhood, geojson_column(db)).order_by(Neighborhood.name, Neighborhood.code)
    ).all()
    items = [
        {"id": neighborhood.id, "code": neighborhood.code, "name": neighborhood.name, "review_status": neighborhood.review_status}
        for neighborhood, _geometry in rows
    ]
    return {
        "items": items,
        "geojson": {
            "type": "FeatureCollection",
            "features": [
                {"type": "Feature", "properties": item, "geometry": parse_geojson(geometry)}
                for item, (_neighborhood, geometry) in zip(items, rows)
            ],
        },
    }
