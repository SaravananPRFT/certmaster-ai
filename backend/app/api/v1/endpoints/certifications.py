"""Authenticated user certification requests."""
import json
from pydantic import BaseModel, Field
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.deps import get_current_user
from app.models.db_models import CertificationCatalogRow, CertificationSourceRow, RequestedCertificationRow, User
from app.services.certifications import (
    normalize_certification_text,
    register_certification_input,
    resolve_certification_input,
    run_certification_lifecycle,
)

router = APIRouter(prefix="/certifications", tags=["certifications"])


class CertificationRequest(BaseModel):
    input_text: str = Field(min_length=2, max_length=255)
    exam_code: str | None = Field(default=None, max_length=40)


def _serialize(
    row: RequestedCertificationRow,
    catalog: CertificationCatalogRow | None = None,
    sources: list[CertificationSourceRow] | None = None,
) -> dict:
    return {
        "id": row.id,
        "input_text": row.input_text,
        "resolved_code": row.resolved_code,
        "status": row.status,
        "candidate_codes": json.loads(row.candidate_codes_json),
        "created_at": row.created_at.isoformat(),
        "lifecycle_status": catalog.lifecycle_status if catalog else row.status,
        "lifecycle_error": catalog.lifecycle_error if catalog else None,
        "metadata_source_url": catalog.metadata_source_url if catalog else None,
        "source_count": catalog.source_count if catalog else 0,
        "indexed_chunks": catalog.indexed_chunks if catalog else 0,
        "sources": [
            {"url": source.url, "title": source.title, "status": source.status, "error": source.error}
            for source in (sources or [])
        ],
    }


@router.get("/")
async def list_user_certifications(
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    result = await db.execute(
        select(RequestedCertificationRow, CertificationCatalogRow)
        .outerjoin(
            CertificationCatalogRow,
            RequestedCertificationRow.resolved_code == CertificationCatalogRow.code,
        )
        .where(RequestedCertificationRow.user_id == user.id)
        .order_by(RequestedCertificationRow.created_at.desc())
    )
    items = []
    for request, catalog in result.all():
        source_result = await db.execute(
            select(CertificationSourceRow).where(CertificationSourceRow.code == request.resolved_code)
        ) if request.resolved_code else None
        sources = source_result.scalars().all() if source_result else []
        items.append(_serialize(request, catalog, sources))
    return items


@router.post("/", status_code=201)
async def add_user_certification(
    body: CertificationRequest,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    input_text = body.input_text.strip()
    if not input_text:
        raise HTTPException(status_code=422, detail="Certification input cannot be blank")

    # If the user provided an explicit exam code, normalise and use it directly
    explicit_code = (body.exam_code or "").strip().upper() or None

    normalized_input = normalize_certification_text(input_text)
    existing = await db.execute(
        select(RequestedCertificationRow).where(
            RequestedCertificationRow.user_id == user.id,
            RequestedCertificationRow.normalized_input == normalized_input,
        )
    )
    row = existing.scalar_one_or_none()

    try:
        resolved_input = await resolve_certification_input(input_text)
        catalog = await register_certification_input(db, resolved_input, explicit_code=explicit_code)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc

    if row is None:
        existing_match = await db.execute(
            select(RequestedCertificationRow).where(
                RequestedCertificationRow.user_id == user.id,
                RequestedCertificationRow.resolved_code == catalog.code,
            )
        )
        row = existing_match.scalar_one_or_none()
    if row is None:
        row = RequestedCertificationRow(
            user_id=user.id,
            input_text=input_text,
            normalized_input=normalized_input,
            resolved_code=catalog.code,
            status="matched",
            candidate_codes_json=json.dumps([catalog.code]),
        )
        db.add(row)
    else:
        row.input_text = input_text
        row.resolved_code = catalog.code
        row.status = "matched"
        row.candidate_codes_json = json.dumps([catalog.code])
    await db.commit()
    await db.refresh(row)
    if catalog.lifecycle_status not in {
        "ready", "queued", "discovering_sources", "ingesting_sources"
    }:
        catalog.lifecycle_status = "queued"
        catalog.lifecycle_error = None
        row.status = "matched"
        await db.commit()
        background_tasks.add_task(run_certification_lifecycle, catalog.code)
    elif catalog.lifecycle_status != "ready":
        row.status = "matched"
    await db.commit()
    return _serialize(row, catalog)


@router.get("/{code}/status")
async def get_certification_status(
    code: str,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    result = await db.execute(
        select(CertificationCatalogRow).where(CertificationCatalogRow.code == code.upper())
    )
    catalog = result.scalar_one_or_none()
    if catalog is None:
        raise HTTPException(status_code=404, detail="Certification not found")
    ownership = await db.execute(
        select(RequestedCertificationRow.id).where(
            RequestedCertificationRow.user_id == user.id,
            RequestedCertificationRow.resolved_code == catalog.code,
        )
    )
    if ownership.scalar_one_or_none() is None and user.role != "admin":
        raise HTTPException(status_code=404, detail="Certification not found")
    source_result = await db.execute(
        select(CertificationSourceRow).where(CertificationSourceRow.code == catalog.code)
    )
    return {
        "code": catalog.code,
        "name": catalog.name,
        "provider": catalog.provider,
        "lifecycle_status": catalog.lifecycle_status,
        "lifecycle_error": catalog.lifecycle_error,
        "metadata_source_url": catalog.metadata_source_url,
        "source_count": catalog.source_count,
        "indexed_chunks": catalog.indexed_chunks,
        "session_ready": catalog.lifecycle_status == "ready",
        "sources": [
            {"url": source.url, "title": source.title, "status": source.status, "error": source.error}
            for source in source_result.scalars().all()
        ],
    }


@router.post("/{code}/retry", status_code=202)
async def retry_certification_lifecycle(
    code: str,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    if user.role != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")
    catalog = await db.get(CertificationCatalogRow, code.upper())
    if catalog is None:
        raise HTTPException(status_code=404, detail="Certification not found")
    if catalog.lifecycle_status == "ready":
        return {"code": catalog.code, "lifecycle_status": "ready", "message": "Already indexed"}
    if catalog.lifecycle_status in {
        "queued", "discovering_sources", "ingesting_sources"
    }:
        return {"code": catalog.code, "lifecycle_status": catalog.lifecycle_status}
    if catalog.lifecycle_status == "provider_unsupported":
        manual_sources = await db.execute(
            select(CertificationSourceRow).where(
                CertificationSourceRow.code == catalog.code,
                CertificationSourceRow.source_type.in_(["manual_url", "uploaded_file"]),
            )
        )
        if not manual_sources.scalars().first():
            raise HTTPException(
                status_code=409,
                detail="No source connector is configured for this certification provider. Add manual sources via Admin → Manage Sources first.",
            )
    catalog.lifecycle_status = "queued"
    catalog.lifecycle_error = None
    await db.commit()
    background_tasks.add_task(run_certification_lifecycle, catalog.code)
    return {"code": catalog.code, "lifecycle_status": "queued"}


@router.delete("/{request_id}", status_code=204)
async def delete_user_certification(
    request_id: str,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    result = await db.execute(
        select(RequestedCertificationRow).where(
            RequestedCertificationRow.id == request_id,
            RequestedCertificationRow.user_id == user.id,
        )
    )
    row = result.scalar_one_or_none()
    if row is None:
        raise HTTPException(status_code=404, detail="Certification request not found")
    await db.delete(row)
    await db.commit()
