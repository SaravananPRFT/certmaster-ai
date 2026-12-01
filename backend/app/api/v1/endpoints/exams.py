import json
import re
from fastapi import APIRouter, HTTPException, Depends
from sqlalchemy import select, func
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.models.db_models import CertificationCatalogRow

router = APIRouter(prefix="/exams", tags=["exams"])


def _normalize_blueprint(code: str, blueprint: dict) -> dict:
    """Ensure every domain has a stable id and the exam_code is present."""
    domains = blueprint.get("domains", [])
    slug = re.sub(r"[^a-z0-9]", "_", code.lower())
    for i, domain in enumerate(domains):
        if not domain.get("id"):
            domain["id"] = f"{slug}_{i}"
    return {"exam_code": code, **blueprint}


@router.get("/")
async def list_exams(db: AsyncSession = Depends(get_db)):
    result = await db.execute(
        select(CertificationCatalogRow)
        .where(CertificationCatalogRow.lifecycle_status == "ready")
        .order_by(CertificationCatalogRow.code)
    )
    return [
        _normalize_blueprint(row.code, json.loads(row.blueprint_json))
        for row in result.scalars().all()
    ]


@router.get("/{exam_code}/blueprint")
async def get_blueprint(exam_code: str, db: AsyncSession = Depends(get_db)):
    result = await db.execute(
        select(CertificationCatalogRow).where(
            func.upper(CertificationCatalogRow.code) == exam_code.upper()
        )
    )
    row = result.scalar_one_or_none()
    if row is None:
        raise HTTPException(status_code=404, detail=f"Exam {exam_code} not found")
    if row.lifecycle_status != "ready":
        raise HTTPException(
            status_code=409,
            detail={
                "message": "Certification is not ready for practice",
                "lifecycle_status": row.lifecycle_status,
                "reason": row.lifecycle_error,
            },
        )
    return _normalize_blueprint(row.code, json.loads(row.blueprint_json))
