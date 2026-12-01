"""Certification catalog, source discovery, ingestion, and lifecycle state."""
import asyncio
import hashlib
import json
import logging
import re
import xml.etree.ElementTree as ET
from urllib.parse import urljoin, urlparse

import requests
from bs4 import BeautifulSoup
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.database import async_session_factory
from app.models.db_models import (
    CertificationAliasRow,
    CertificationCatalogRow,
    CertificationSourceRow,
)

logger = logging.getLogger(__name__)

_SOURCE_SITEMAPS = {
    "microsoft": ("https://learn.microsoft.com/_sitemaps/sitemapindex.xml", "learn.microsoft.com"),
    "github": ("https://docs.github.com/sitemap.xml", "docs.github.com"),
    "aws": ("https://docs.aws.amazon.com/sitemap.xml", "docs.aws.amazon.com"),
    "google": ("https://cloud.google.com/sitemap.xml", "cloud.google.com"),
    "cncf": ("https://kubernetes.io/sitemap.xml", "kubernetes.io"),
    "hashicorp": ("https://developer.hashicorp.com/sitemap.xml", "developer.hashicorp.com"),
}
_STOP_WORDS = {
    "associate", "professional", "expert", "certified", "certification",
    "certificate", "foundations", "foundation", "the", "and", "for", "with",
    "microsoft", "azure", "claude", "anthropic", "github", "aws", "google",
}
_MAX_SITEMAPS = 40
_MAX_SOURCES = 12
_MICROSOFT_LEARN_SEARCH = "https://learn.microsoft.com/api/search"


def normalize_certification_text(value: str) -> str:
    return re.sub(r"[^a-z0-9]", "", value.casefold())


def parse_certification_input(value: str) -> tuple[str | None, str]:
    cleaned = value.strip()
    match = re.match(r"^([A-Za-z0-9]+(?:-[A-Za-z0-9]+)+)(?:\s*[-:]\s*|\s+)?(.*)$", cleaned)
    if match:
        return match.group(1).upper(), match.group(2).strip(" -:\t")
    return None, cleaned


def _provider_for_input(code: str, name: str) -> str:
    text = f"{code} {name}".casefold()
    cu = code.upper()
    if "anthropic" in text or "claude" in text or cu.startswith("CCAR-"):
        return "anthropic"
    if "github" in text or cu.startswith("GH-"):
        return "github"
    if "aws" in text or cu.startswith(
        ("SAA-", "DVA-", "DEA-", "CLF-", "SOA-", "DOP-", "SCS-", "ANS-", "MLS-", "SAP-", "AIF-")
    ):
        return "aws"
    if "google" in text or cu.startswith(
        ("GCP-", "PCA-", "PCD-", "ACE-", "PDE-", "CDL-", "CIC-", "PCSE-", "PMLE-")
    ):
        return "google"
    if cu.startswith(("AZ-", "DP-", "AI-", "PL-", "SC-", "MS-", "MB-", "MD-", "AB-")) or "azure" in text or "microsoft" in text:
        return "microsoft"
    if cu.startswith(("CKA", "CKAD", "CKS", "KCNA")) or "kubernetes" in text or "k8s" in text or "cncf" in text:
        return "cncf"
    if cu.startswith(("TF-", "VAULT-", "CONSUL-", "HCP-")) or "hashicorp" in text or "terraform" in text:
        return "hashicorp"
    if "salesforce" in text or cu.startswith(("ADM-", "PD1-", "PD2-", "DEX-")):
        return "salesforce"
    if "comptia" in text or cu.startswith(("SY0-", "CLO-", "CV0-", "PT0-", "CS0-", "CAS-")):
        return "comptia"
    if "cisco" in text or cu.startswith(("CCNA", "CCNP", "CCIE", "CKA-CISCO")):
        return "cisco"
    return "unknown"


def _new_code(input_text: str) -> str:
    digest = hashlib.sha256(normalize_certification_text(input_text).encode()).hexdigest()[:16].upper()
    return f"CUSTOM-{digest}"


