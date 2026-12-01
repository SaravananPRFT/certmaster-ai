"""
HITL Course Request endpoints: user submission and admin review.
"""
import json
import logging
from typing import Optional

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from pydantic import BaseModel, field_validator
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.deps import get_current_user
from app.models.db_models import (
    CertificationCatalogRow,
    CertificationSourceRow,
    PendingDocumentRequestRow,
    User,
)
from app.services.certifications import run_certification_lifecycle

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/courses", tags=["courses"])


def _require_admin(user: User) -> None:
    if user.role != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")


class CourseRequestBody(BaseModel):
    exam_code: str
    exam_title: str
    source_urls: list[str]
    raw_notes: Optional[str] = None

    @field_validator("exam_code")
    @classmethod
    def exam_code_nonempty(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("exam_code must not be blank")
        return v.strip().upper()

    @field_validator("source_urls")
    @classmethod
    def urls_valid(cls, v: list[str]) -> list[str]:
        if not v:
            raise ValueError("source_urls must contain at least one URL")
        for url in v:
            if not url.strip().startswith(("http://", "https://")):
                raise ValueError(f"Invalid URL (must start with http/https): {url}")
        return [u.strip() for u in v]


class ReviewBody(BaseModel):
    action: str  # "approve" | "reject"
    admin_notes: Optional[str] = None

    @field_validator("action")
    @classmethod
    def action_valid(cls, v: str) -> str:
        if v not in ("approve", "reject"):
            raise ValueError("action must be 'approve' or 'reject'")
        return v


# ---------------------------------------------------------------------------
# User endpoints
# ---------------------------------------------------------------------------

@router.post("/request", status_code=201)
async def submit_course_request(
    body: CourseRequestBody,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    row = PendingDocumentRequestRow(
        user_id=user.id,
        exam_code=body.exam_code,
        exam_title=body.exam_title,
        source_urls=json.dumps(body.source_urls),
        raw_notes=body.raw_notes,
        status="pending",
    )
    db.add(row)
    await db.commit()
    await db.refresh(row)
    return {
        "id": row.id,
        "exam_code": row.exam_code,
        "exam_title": row.exam_title,
        "status": row.status,
        "created_at": row.created_at.isoformat(),
    }


@router.get("/my-requests")
async def my_requests(
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    result = await db.execute(
        select(PendingDocumentRequestRow)
        .where(PendingDocumentRequestRow.user_id == user.id)
        .order_by(PendingDocumentRequestRow.created_at.desc())
    )
    rows = result.scalars().all()
    return [_serialize_request(r) for r in rows]


# ---------------------------------------------------------------------------
# Admin endpoints
# ---------------------------------------------------------------------------

@router.get("/pending")
async def list_course_requests(
    status: Optional[str] = None,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    _require_admin(user)
    query = select(PendingDocumentRequestRow, User).join(
        User, PendingDocumentRequestRow.user_id == User.id
    )
    if status:
        query = query.where(PendingDocumentRequestRow.status == status)
    query = query.order_by(PendingDocumentRequestRow.created_at.desc())
    result = await db.execute(query)
    rows = result.all()
    return [
        {**_serialize_request(req), "user_email": u.email, "user_name": u.name}
        for req, u in rows
    ]


@router.post("/{request_id}/review")
async def review_course_request(
    request_id: int,
    body: ReviewBody,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    _require_admin(user)

    row = await db.get(PendingDocumentRequestRow, request_id)
    if not row:
        raise HTTPException(status_code=404, detail="Course request not found")
    if row.status != "pending":
        raise HTTPException(status_code=409, detail=f"Request already {row.status}")

    if body.action == "reject":
        row.status = "rejected"
        row.admin_notes = body.admin_notes
        await db.commit()
        return _serialize_request(row)

    # --- Approve ---
    row.status = "approved"
    row.admin_notes = body.admin_notes

    exam_code = row.exam_code
    exam_title = row.exam_title
    urls: list[str] = json.loads(row.source_urls)

    # Upsert catalog entry
    existing = await db.scalar(
        select(CertificationCatalogRow).where(CertificationCatalogRow.code == exam_code)
    )
    if not existing:
        db.add(
            CertificationCatalogRow(
                code=exam_code,
                name=exam_title,
                provider="user-submitted",
                blueprint_json="{}",
                lifecycle_status="queued",
            )
        )
        await db.flush()

    # Seed pre-discovered source URLs
    for url in urls:
        existing_src = await db.scalar(
            select(CertificationSourceRow).where(
                CertificationSourceRow.code == exam_code,
                CertificationSourceRow.url == url,
            )
        )
        if not existing_src:
            db.add(CertificationSourceRow(code=exam_code, url=url, status="discovered"))

    await db.commit()

    background_tasks.add_task(run_certification_lifecycle, exam_code)
    logger.info("Approved course request %s — lifecycle queued for %s", request_id, exam_code)

    return _serialize_request(row)


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _serialize_request(row: PendingDocumentRequestRow) -> dict:
    return {
        "id": row.id,
        "exam_code": row.exam_code,
        "exam_title": row.exam_title,
        "source_urls": json.loads(row.source_urls),
        "raw_notes": row.raw_notes,
        "status": row.status,
        "admin_notes": row.admin_notes,
        "created_at": row.created_at.isoformat() if row.created_at else None,
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
    }
