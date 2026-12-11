"""Idempotent seeding of public reference data in `alerts_local.py` (`npm run dev`).

Verifies in a fresh isolated Python process (matching how `npm run dev` launches
`alerts_local.py`) that the unified local administrative API populates both the
5 published prevention sections and the 296 public DGEyC 2025 neighborhoods on
startup, that repeated runs preserve existing administrator edits, and that the
neighborhood map publication is "on" regardless of the environment.
"""

import json
import os
from pathlib import Path
import subprocess
import sys

BACKEND = Path(__file__).resolve().parents[1]


def test_alerts_local_seeds_prevention_and_barrios_idempotently(tmp_path):
    db_path = (tmp_path / "alerts-seed-test.sqlite3").resolve()
    script = f"""
import json
from pathlib import Path
import sys

sys.path.insert(0, {str(BACKEND)!r})
from sqlalchemy import func, select
from app import alerts_local
from app.models import Neighborhood, PreventionSection

db_path = Path({str(db_path)!r})
app = alerts_local.build_app(db_path)
publication_enabled = app.state.public_neighborhood_counts["enabled"]
try:
    alerts_local.seed_public_reference_data(app)
    with app.state.SessionLocal() as db:
        sections = db.scalars(select(PreventionSection)).all()
        first_sections = len(sections)
        all_published = all(s.status == "published" for s in sections)
        first_barrios = db.scalar(select(func.count(Neighborhood.id)))
        edited_slug = sections[0].slug
        sections[0].title = "Título editado por administración local"
        db.commit()

    alerts_local.seed_public_reference_data(app)
    with app.state.SessionLocal() as db:
        second_sections = db.scalar(select(func.count(PreventionSection.id)))
        second_barrios = db.scalar(select(func.count(Neighborhood.id)))
        preserved = db.scalar(
            select(PreventionSection.title).where(PreventionSection.slug == edited_slug)
        )
finally:
    app.state.engine.dispose()

print(json.dumps({{
    "first_sections": first_sections,
    "all_published": all_published,
    "first_barrios": first_barrios,
    "second_sections": second_sections,
    "second_barrios": second_barrios,
    "preserved": preserved,
    "publication_enabled": publication_enabled,
}}))
"""
    result = subprocess.run(
        [sys.executable, "-I", "-B", "-c", script],
        capture_output=True,
        text=True,
        check=True,
        cwd=str(BACKEND.parent),
        # El arranque local fija la publicación del mapa por barrio en "on" sin leer el entorno.
        env={**os.environ, "SIGARD_PUBLIC_NEIGHBORHOOD_COUNTS": "off"},
        creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
    )
    data = json.loads(result.stdout.strip().splitlines()[-1])
    assert data == {
        "first_sections": 5,
        "all_published": True,
        "first_barrios": 296,
        "second_sections": 5,
        "second_barrios": 296,
        "preserved": "Título editado por administración local",
        "publication_enabled": True,
    }