_PROVIDER_PASSING_DEFAULTS: dict[str, int] = {
    "microsoft": 700,
    "github": 700,
    "anthropic": 720,
    "aws": 720,
    "google": 70,   # percentage-based
    "cncf": 66,
    "comptia": 75,
    "hashicorp": 70,
    "salesforce": 65,
    "cisco": 825,
}


def _generic_blueprint(code: str, name: str, provider: str) -> dict:
    focus = name or code
    passing_score = _PROVIDER_PASSING_DEFAULTS.get(provider.lower(), 700)
    return {
        "exam_code": code,
        "exam_name": focus,
        "name": focus,
        "provider": provider.title(),
        "total_questions": 40,
        "passing_score": passing_score,
        "duration_minutes": 100,
        "domains": [
            {
                "id": f"{code}-core",
                "name": f"{focus} - core objectives",
                "weight": 100,
                "objectives": [
                    f"Core concepts and services for {focus}",
                    f"Implement and configure {focus} solutions",
                    f"Secure, monitor, and troubleshoot {focus} solutions",
                ],
            }
        ],
    }


def _source_keywords(code: str, name: str) -> list[str]:
    words = re.findall(r"[a-z0-9]+", f"{code} {name}".casefold())
    keywords = [word for word in words if len(word) > 2 and word not in _STOP_WORDS]
    return list(dict.fromkeys([code.casefold(), *keywords]))


def _allowed_url(url: str, host: str | None) -> bool:
    parsed = urlparse(url)
    if parsed.scheme != "https":
        return False
    if host is None:
        return True  # manual URL — no publisher restriction
    return parsed.hostname == host or (parsed.hostname or "").endswith(f".{host}")


def _get_official_page(url: str, host: str | None, timeout: tuple[int, int]) -> requests.Response:
    current_url = url
    for _ in range(6):
        if not _allowed_url(current_url, host):
            raise ValueError(f"Rejected URL outside {host}")
        response = requests.get(
            current_url,
            timeout=timeout,
            allow_redirects=False,
            headers={"User-Agent": "CertMasterAI/1.0 (educational indexing)"},
        )
        if 300 <= response.status_code < 400:
            location = response.headers.get("Location")
            response.close()
            if not location:
                raise ValueError("Publisher returned a redirect without a location")
            current_url = urljoin(current_url, location)
            continue
        response.raise_for_status()
        return response
    raise ValueError("Publisher URL exceeded the redirect limit")


def _fetch_xml(url: str, expected_host: str) -> tuple[str, list[str]]:
    with _get_official_page(url, expected_host, (5, 20)) as response:
        root = ET.fromstring(response.content)
    locs = [
        item.text.strip()
        for item in root.iter()
        if item.tag.rsplit("}", 1)[-1] == "loc" and item.text and item.text.strip()
    ]
    return root.tag.rsplit("}", 1)[-1], locs


def _discover_urls_sync(code: str, name: str, provider: str) -> list[str]:
    if provider == "microsoft":
        return _discover_microsoft_learn_urls(code, name)
    sitemaps, host = _SOURCE_SITEMAPS[provider]
    if isinstance(sitemaps, str):
        sitemaps = (sitemaps,)
    page_urls = []
    sitemap_errors = []
    for sitemap in sitemaps:
        try:
            root_kind, entries = _fetch_xml(sitemap, host)
        except (requests.RequestException, ET.ParseError, ValueError) as exc:
            sitemap_errors.append(f"{sitemap}: {exc}")
            continue
        if root_kind == "urlset":
            page_urls.extend(entries)
            continue
        nested = [url for url in entries if _allowed_url(url, host)][: _MAX_SITEMAPS]
        for start in range(0, len(nested), 5):
            for child in nested[start : start + 5]:
                try:
                    kind, urls = _fetch_xml(child, host)
                    if kind == "urlset":
                        page_urls.extend(urls)
                except (requests.RequestException, ET.ParseError, ValueError) as exc:
                    logger.info("Skipping unavailable sitemap %s: %s", child, exc)
    if not page_urls and sitemap_errors:
        raise RuntimeError("All configured publisher sitemaps failed: " + "; ".join(sitemap_errors))

    keywords = _source_keywords(code, name)
    scored: list[tuple[int, str]] = []
    for url in page_urls:
        if not _allowed_url(url, host):
            continue
        normalized_url = url.casefold()
        matching = sum(1 for keyword in keywords if keyword in normalized_url)
        if matching:
            scored.append((matching, url))
    scored.sort(key=lambda item: (-item[0], item[1]))
    return list(dict.fromkeys(url for _, url in scored))[:_MAX_SOURCES]


