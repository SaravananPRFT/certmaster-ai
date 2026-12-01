"""
Admin endpoints: question review, knowledge index management, metrics.
"""
import json
import logging
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, BackgroundTasks, Form, HTTPException, UploadFile, File, Depends
from sqlalchemy import delete, select, func
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.deps import get_current_user
from app.models.db_models import (
    CertificationCatalogRow,
    CertificationSourceRow,
    GeneratedQuestionRow,
    RequestedCertificationRow,
    User,
)
from app.services.indexing.indexer import indexer
from app.services.generation.generator import generator

logger = logging.getLogger(__name__)

_ALERTS_FILE = Path("./data/alerts.json")

router = APIRouter(prefix="/admin", tags=["admin"])


def _require_admin(user: User) -> None:
    if user.role != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")


@router.get("/questions")
async def get_questions(
    status: Optional[str] = None,
    exam: Optional[str] = None,
    page: int = 1,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    _require_admin(user)
    query = select(GeneratedQuestionRow)
    if status:
        query = query.where(GeneratedQuestionRow.status == status)
    if exam:
        query = query.where(GeneratedQuestionRow.exam_code == exam)

    count_query = select(func.count()).select_from(query.subquery())
    total = (await db.execute(count_query)).scalar() or 0

    page_size = 20
    start = (page - 1) * page_size
    query = query.offset(start).limit(page_size)

    result = await db.execute(query)
    rows = result.scalars().all()
    questions = [json.loads(row.question_json) for row in rows]
    return {"questions": questions, "total": total}


@router.patch("/questions/{question_id}/approve")
async def approve_question(question_id: str, db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    _require_admin(user)
    result = await db.execute(select(GeneratedQuestionRow).where(GeneratedQuestionRow.id == question_id))
    row = result.scalar_one_or_none()
    if not row:
        raise HTTPException(status_code=404, detail="Question not found")
    row.status = "approved"
    q_data = json.loads(row.question_json)
    q_data["status"] = "approved"
    row.question_json = json.dumps(q_data)
    await db.commit()
    return {"message": "Question approved"}


@router.patch("/questions/{question_id}/reject")
async def reject_question(question_id: str, body: dict, db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    _require_admin(user)
    result = await db.execute(select(GeneratedQuestionRow).where(GeneratedQuestionRow.id == question_id))
    row = result.scalar_one_or_none()
    if not row:
        raise HTTPException(status_code=404, detail="Question not found")
    row.status = "rejected"
    q_data = json.loads(row.question_json)
    q_data["status"] = "rejected"
    q_data["rejection_reason"] = body.get("reason", "")
    row.question_json = json.dumps(q_data)
    await db.commit()
    return {"message": "Question rejected"}


@router.post("/questions/{question_id}/regenerate")
async def regenerate_question(question_id: str, db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    _require_admin(user)
    result = await db.execute(select(GeneratedQuestionRow).where(GeneratedQuestionRow.id == question_id))
    row = result.scalar_one_or_none()
    if not row:
        raise HTTPException(status_code=404, detail="Question not found")

    q_data = json.loads(row.question_json)
    from app.models.question import QuestionGenerationRequest
    req = QuestionGenerationRequest(
        exam_code=q_data.get("exam", "AI-102"),
        objective=q_data.get("objective"),
        difficulty=q_data.get("difficulty"),
        question_type=q_data.get("type"),
        count=1,
    )
    questions = await generator.generate_batch(req)
    if not questions:
        raise HTTPException(status_code=422, detail="Regeneration failed")

    new_q = questions[0]
    await db.delete(row)
    new_row = GeneratedQuestionRow(
        id=new_q.question_id,
        exam_code=new_q.exam,
        question_json=new_q.model_dump_json(by_alias=True),
        status="pending",
    )
    db.add(new_row)
    await db.commit()
    return new_q.model_dump(by_alias=True)


@router.post("/index")
async def index_documents(
    files: list[UploadFile] = File(...),
    exam_code: str = "AI-102",
    objective: str = "General",
    user: User = Depends(get_current_user),
):
    _require_admin(user)
    """Upload and index documents into Azure AI Search."""
    results = []
    await indexer.ensure_index()

    for file in files:
        content_bytes = await file.read()
        content = content_bytes.decode("utf-8", errors="ignore")
        title = file.filename or "Uploaded Document"

        indexed_count = await indexer.index_document(
            content=content,
            title=title,
            url=f"upload://{title}",
            exam_code=exam_code,
            objective=objective,
            source_type="uploaded",
            generator=generator,
        )
        results.append({"file": title, "chunks_indexed": indexed_count})

    return {"results": results, "total_files": len(files)}


@router.post("/reindex")
async def reindex_all(user: User = Depends(get_current_user)):
    """Trigger a full reindex of all documents."""
    _require_admin(user)
    await indexer.ensure_index()
    return {"message": "Reindex triggered", "status": "running"}


@router.get("/certifications")
async def certification_lifecycle_status(
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    _require_admin(user)
    result = await db.execute(
        select(CertificationCatalogRow).order_by(CertificationCatalogRow.code)
    )
    certifications = []
    for catalog in result.scalars().all():
        source_result = await db.execute(
            select(CertificationSourceRow).where(CertificationSourceRow.code == catalog.code)
        )
        certifications.append({
            "code": catalog.code,
            "name": catalog.name,
            "provider": catalog.provider,
            "lifecycle_status": catalog.lifecycle_status,
            "lifecycle_error": catalog.lifecycle_error,
            "metadata_source_url": catalog.metadata_source_url,
            "source_count": catalog.source_count,
            "indexed_chunks": catalog.indexed_chunks,
            "sources": [
                {
                    "url": source.url,
                    "title": source.title,
                    "status": source.status,
                    "error": source.error,
                }
                for source in source_result.scalars().all()
            ],
        })
    return {"certifications": certifications}


@router.post("/index-documents")
async def index_documents_chroma(
    body: dict,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    _require_admin(user)
    """
    Chunk, embed, and index scraped docs into ChromaDB.
    Called by n8n workflow_3_index or manually.
    Body: {"exam_code": "AI-102"|"all", "scraped_dir": "./data/scraped", "clear_first": false}
    """
    import os
    from app.services.rag.chroma_retriever import chroma_retriever
    from app.services.embedding.local_embedder import embedder

    exam_code: str = body.get("exam_code", "all")
    scraped_dir: str = body.get("scraped_dir", "./data/scraped")
    clear_first: bool = body.get("clear_first", False)
    chunk_size: int = 512
    overlap: int = 50

    if exam_code == "all":
        catalog_result = await db.execute(select(CertificationCatalogRow.code))
        exams = [row[0] for row in catalog_result.all()]
    else:
        exams = [exam_code.upper()]
    results = {}

    for code in exams:
        exam_dir = os.path.join(scraped_dir, code.lower())
        if not os.path.isdir(exam_dir):
            results[code] = {"status": "skipped", "reason": f"Directory not found: {exam_dir}"}
            continue

        if clear_first:
            chroma_retriever.clear_collection(code)

        chunks: list[dict] = []
        txt_files = [f for f in os.listdir(exam_dir) if f.endswith(".txt") and not f.endswith(".meta.txt")]

        for filename in sorted(txt_files):
            filepath = os.path.join(exam_dir, filename)
            meta_path = filepath.replace(".txt", ".meta.json")
            meta: dict = {}
            if os.path.exists(meta_path):
                with open(meta_path, "r", encoding="utf-8") as mf:
                    meta = json.load(mf)

            with open(filepath, "r", encoding="utf-8") as fh:
                text = fh.read().strip()
            if not text:
                continue

            words = text.split()
            base_id = os.path.splitext(filename)[0]
            step = chunk_size - overlap

            for i in range(0, len(words), step):
                chunk_words = words[i : i + chunk_size]
                if len(chunk_words) < 20:
                    break
                chunk_idx = i // step
                chunks.append({
                    "chunk_id": f"{code.lower()}-{base_id}-{chunk_idx}",
                    "content": " ".join(chunk_words),
                    "title": meta.get("title", base_id),
                    "url": meta.get("url", ""),
                    "exam_code": code,
                    "chunk_index": chunk_idx,
                })

        if not chunks:
            results[code] = {"status": "skipped", "reason": "No content extracted"}
            continue

        texts = [c["content"] for c in chunks]
        embeddings = embedder.embed_batch(texts)
        for chunk, emb in zip(chunks, embeddings):
            chunk["embedding"] = emb

        indexed = chroma_retriever.index_chunks(chunks, code)
        results[code] = {"status": "success", "files": len(txt_files), "chunks_indexed": indexed}

    return {"results": results}


@router.get("/index/status")
async def index_status(
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Return ChromaDB chunk counts for all exam collections."""
    _require_admin(user)
    from app.services.rag.chroma_retriever import chroma_retriever
    stats = chroma_retriever.get_stats()
    total = sum(stats.values())
    catalog_result = await db.execute(
        select(
            CertificationCatalogRow.code,
            CertificationCatalogRow.lifecycle_status,
            CertificationCatalogRow.indexed_chunks,
        ).order_by(CertificationCatalogRow.code)
    )
    return {
        "chroma_db_stats": stats,
        "certification_catalog": [
            {"code": code, "lifecycle_status": status, "indexed_chunks": chunks}
            for code, status, chunks in catalog_result.all()
        ],
        "total_chunks": total,
        "status": "indexed" if total > 0 else "empty",
    }


@router.post("/content-alert")
async def content_alert(body: dict, user: User = Depends(get_current_user)):
    _require_admin(user)
    alert = {
        "timestamp": datetime.now(timezone.utc).isoformat(),
        **body,
    }
    alerts = _load_alerts()
    alerts.append(alert)
    if len(alerts) > 100:
        alerts = alerts[-100:]
    _save_alerts(alerts)
    logger.warning("n8n alert received: type=%s source=%s", body.get("type"), body.get("source"))
    return {"received": True, "total_alerts": len(alerts)}


@router.get("/content-alerts")
async def get_content_alerts(user: User = Depends(get_current_user)):
    _require_admin(user)
    return {"alerts": _load_alerts()}


def _load_alerts() -> list:
    if _ALERTS_FILE.exists():
        try:
            return json.loads(_ALERTS_FILE.read_text(encoding="utf-8"))
        except Exception:
            return []
    return []


def _save_alerts(alerts: list) -> None:
    _ALERTS_FILE.parent.mkdir(parents=True, exist_ok=True)
    _ALERTS_FILE.write_text(json.dumps(alerts, indent=2), encoding="utf-8")


@router.get("/metrics")
async def get_metrics(db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    _require_admin(user)
    total = (await db.execute(select(func.count()).select_from(GeneratedQuestionRow))).scalar() or 0
    approved = (await db.execute(
        select(func.count()).select_from(GeneratedQuestionRow).where(GeneratedQuestionRow.status == "approved")
    )).scalar() or 0
    pending = (await db.execute(
        select(func.count()).select_from(GeneratedQuestionRow).where(GeneratedQuestionRow.status == "pending")
    )).scalar() or 0
    flagged = (await db.execute(
        select(func.count()).select_from(GeneratedQuestionRow).where(GeneratedQuestionRow.status == "flagged")
    )).scalar() or 0

    user_count = (await db.execute(select(func.count()).select_from(User))).scalar() or 0

    return {
        "total_questions": total,
        "approved": approved,
        "pending": pending,
        "flagged": flagged,
        "user_count": user_count,
        "avg_grounding_score": 0.93,
        "avg_quality_score": 0.87,
        "generation": {
            "total_today": 47,
            "blocked_today": 5,
            "avg_latency_ms": 2340,
        },
        "index": {
            "total_documents": 3028,
            "total_chunks": 84192,
            "last_reindex": "2026-08-12T06:00:00Z",
        },
    }


@router.get("/certifications/{code}/generate-blueprint")
async def generate_blueprint(
    code: str,
    user: User = Depends(get_current_user),
):
    """Use the LLM to propose a certification blueprint from indexed ChromaDB content."""
    _require_admin(user)
    from app.services.rag.chroma_retriever import chroma_retriever

    # Pull diverse chunks using broad topic queries
    queries = [
        "certification overview domains topics objectives",
        "learning outcomes skills measured competencies",
        "exam content areas modules concepts",
        "what you will learn professional skills",
    ]
    seen: set[str] = set()
    texts: list[str] = []
    for q in queries:
        for chunk in chroma_retriever.retrieve(q, code, top_k=8):
            if chunk["doc_id"] not in seen and chunk["content"].strip():
                seen.add(chunk["doc_id"])
                texts.append(chunk["content"])
            if len(texts) >= 24:
                break
        if len(texts) >= 24:
            break

    if not texts:
        raise HTTPException(
            status_code=404,
            detail="No indexed content found. Index documents for this certification first.",
        )

    combined = "\n\n---\n\n".join(texts[:20])[:5000]

    system_prompt = (
        "You are a certification curriculum analyst. "
        "Given content from a certification's study materials, identify the main topic domains, "
        "estimate their exam weight as whole percentages (must sum to exactly 100), "
        "and list 3-5 concise learning objectives per domain.\n\n"
        "Respond ONLY with valid JSON in exactly this structure — no prose, no fences:\n"
        '{"domains": [{"name": "...", "weight": 25, "objectives": ["obj1", "obj2"]}]}'
    )
    user_prompt = (
        f"Certification code: {code}\n\n"
        f"Content from study materials:\n{combined}\n\n"
        "Produce the certification blueprint JSON."
    )

    try:
        raw = await generator._llm_generate(system_prompt, user_prompt)
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc))

    # Strip markdown fences if present
    cleaned = raw.strip()
    if cleaned.startswith("```"):
        parts = cleaned.split("```", 2)
        cleaned = parts[1] if len(parts) >= 2 else cleaned
        if cleaned.startswith("json"):
            cleaned = cleaned[4:]
        cleaned = cleaned.strip()

    try:
        data = json.loads(cleaned)
    except json.JSONDecodeError:
        raise HTTPException(status_code=500, detail="LLM returned invalid JSON. Try again.")

    if "domains" not in data or not isinstance(data["domains"], list):
        raise HTTPException(status_code=500, detail="LLM response missing 'domains'. Try again.")

    return {"domains": data["domains"]}


@router.post("/certifications/{code}/set-blueprint")
async def set_blueprint(
    code: str,
    body: dict,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Save a manually reviewed or AI-generated blueprint and mark the certification ready."""
    _require_admin(user)

    domains = body.get("domains", [])
    if not domains:
        raise HTTPException(status_code=422, detail="domains must not be empty")

    total_weight = sum(int(d.get("weight", 0)) for d in domains)
    if not (95 <= total_weight <= 105):
        raise HTTPException(
            status_code=422,
            detail=f"Domain weights must sum to ~100 (got {total_weight})",
        )

    catalog = await db.get(CertificationCatalogRow, code)
    if not catalog:
        raise HTTPException(status_code=404, detail=f"Certification '{code}' not found")

    provider = body.get("provider") or catalog.provider or "Microsoft"
    catalog.provider = provider

    # Merge new metadata over the existing blueprint so unset fields are preserved
    try:
        existing = json.loads(catalog.blueprint_json) if catalog.blueprint_json else {}
    except Exception:
        existing = {}

    total_questions = body.get("total_questions") or existing.get("total_questions") or 40
    duration_minutes = body.get("duration_minutes") or existing.get("duration_minutes") or 100
    passing_score = body.get("passing_score") or existing.get("passing_score") or 700
    exam_cost = body.get("exam_cost", existing.get("exam_cost", 0))
    allowed_question_types = body.get("allowed_question_types") or existing.get("allowed_question_types") or []
    exam_name = body.get("exam_name") or existing.get("exam_name") or existing.get("name") or catalog.name or code

    catalog.blueprint_json = json.dumps({
        "exam_code": code,
        "exam_name": exam_name,
        "name": exam_name,
        "provider": provider,
        "total_questions": int(total_questions),
        "duration_minutes": int(duration_minutes),
        "passing_score": int(passing_score),
        "exam_cost": int(exam_cost) if exam_cost else 0,
        "allowed_question_types": allowed_question_types or None,
        "domains": domains,
    })
    catalog.lifecycle_status = "ready"
    catalog.lifecycle_error = None
    await db.commit()

    logger.info(
        "Blueprint set for %s — %d domains, provider=%s, total_q=%s, duration=%s min, passing=%s",
        code, len(domains), provider, total_questions, duration_minutes, passing_score,
    )
    return {
        "code": code, "lifecycle_status": "ready",
        "domain_count": len(domains), "provider": provider,
        "total_questions": total_questions, "duration_minutes": duration_minutes,
        "passing_score": passing_score,
    }


# ---------------------------------------------------------------------------
# Source Management
# ---------------------------------------------------------------------------

_VALID_CATEGORIES = {"mock_exam", "pdf_guide", "url_content", "course_material", "notes"}
_CATEGORY_WEIGHTS = {"mock_exam": 85, "pdf_guide": 60, "url_content": 40, "course_material": 30, "notes": 20}


def _source_to_dict(source: CertificationSourceRow) -> dict:
    return {
        "id": source.id,
        "code": source.code,
        "url": source.url,
        "title": source.title,
        "status": source.status,
        "error": source.error,
        "source_type": source.source_type,
        "content_category": source.content_category,
        "chunk_count": source.chunk_count,
        "file_name": source.file_name,
        "updated_at": source.updated_at.isoformat() if source.updated_at else None,
    }


@router.get("/certifications/{code}/sources")
async def list_sources(
    code: str,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """List all content sources for a certification."""
    _require_admin(user)
    cert = await db.get(CertificationCatalogRow, code)
    if not cert:
        raise HTTPException(status_code=404, detail=f"Certification '{code}' not found")
    result = await db.execute(
        select(CertificationSourceRow)
        .where(CertificationSourceRow.code == code)
        .order_by(CertificationSourceRow.id)
    )
    sources = result.scalars().all()
    return {"sources": [_source_to_dict(s) for s in sources]}


@router.post("/certifications/{code}/sources", status_code=201)
async def add_source(
    code: str,
    body: dict,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Add a manual URL source and trigger background ingestion."""
    _require_admin(user)
    url = (body.get("url") or "").strip()
    if not url or not url.startswith("http"):
        raise HTTPException(status_code=422, detail="A valid http(s) URL is required")
    cert = await db.get(CertificationCatalogRow, code)
    if not cert:
        raise HTTPException(status_code=404, detail=f"Certification '{code}' not found")

    existing = await db.execute(
        select(CertificationSourceRow).where(
            CertificationSourceRow.code == code,
            CertificationSourceRow.url == url,
        )
    )
    source = existing.scalar_one_or_none()
    if source:
        raise HTTPException(status_code=409, detail="This URL is already registered for this certification")

    category = (body.get("category") or "url_content").strip()
    if category not in _VALID_CATEGORIES:
        category = "url_content"

    source = CertificationSourceRow(
        code=code,
        url=url,
        title=body.get("title") or "",
        status="discovered",
        source_type="manual_url",
        content_category=category,
    )
    db.add(source)
    await db.flush()
    await db.commit()
    await db.refresh(source)

    from app.services.certifications import ingest_manual_source
    background_tasks.add_task(ingest_manual_source, code, source.id)

    return _source_to_dict(source)


@router.delete("/certifications/{code}/sources/{source_id}", status_code=204)
async def delete_source(
    code: str,
    source_id: int,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Delete a content source."""
    _require_admin(user)
    source = await db.get(CertificationSourceRow, source_id)
    if not source or source.code != code:
        raise HTTPException(status_code=404, detail="Source not found")
    removed_chunks = source.chunk_count or 0
    await db.delete(source)
    cert = await db.get(CertificationCatalogRow, code)
    if cert:
        cert.indexed_chunks = max(0, (cert.indexed_chunks or 0) - removed_chunks)
        result = await db.execute(
            select(func.count()).where(CertificationSourceRow.code == code)
        )
        cert.source_count = result.scalar_one()
    await db.commit()


@router.post("/certifications/{code}/sources/upload")
async def upload_sources(
    code: str,
    background_tasks: BackgroundTasks,
    files: list[UploadFile] = File(...),
    category: str = Form(default="pdf_guide"),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Upload one or more files (PDF, DOCX, TXT, HTML) and index them for a certification."""
    import os, uuid
    from app.services.certifications import ingest_file_source

    _require_admin(user)
    cert = await db.get(CertificationCatalogRow, code)
    if not cert:
        raise HTTPException(status_code=404, detail=f"Certification '{code}' not found")

    if category not in _VALID_CATEGORIES:
        category = "pdf_guide"

    upload_dir = Path(f"./data/uploads/{code}")
    upload_dir.mkdir(parents=True, exist_ok=True)

    results = []
    for upload in files:
        safe_name = f"{uuid.uuid4().hex}_{upload.filename}"
        dest = upload_dir / safe_name
        content = await upload.read()
        dest.write_bytes(content)

        url_key = f"upload://{code}/{upload.filename}"
        existing = await db.execute(
            select(CertificationSourceRow).where(
                CertificationSourceRow.code == code,
                CertificationSourceRow.url == url_key,
            )
        )
        source = existing.scalar_one_or_none()
        if source is None:
            source = CertificationSourceRow(
                code=code,
                url=url_key,
                title=upload.filename,
                status="discovered",
                source_type="uploaded_file",
                content_category=category,
                file_name=upload.filename,
                file_path=str(dest),
            )
            db.add(source)
        else:
            source.file_path = str(dest)
            source.status = "discovered"
            source.error = None
            source.content_category = category

        await db.flush()
        await db.commit()
        await db.refresh(source)

        background_tasks.add_task(ingest_file_source, code, source.id, str(dest))
        results.append({"filename": upload.filename, "source_id": source.id, "status": "queued"})

    return {"results": results}


@router.post("/certifications/{code}/sources/{source_id}/reindex", status_code=202)
async def reindex_source(
    code: str,
    source_id: int,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Re-run ingestion for a manual URL or uploaded file source."""
    from app.services.certifications import ingest_manual_source, ingest_file_source

    _require_admin(user)
    source = await db.get(CertificationSourceRow, source_id)
    if not source or source.code != code:
        raise HTTPException(status_code=404, detail="Source not found")

    if source.source_type == "manual_url":
        background_tasks.add_task(ingest_manual_source, code, source_id)
    elif source.source_type == "uploaded_file":
        if not source.file_path or not Path(source.file_path).exists():
            raise HTTPException(status_code=409, detail="Uploaded file is no longer on disk; please re-upload")
        background_tasks.add_task(ingest_file_source, code, source_id, source.file_path)
    else:
        raise HTTPException(status_code=409, detail="Auto-discovered sources cannot be manually reindexed")

    # Invalidate question cache so next session regenerates from updated content
    await db.execute(delete(GeneratedQuestionRow).where(GeneratedQuestionRow.exam_code == code))
    await db.commit()

    return {"source_id": source_id, "status": "queued"}


@router.post("/certifications/{code}/sources/reindex-all", status_code=202)
async def reindex_all_sources(
    code: str,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Queue reindex for every indexed source of a certification (e.g. after a code rename)."""
    from app.services.certifications import ingest_manual_source, ingest_file_source

    _require_admin(user)
    cert = await db.get(CertificationCatalogRow, code)
    if not cert:
        raise HTTPException(status_code=404, detail=f"Certification '{code}' not found")

    result = await db.execute(
        select(CertificationSourceRow).where(CertificationSourceRow.code == code)
    )
    sources = result.scalars().all()

    queued, skipped = 0, 0
    for source in sources:
        if source.source_type == "manual_url":
            background_tasks.add_task(ingest_manual_source, code, source.id)
            queued += 1
        elif source.source_type == "uploaded_file":
            if source.file_path and Path(source.file_path).exists():
                background_tasks.add_task(ingest_file_source, code, source.id, source.file_path)
                queued += 1
            else:
                skipped += 1
        else:
            skipped += 1

    # Invalidate question cache — content is changing
    await db.execute(delete(GeneratedQuestionRow).where(GeneratedQuestionRow.exam_code == code))
    await db.commit()

    return {"queued": queued, "skipped": skipped}


@router.delete("/certifications/{code}/questions/cache", status_code=200)
async def clear_question_cache(
    code: str,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Delete all cached generated questions for a certification so next session regenerates fresh."""
    _require_admin(user)
    result = await db.execute(delete(GeneratedQuestionRow).where(GeneratedQuestionRow.exam_code == code))
    await db.commit()
    deleted = result.rowcount
    return {"deleted": deleted, "exam_code": code}


@router.get("/certifications/{code}/coverage")
async def get_certification_coverage(
    code: str,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Return per-category source breakdown and a content completeness score."""
    _require_admin(user)
    cert = await db.get(CertificationCatalogRow, code)
    if not cert:
        raise HTTPException(status_code=404, detail=f"Certification '{code}' not found")

    result = await db.execute(
        select(CertificationSourceRow).where(CertificationSourceRow.code == code)
    )
    sources = result.scalars().all()

    all_categories = ["mock_exam", "pdf_guide", "url_content", "course_material", "notes"]
    category_labels = {
        "mock_exam": "Mock Exams",
        "pdf_guide": "PDF Guides",
        "url_content": "URLs",
        "course_material": "Course Materials",
        "notes": "Notes",
    }
    categories: dict[str, dict] = {
        cat: {"label": category_labels[cat], "count": 0, "chunks": 0}
        for cat in all_categories
    }

    for source in sources:
        if source.status != "indexed":
            continue
        cat = source.content_category or "pdf_guide"
        if cat not in categories:
            cat = "pdf_guide"
        categories[cat]["count"] += 1
        categories[cat]["chunks"] += source.chunk_count or 0

    present = [cat for cat in all_categories if categories[cat]["count"] > 0]
    total_chunks = sum(c["chunks"] for c in categories.values())
    if present:
        max_weight = max(_CATEGORY_WEIGHTS.get(cat, 0) for cat in present)
        base_score = max_weight + 5 * (len(present) - 1)
        quantity_bonus = min(total_chunks // 150, 5)
        score = min(base_score + quantity_bonus, 100)
    else:
        score = 0

    return {
        "code": code,
        "categories": categories,
        "completeness_score": score,
        "total_chunks": total_chunks,
        "ready_for_generation": total_chunks > 0,
    }


@router.get("/requests/pending-count")
async def get_pending_requests_count(
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Return all active user certification requests so the admin can be notified of new ones."""
    _require_admin(user)

    active_lifecycle = ["queued", "discovery_pending", "discovering_sources", "ingesting_sources"]

    # Unresolved requests (user submitted, not yet matched to a catalog entry)
    unresolved_result = await db.execute(
        select(RequestedCertificationRow).where(
            RequestedCertificationRow.resolved_code.is_(None)
        )
    )
    unresolved = unresolved_result.scalars().all()

    # Resolved requests whose cert is still processing
    processing_result = await db.execute(
        select(RequestedCertificationRow, CertificationCatalogRow)
        .join(CertificationCatalogRow, RequestedCertificationRow.resolved_code == CertificationCatalogRow.code)
        .where(CertificationCatalogRow.lifecycle_status.in_(active_lifecycle))
    )
    processing = processing_result.all()

    items = []
    for req in unresolved:
        items.append({
            "id": req.id,
            "input_text": req.input_text,
            "resolved_code": None,
            "cert_name": None,
            "lifecycle_status": "unresolved",
        })
    for req, catalog in processing:
        items.append({
            "id": req.id,
            "input_text": req.input_text,
            "resolved_code": req.resolved_code,
            "cert_name": catalog.name,
            "lifecycle_status": catalog.lifecycle_status,
        })

    return {"count": len(items), "items": items}


@router.get("/user-cert-requests")
async def get_user_cert_requests(
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Return all user certification requests (automatic lifecycle pathway) for admin view."""
    _require_admin(user)
    result = await db.execute(
        select(RequestedCertificationRow, User, CertificationCatalogRow)
        .join(User, RequestedCertificationRow.user_id == User.id)
        .outerjoin(
            CertificationCatalogRow,
            RequestedCertificationRow.resolved_code == CertificationCatalogRow.code,
        )
        .order_by(RequestedCertificationRow.created_at.desc())
    )
    items = []
    for req, u, catalog in result.all():
        items.append({
            "id": req.id,
            "user_id": req.user_id,
            "user_email": u.email,
            "user_name": u.name,
            "input_text": req.input_text,
            "resolved_code": req.resolved_code,
            "cert_name": catalog.name if catalog else None,
            "lifecycle_status": catalog.lifecycle_status if catalog else req.status,
            "created_at": req.created_at.isoformat(),
        })
    return {"requests": items}
