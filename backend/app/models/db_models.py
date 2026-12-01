from datetime import datetime
from uuid import uuid4

from sqlalchemy import String, Integer, Boolean, Text, DateTime, ForeignKey, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base


class User(Base):
    __tablename__ = "users"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    email: Mapped[str] = mapped_column(String(255), unique=True, nullable=False, index=True)
    hashed_password: Mapped[str] = mapped_column(String(255), nullable=False)
    role: Mapped[str] = mapped_column(String(50), default="student")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    sessions: Mapped[list["ExamSessionRow"]] = relationship(back_populates="user")


class CertificationCatalogRow(Base):
    __tablename__ = "certification_catalog"

    code: Mapped[str] = mapped_column(String(40), primary_key=True)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    provider: Mapped[str] = mapped_column(String(100), nullable=False)
    blueprint_json: Mapped[str] = mapped_column(Text, nullable=False)
    metadata_source_url: Mapped[str | None] = mapped_column(String(2048), nullable=True)
    lifecycle_status: Mapped[str] = mapped_column(String(30), nullable=False, default="metadata_ready")
    lifecycle_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    source_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    indexed_chunks: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    sources: Mapped[list["CertificationSourceRow"]] = relationship(
        back_populates="certification", cascade="all, delete-orphan"
    )


class CertificationAliasRow(Base):
    __tablename__ = "certification_aliases"
    __table_args__ = (UniqueConstraint("code", "normalized_alias", name="uq_certification_alias"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    code: Mapped[str] = mapped_column(
        String(40), ForeignKey("certification_catalog.code"), nullable=False, index=True
    )
    alias: Mapped[str] = mapped_column(String(255), nullable=False)
    normalized_alias: Mapped[str] = mapped_column(String(255), nullable=False, index=True)


class CertificationSourceRow(Base):
    __tablename__ = "certification_sources"
    __table_args__ = (UniqueConstraint("code", "url", name="uq_certification_source_url"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    code: Mapped[str] = mapped_column(
        String(40), ForeignKey("certification_catalog.code"), nullable=False, index=True
    )
    url: Mapped[str] = mapped_column(String(2048), nullable=False)
    title: Mapped[str] = mapped_column(String(512), nullable=False, default="")
    status: Mapped[str] = mapped_column(String(30), nullable=False, default="discovered")
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    content_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    source_type: Mapped[str] = mapped_column(String(30), nullable=False, default="discovered")
    content_category: Mapped[str | None] = mapped_column(String(30), nullable=True)
    chunk_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    file_name: Mapped[str | None] = mapped_column(String(512), nullable=True)
    file_path: Mapped[str | None] = mapped_column(String(1024), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    certification: Mapped["CertificationCatalogRow"] = relationship(back_populates="sources")


class RequestedCertificationRow(Base):
    __tablename__ = "requested_certifications"
    __table_args__ = (UniqueConstraint("user_id", "normalized_input", name="uq_user_certification_input"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id"), nullable=False, index=True)
    input_text: Mapped[str] = mapped_column(String(255), nullable=False)
    normalized_input: Mapped[str] = mapped_column(String(255), nullable=False)
    resolved_code: Mapped[str | None] = mapped_column(
        String(40), ForeignKey("certification_catalog.code"), nullable=True, index=True
    )
    status: Mapped[str] = mapped_column(String(30), nullable=False, default="unresolved")
    candidate_codes_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)


class PendingDocumentRequestRow(Base):
    __tablename__ = "pending_document_requests"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id"), nullable=False, index=True)
    exam_code: Mapped[str] = mapped_column(String(50), nullable=False, index=True)
    exam_title: Mapped[str] = mapped_column(String(200), nullable=False)
    source_urls: Mapped[str] = mapped_column(Text, nullable=False)  # JSON list of URL strings
    raw_notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="pending")  # pending|approved|rejected
    admin_notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    user: Mapped["User"] = relationship("User")


class ExamSessionRow(Base):
    __tablename__ = "exam_sessions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    user_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("users.id"), nullable=True, index=True)
    exam_code: Mapped[str] = mapped_column(String(20), nullable=False)
    mode: Mapped[str] = mapped_column(String(20), nullable=False)
    started_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    duration_minutes: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    submitted: Mapped[bool] = mapped_column(Boolean, default=False)
    submitted_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    score_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    questions_json: Mapped[str] = mapped_column(Text, nullable=False)

    user: Mapped[User | None] = relationship(back_populates="sessions")
    answers: Mapped[list["SessionAnswerRow"]] = relationship(back_populates="session", cascade="all, delete-orphan")


class SessionAnswerRow(Base):
    __tablename__ = "session_answers"
    __table_args__ = (UniqueConstraint("session_id", "question_id", name="uq_session_question"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    session_id: Mapped[str] = mapped_column(String(36), ForeignKey("exam_sessions.id"), nullable=False, index=True)
    question_id: Mapped[str] = mapped_column(String(36), nullable=False)
    selected_options: Mapped[str] = mapped_column(Text, default="[]")
    time_spent: Mapped[int] = mapped_column(Integer, default=0)
    flagged: Mapped[bool] = mapped_column(Boolean, default=False)

    session: Mapped[ExamSessionRow] = relationship(back_populates="answers")


class GeneratedQuestionRow(Base):
    __tablename__ = "generated_questions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    exam_code: Mapped[str] = mapped_column(String(20), nullable=False, index=True)
    question_json: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(20), default="pending")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)