def _discover_microsoft_learn_urls(code: str, name: str) -> list[str]:
    host = _SOURCE_SITEMAPS["microsoft"][1]
    identity = name if code.startswith("CUSTOM-") else f"{code} {name}".strip()
    queries = list(dict.fromkeys(
        query for query in (
            f"{identity} study guide",
            f"{identity} certification exam objectives",
            identity,
        ) if query.strip()
    ))
    name_tokens = [
        token for token in re.findall(r"[a-z0-9]+", name.casefold())
        if len(token) > 2 and token not in _STOP_WORDS
    ]
    ranked: dict[str, int] = {}
    failures = []
    for query in queries:
        prepared = requests.Request(
            "GET",
            _MICROSOFT_LEARN_SEARCH,
            params={"search": query, "locale": "en-us", "$top": 20},
        ).prepare()
        try:
            with _get_official_page(prepared.url, host, (5, 20)) as response:
                results = response.json().get("results", [])
        except (requests.RequestException, ValueError) as exc:
            failures.append(f"{query}: {exc}")
            continue

        for result in results:
            url = result.get("url", "")
            title = result.get("title", "")
            if not url or not _allowed_url(url, host) or "/answers/" in url:
                continue
            searchable = f"{title} {url}".casefold()
            has_exact_code = code.casefold() in searchable if not code.startswith("CUSTOM-") else False
            name_matches = sum(token in searchable for token in name_tokens)
            named_certification_page = (
                "/credentials/certifications/" in url.casefold()
                and name_matches >= min(2, len(name_tokens))
            )
            if not has_exact_code and not named_certification_page:
                continue
            if "/renew/" in url.casefold():
                continue

            score = name_matches * 2 + (20 if has_exact_code else 0)
            lowered_title = title.casefold()
            lowered_url = url.casefold()
            if "study guide" in lowered_title or "/resources/study-guides/" in lowered_url:
                score += 100
            if "/credentials/certifications/" in lowered_url:
                score += 60
            if "/shows/exam-readiness-zone/" in lowered_url:
                score += 40
            if "/training/" in lowered_url or "/shows/" in lowered_url:
                score += 15
            ranked[url] = max(ranked.get(url, 0), score)

    if not ranked and failures and len(failures) == len(queries):
        raise RuntimeError("All Microsoft Learn search queries failed: " + "; ".join(failures))
    return sorted(ranked, key=lambda url: (-ranked[url], url))[:_MAX_SOURCES]


async def resolve_certification_input(input_text: str) -> str:
    code, name = parse_certification_input(input_text)
    display_name = re.sub(
        r"^Microsoft\s+Certified\s*:?\s*",
        "",
        name or input_text,
        flags=re.I,
    ).strip()
    if code or _provider_for_input("", display_name) != "microsoft":
        return input_text
    try:
        resolved_code = await asyncio.to_thread(_resolve_microsoft_code_sync, display_name)
    except Exception as exc:
        logger.warning("Could not resolve Microsoft certification name %r: %s", input_text, exc)
        return input_text
    return f"{resolved_code} - {display_name}" if resolved_code else input_text


