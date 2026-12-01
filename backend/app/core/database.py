from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker, AsyncSession
from sqlalchemy.orm import DeclarativeBase
from sqlalchemy import inspect, select

from app.core.config import settings


engine = create_async_engine(
    settings.DATABASE_URL,
    echo=False,
    connect_args={"check_same_thread": False},
)

async_session_factory = async_sessionmaker(engine, expire_on_commit=False)


class Base(DeclarativeBase):
    pass


async def get_db():
    async with async_session_factory() as session:
        yield session


async def init_db():
    from app.models.db_models import (  # noqa: F401
        User, ExamSessionRow, SessionAnswerRow, GeneratedQuestionRow,
        CertificationCatalogRow, CertificationAliasRow, CertificationSourceRow,
        RequestedCertificationRow, PendingDocumentRequestRow,
    )
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

        def migrate_certification_catalog(sync_conn):
            inspector = inspect(sync_conn)
            if "certification_catalog" not in inspector.get_table_names():
                return
            columns = {column["name"] for column in inspector.get_columns("certification_catalog")}
            additions = {
                "metadata_source_url": "VARCHAR(2048)",
                "lifecycle_status": "VARCHAR(30) NOT NULL DEFAULT 'metadata_ready'",
                "lifecycle_error": "TEXT",
                "source_count": "INTEGER NOT NULL DEFAULT 0",
                "indexed_chunks": "INTEGER NOT NULL DEFAULT 0",
            }
            for name, definition in additions.items():
                if name not in columns:
                    sync_conn.exec_driver_sql(
                        f"ALTER TABLE certification_catalog ADD COLUMN {name} {definition}"
                    )

        await conn.run_sync(migrate_certification_catalog)

        def migrate_certification_sources(sync_conn):
            inspector = inspect(sync_conn)
            if "certification_sources" not in inspector.get_table_names():
                return
            columns = {column["name"] for column in inspector.get_columns("certification_sources")}
            additions = {
                "source_type": "VARCHAR(30) NOT NULL DEFAULT 'discovered'",
                "content_category": "VARCHAR(30)",
                "chunk_count": "INTEGER NOT NULL DEFAULT 0",
                "file_name": "VARCHAR(512)",
                "file_path": "VARCHAR(1024)",
            }
            for name, definition in additions.items():
                if name not in columns:
                    sync_conn.exec_driver_sql(
                        f"ALTER TABLE certification_sources ADD COLUMN {name} {definition}"
                    )

        await conn.run_sync(migrate_certification_sources)

    from app.services.certifications import seed_certification_catalog
    await seed_certification_catalog()
    await _seed_admin_user()


async def _seed_admin_user() -> None:
    """Create a default admin account on first startup if none exists."""
    from app.models.db_models import User
    from app.core.security import hash_password
    from sqlalchemy import update

    async with async_session_factory() as db:
        # Fix stale seed from earlier versions that used a .local TLD
        stale = await db.scalar(select(User).where(User.email == "admin@certmaster.local"))
        if stale:
            await db.execute(
                update(User).where(User.email == "admin@certmaster.local").values(email="admin@certmaster.dev")
            )
            await db.commit()
            return

        existing = await db.scalar(select(User).where(User.role == "admin"))
        if existing:
            return

        admin = User(
            name="Admin",
            email="admin@certmaster.dev",
            hashed_password=hash_password("Admin@1234"),
            role="admin",
        )
        db.add(admin)
        await db.commit()