def _resolve_microsoft_code_sync(name: str) -> str | None:
    host = _SOURCE_SITEMAPS["microsoft"][1]
    query = f'"Microsoft Certified: {name}"'
    prepared = requests.Request(
        "GET",
        _MICROSOFT_LEARN_SEARCH,
        params={"search": query, "locale": "en-us", "$top": 30},
    ).prepare()
    with _get_official_page(prepared.url, host, (5, 20)) as response:
        results = response.json().get("results", [])

    name_tokens = [
        token for token in re.findall(r"[a-z0-9]+", name.casefold())
        if len(token) > 2 and token not in _STOP_WORDS
    ]
    candidates = []
    for result in results:
        url = result.get("url", "")
        title = result.get("title", "")
        if (
            not _allowed_url(url, host)
            or "/credentials/certifications/" not in url.casefold()
            or "/renew/" in url.casefold()
        ):
            continue
        title_tokens = set(re.findall(r"[a-z0-9]+", title.casefold()))
        if sum(token in title_tokens for token in name_tokens) >= min(2, len(name_tokens)):
            candidates.append((url, title))

    resolved = set()
    for url, _ in candidates[:3]:
        _, content, _ = _download_page_sync(url, host)
        matches = re.findall(
            r"\bExam\s+([A-Z]{1,5}-\d{2,4})\s+study guide\b",
            content,
            flags=re.I,
        )
        resolved.update(code.upper() for code in matches)
    return next(iter(resolved)) if len(resolved) == 1 else None


def _extract_official_blueprint(soup: BeautifulSoup, code: str) -> dict | None:
    page_title = soup.find("h1")
    title = page_title.get_text(" ", strip=True) if page_title else ""
    if not re.search(rf"\b{re.escape(code)}\b", title, re.I) or "study guide" not in title.casefold():
        return None

    skills_heading = next(
        (
            heading for heading in soup.find_all("h2")
            if "skills measured" in heading.get_text(" ", strip=True).casefold()
        ),
        None,
    )
    if skills_heading is None:
        return None

    domain_headers = []
    for heading in skills_heading.find_all_next(["h2", "h3"]):
        if heading.name == "h2":
            break
        heading_text = heading.get_text(" ", strip=True)
        if re.search(r"\(\s*\d{1,2}\D+\d{1,2}%\s*\)\s*$", heading_text):
            domain_headers.append(heading)

    domains = []
    for index, header in enumerate(domain_headers):
        heading_text = header.get_text(" ", strip=True)
        match = re.search(r"\(\s*(\d{1,2})\D+(\d{1,2})%\s*\)\s*$", heading_text)
        if not match:
            continue
        domain_name = heading_text[:match.start()].strip()
        objectives = []
        for node in header.find_all_next(["h2", "h3", "h4", "li"]):
            if node.name in {"h2", "h3"}:
                break
            text = node.get_text(" ", strip=True)
            if text and text.casefold() != domain_name.casefold() and text not in objectives:
                objectives.append(text)
        if objectives:
            domains.append({
                "id": f"{code}-{index + 1}",
                "name": domain_name,
                "weight": (int(match.group(1)) + int(match.group(2))) / 2,
                "objectives": objectives,
            })
    if not domains:
        return None

    exam_name = re.sub(
        rf"^Study guide for Exam\s+{re.escape(code)}\s*:\s*",
        "",
        title,
        flags=re.I,
    ).strip() or title
    provider = _provider_for_input(code, exam_name)
    passing_score = _PROVIDER_PASSING_DEFAULTS.get(provider, 700)
    return {
        "exam_code": code,
        "exam_name": exam_name,
        "name": exam_name,
        "provider": provider.title(),
        "total_questions": 40,
        "passing_score": passing_score,
        "duration_minutes": 100,
        "domains": domains,
    }


def _download_page_sync(url: str, host: str) -> tuple[str, str, dict | None]:
    with _get_official_page(url, host, (5, 25)) as response:
        soup = BeautifulSoup(response.content, "lxml")
    title_tag = soup.find("h1") or soup.find("title")
    title = title_tag.get_text(" ", strip=True) if title_tag else url
    code_match = re.search(r"\b[A-Z]{1,5}-[A-Z0-9]{1,8}\b", title, re.I)
    blueprint = _extract_official_blueprint(soup, code_match.group(0).upper()) if code_match else None
    for tag in soup.find_all(
        ["nav", "header", "footer", "aside", "script", "style", "noscript", "form", "button", "iframe"]
    ):
        tag.decompose()
    main = (
        soup.find("main")
        or soup.find("article")
        or soup.find(id=re.compile(r"main|content|article", re.I))
        or soup.body
    )
    content = main.get_text(separator="\n", strip=True) if main else ""
    content = re.sub(r"\n{3,}", "\n\n", content).strip()
    if len(content) < 250:
        raise ValueError("Page did not contain enough extractable article text")
    return title, content, blueprint


async def seed_certification_catalog() -> None:
    from app.services.generation.generator import EXAM_BLUEPRINTS

    async with async_session_factory() as db:
        for code, blueprint in EXAM_BLUEPRINTS.items():
            row = await db.get(CertificationCatalogRow, code)
            def _default_provider(code: str, bp: dict) -> str:
                if "provider" in bp:
                    return bp["provider"]
                if code.startswith("GH-"):
                    return "GitHub"
                return "Microsoft"

            provider = _default_provider(code, blueprint)
            metadata = {
                "exam_code": code,
                "exam_name": blueprint["name"],
                "name": blueprint["name"],
                "provider": provider,
                "total_questions": blueprint.get("total_questions", 40),
                "passing_score": blueprint.get("passing_score", 700),
                "duration_minutes": blueprint.get("duration_minutes", 100),
                "allowed_question_types": blueprint.get("allowed_question_types"),
                "domains": [
                    {
                        "id": f"{code}-{index}",
                        "name": domain["name"],
                        "weight": domain["weight"],
                        "objectives": domain["objectives"],
                    }
                    for index, domain in enumerate(blueprint["domains"])
                ],
            }
            if row is None:
                row = CertificationCatalogRow(
                    code=code,
                    name=blueprint["name"],
                    provider=provider,
                    blueprint_json=json.dumps(metadata),
                    lifecycle_status="ready",
                )
                db.add(row)
            else:
                row.name = blueprint["name"]
                row.provider = provider
                row.blueprint_json = json.dumps(metadata)
                row.lifecycle_status = "ready"
                row.lifecycle_error = None
            await _add_alias(db, code, blueprint["name"])
        await db.commit()


async def _add_alias(db: AsyncSession, code: str, alias: str) -> None:
    normalized = normalize_certification_text(alias)
    if not normalized:
        return
    result = await db.execute(
        select(CertificationAliasRow).where(
            CertificationAliasRow.code == code,
            CertificationAliasRow.normalized_alias == normalized,
        )
    )
    if result.scalar_one_or_none() is None:
        db.add(CertificationAliasRow(code=code, alias=alias, normalized_alias=normalized))


async def match_certification_input(
    db: AsyncSession, input_text: str
) -> tuple[str, list[CertificationCatalogRow]]:
    code, name = parse_certification_input(input_text)
    if code:
        row = await db.get(CertificationCatalogRow, code)
        if row:
            return "matched", [row]
        return "unresolved", []

    normalized = normalize_certification_text(input_text)
    result = await db.execute(
        select(CertificationAliasRow).where(CertificationAliasRow.normalized_alias == normalized)
    )
    aliases = result.scalars().all()
    codes = list(dict.fromkeys(alias.code for alias in aliases))
    if not codes:
        return "unresolved", []
    rows_result = await db.execute(
        select(CertificationCatalogRow).where(CertificationCatalogRow.code.in_(codes))
    )
    rows = list(rows_result.scalars().all())
    return ("matched" if len(rows) == 1 else "ambiguous"), rows


async def register_certification_input(db: AsyncSession, input_text: str, explicit_code: str | None = None) -> CertificationCatalogRow:
    code, submitted_name = parse_certification_input(input_text)
    status, matches = await match_certification_input(db, input_text)
    if status == "matched" and not explicit_code:
        row = matches[0]
        if submitted_name:
            await _add_alias(db, row.code, input_text)
            await _add_alias(db, row.code, submitted_name)
        return row
    if status == "ambiguous" and not explicit_code:
        raise ValueError("Certification name matches multiple catalog entries")

    # Prefer explicit user-supplied code, then parsed code, then hash-based fallback
    resolved_code = explicit_code or code or _new_code(input_text)
    row = await db.get(CertificationCatalogRow, resolved_code)
    if row is None:
        display_name = submitted_name or input_text.strip()
        provider = _provider_for_input(resolved_code, display_name)
        row = CertificationCatalogRow(
            code=resolved_code,
            name=display_name,
            provider=provider.title(),
            blueprint_json=json.dumps(_generic_blueprint(resolved_code, display_name, provider)),
            lifecycle_status="discovery_pending",
        )
        db.add(row)
    await _add_alias(db, resolved_code, input_text)
    if submitted_name:
        await _add_alias(db, resolved_code, submitted_name)
    return row


async def get_certification_blueprint(
    code: str, db: AsyncSession | None = None
) -> dict | None:
    if db is not None:
        row = await db.get(CertificationCatalogRow, code.upper())
        if not row:
            return None
        bp = json.loads(row.blueprint_json)
        if not bp.get("provider"):
            bp["provider"] = row.provider.title() if row.provider else "Unknown"
        return bp
    async with async_session_factory() as session:
        row = await session.get(CertificationCatalogRow, code.upper())
        if not row:
            return None
        bp = json.loads(row.blueprint_json)
        if not bp.get("provider"):
            bp["provider"] = row.provider.title() if row.provider else "Unknown"
        return bp


async def resume_incomplete_certification_lifecycles() -> set[asyncio.Task]:
    active_statuses = {"discovery_pending", "queued", "discovering_sources", "ingesting_sources"}
    async with async_session_factory() as db:
        result = await db.execute(
            select(CertificationCatalogRow.code).where(
                CertificationCatalogRow.lifecycle_status.in_(active_statuses)
            )
        )
        codes = [row[0] for row in result.all()]
        if codes:
            await db.execute(
                update(CertificationCatalogRow)
                .where(CertificationCatalogRow.code.in_(codes))
                .values(lifecycle_status="queued")
            )
            await db.commit()
    tasks = {asyncio.create_task(run_certification_lifecycle(code)) for code in codes}
    return tasks


async def _ingest_single_source(
    source: "CertificationSourceRow",
    cert: "CertificationCatalogRow",
    host: str | None,
    db: "AsyncSession",
) -> tuple[int, str | None]:
    """Download, chunk, embed, and index one source. Returns (chunks_indexed, error_msg)."""
    from app.services.embedding.local_embedder import embedder
    from app.services.generation.generator import generator
    from app.services.indexing.indexer import indexer
    from app.services.rag.chroma_retriever import chroma_retriever

    source.status = "ingesting"
    source.error = None
    await db.commit()
    try:
        title, content, source_blueprint = await asyncio.to_thread(
            _download_page_sync, source.url, host
        )
        if source_blueprint:
            cert.name = source_blueprint["exam_name"]
            cert.blueprint_json = json.dumps(source_blueprint)
            cert.metadata_source_url = source.url
        source.title = title
        source.content_hash = hashlib.sha256(content.encode()).hexdigest()
        source.status = "indexing"
        await db.commit()

        azure_count, azure_error = 0, None
        try:
            azure_count = await indexer.index_document(
                content=content, title=title, url=source.url,
                exam_code=cert.code, objective=cert.name,
                source_type="official",
                content_category=source.content_category or "url_content",
                generator=generator,
            )
        except Exception as exc:
            azure_error = str(exc)
            logger.warning("Azure AI Search indexing failed for %s: %s", source.url, exc)

        words = content.split()
        chunk_size, overlap = 512, 50
        chunks = []
        content_category = source.content_category or "url_content"
        for start in range(0, len(words), chunk_size - overlap):
            section = words[start : start + chunk_size]
            if len(section) < 20:
                break
            index = start // (chunk_size - overlap)
            chunk_id = f"{cert.code.lower()}-{hashlib.sha256(source.url.encode()).hexdigest()[:16]}-{index}"
            chunks.append({
                "chunk_id": chunk_id, "content": " ".join(section),
                "title": title, "url": source.url,
                "exam_code": cert.code, "chunk_index": index,
                "content_category": content_category,
            })

        chroma_count, chroma_error_text = 0, None
        try:
            embeddings = await asyncio.to_thread(
                embedder.embed_batch, [c["content"] for c in chunks]
            )
            for chunk, embedding in zip(chunks, embeddings):
                chunk["embedding"] = embedding
            chroma_count = await asyncio.to_thread(chroma_retriever.index_chunks, chunks, cert.code)
        except Exception as exc:
            chroma_error_text = str(exc)
            logger.warning("Chroma indexing failed for %s: %s", source.url, exc)

        source_chunk_count = max(azure_count, chroma_count)
        source.chunk_count = source_chunk_count
        source.status = "indexed" if source_chunk_count else "index_failed"
        if source.status == "index_failed":
            err = (
                f"Neither Azure AI Search nor ChromaDB accepted chunks. "
                f"Azure: {azure_error or 'no chunks accepted'}; "
                f"ChromaDB: {chroma_error_text or 'no chunks accepted'}"
            )[:2000]
            source.error = err
            await db.commit()
            return 0, err
        elif source_chunk_count and (azure_count == 0 or chroma_count == 0):
            source.error = (
                f"Partial indexing. Azure AI Search: {azure_error or f'{azure_count} chunks accepted'}; "
                f"ChromaDB: {chroma_error_text or f'{chroma_count} chunks accepted'}"
            )[:2000]
        await db.commit()
        return source_chunk_count, source.error
    except Exception as exc:
        source.status = "failed"
        source.error = str(exc)[:2000]
        await db.commit()
        logger.exception("Source ingestion failed for %s: %s", source.url, exc)
        return 0, source.error


async def ingest_manual_source(code: str, source_id: int) -> None:
    """Re-run ingestion for a manual_url source (called as a background task)."""
    async with async_session_factory() as db:
        cert = await db.get(CertificationCatalogRow, code)
        source = await db.get(CertificationSourceRow, source_id)
        if cert is None or source is None or source.code != code:
            return
        chunks, _ = await _ingest_single_source(source, cert, None, db)
        cert.indexed_chunks = (cert.indexed_chunks or 0) + chunks
        if chunks and cert.lifecycle_status in ("provider_unsupported", "sources_not_found", "indexing_failed"):
            cert.lifecycle_status = "metadata_pending"
            cert.lifecycle_error = (
                "Content indexed from manual source. Set domains via Admin → Set Blueprint to mark as ready."
            )
        await db.commit()


async def ingest_file_source(code: str, source_id: int, file_path: str) -> None:
    """Index an uploaded file source into ChromaDB (called as a background task)."""
    import os
    from app.services.embedding.local_embedder import embedder
    from app.services.rag.chroma_retriever import chroma_retriever
    from app.services.indexing.file_parser import extract_text

    async with async_session_factory() as db:
        cert = await db.get(CertificationCatalogRow, code)
        source = await db.get(CertificationSourceRow, source_id)
        if cert is None or source is None or source.code != code:
            return

        source.status = "ingesting"
        source.error = None
        await db.commit()
        try:
            content_bytes = await asyncio.to_thread(
                lambda: open(file_path, "rb").read()
            )
            content = await asyncio.to_thread(extract_text, source.file_name or os.path.basename(file_path), content_bytes)
            source.content_hash = hashlib.sha256(content.encode()).hexdigest()
            source.status = "indexing"
            await db.commit()

            words = content.split()
            chunk_size, overlap = 512, 50
            chunks = []
            content_category = source.content_category or "pdf_guide"
            for start in range(0, len(words), chunk_size - overlap):
                section = words[start : start + chunk_size]
                if len(section) < 20:
                    break
                index = start // (chunk_size - overlap)
                chunk_id = f"{cert.code.lower()}-file-{source_id}-{index}"
                chunks.append({
                    "chunk_id": chunk_id, "content": " ".join(section),
                    "title": source.title or source.file_name or "",
                    "url": source.url, "exam_code": cert.code, "chunk_index": index,
                    "content_category": content_category,
                })

            chroma_count = 0
            try:
                embeddings = await asyncio.to_thread(
                    embedder.embed_batch, [c["content"] for c in chunks]
                )
                for chunk, embedding in zip(chunks, embeddings):
                    chunk["embedding"] = embedding
                chroma_count = await asyncio.to_thread(chroma_retriever.index_chunks, chunks, cert.code)
            except Exception as exc:
                logger.warning("Chroma file indexing failed for source %s: %s", source_id, exc)
                raise

            source.chunk_count = chroma_count
            source.status = "indexed" if chroma_count else "index_failed"
            if not chroma_count:
                source.error = "No content chunks were accepted by ChromaDB."
            cert.indexed_chunks = (cert.indexed_chunks or 0) + chroma_count
            if chroma_count and cert.lifecycle_status in (
                "provider_unsupported", "sources_not_found", "indexing_failed", "metadata_ready"
            ):
                cert.lifecycle_status = "metadata_pending"
                cert.lifecycle_error = (
                    "Content indexed from uploaded file. Set domains via Admin → Set Blueprint to mark as ready."
                )
            await db.commit()
        except Exception as exc:
            source.status = "failed"
            source.error = str(exc)[:2000]
            await db.commit()
            logger.exception("File source ingestion failed for source %s: %s", source_id, exc)


async def run_certification_lifecycle(code: str) -> None:
    from app.services.embedding.local_embedder import embedder
    from app.services.generation.generator import generator
    from app.services.indexing.indexer import indexer
    from app.services.rag.chroma_retriever import chroma_retriever

    async with async_session_factory() as db:
        row = await db.get(CertificationCatalogRow, code)
        if row is None:
            return
        claim = await db.execute(
            update(CertificationCatalogRow)
            .where(
                CertificationCatalogRow.code == code,
                CertificationCatalogRow.lifecycle_status.not_in(
                    ["ready", "discovering_sources", "ingesting_sources"]
                ),
            )
            .values(lifecycle_status="discovering_sources", lifecycle_error=None)
        )
        await db.commit()
        if claim.rowcount != 1:
            return
        await db.refresh(row)
        provider = _provider_for_input(row.code, row.name)
        if provider not in _SOURCE_SITEMAPS:
            await _set_lifecycle_error(
                db,
                row,
                "provider_unsupported",
                f"No automated source discovery is configured for provider '{provider.title()}'. Use Admin → Manage Sources to add study materials manually.",
            )
            return
        try:
            urls = await asyncio.to_thread(_discover_urls_sync, row.code, row.name, provider)
        except Exception as exc:
            await _set_lifecycle_error(db, row, "source_discovery_failed", str(exc))
            return

        if not urls:
            await _set_lifecycle_error(
                db,
                row,
                "sources_not_found",
                f"No relevant URLs found in the {provider} official sitemap for {row.code} / {row.name}.",
            )
            return

        row.lifecycle_status = "ingesting_sources"
        row.source_count = len(urls)
        await db.commit()
        host = _SOURCE_SITEMAPS[provider][1]
        successful_chunks = 0
        source_warnings: list[str] = []

        for url in urls:
            result = await db.execute(
                select(CertificationSourceRow).where(
                    CertificationSourceRow.code == code,
                    CertificationSourceRow.url == url,
                )
            )
            source = result.scalar_one_or_none()
            if source is None:
                source = CertificationSourceRow(code=code, url=url, status="discovered", content_category="url_content")
                db.add(source)
                await db.flush()

            chunk_count, err = await _ingest_single_source(source, row, host, db)
            successful_chunks += chunk_count
            if err:
                source_warnings.append(f"{url}: {err}")

        row.indexed_chunks = successful_chunks
        if successful_chunks:
            if row.metadata_source_url:
                row.lifecycle_status = "ready"
                row.lifecycle_error = (
                    f"Indexing warnings: " + "; ".join(source_warnings[:3])
                    if source_warnings else None
                )
            else:
                row.lifecycle_status = "metadata_pending"
                row.lifecycle_error = (
                    "Official content was indexed, but no certification study guide with "
                    "extractable domain objectives was found. Admin metadata review is required."
                )
        else:
            row.lifecycle_status = "indexing_failed"
            row.lifecycle_error = "; ".join(source_warnings[:5]) or "No content chunks were indexed."
        await db.commit()
        logger.info(
            "Certification lifecycle completed for %s: status=%s sources=%d chunks=%d",
            code, row.lifecycle_status, row.source_count, row.indexed_chunks,
        )


async def _set_lifecycle_error(
    db: AsyncSession, row: CertificationCatalogRow, status: str, error: str
) -> None:
    row.lifecycle_status = status
    row.lifecycle_error = error[:4000]
    await db.commit()
    logger.warning("Certification %s lifecycle stopped at %s: %s", row.code, status, error)
