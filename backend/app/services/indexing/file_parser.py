"""Extract plain text from uploaded course content files."""


def extract_text(filename: str, content_bytes: bytes) -> str:
    ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    if ext in ("txt", "md"):
        return content_bytes.decode("utf-8", errors="ignore")
    if ext in ("html", "htm"):
        from bs4 import BeautifulSoup
        # lxml raises [Errno 22] on Windows for some encodings; fall back to html.parser
        try:
            soup = BeautifulSoup(content_bytes, "lxml")
        except Exception:
            soup = BeautifulSoup(content_bytes, "html.parser")
        for tag in soup(["script", "style", "nav", "footer"]):
            tag.decompose()
        return soup.get_text(separator="\n", strip=True)
    if ext == "pdf":
        import io
        try:
            import pypdf
        except ImportError as e:
            raise ValueError("pypdf is required to parse PDF files. Run: pip install pypdf>=4.0.0") from e
        reader = pypdf.PdfReader(io.BytesIO(content_bytes))
        return "\n\n".join(page.extract_text() or "" for page in reader.pages).strip()
    if ext == "docx":
        import io
        try:
            from docx import Document
        except ImportError as e:
            raise ValueError("python-docx is required to parse DOCX files. Run: pip install python-docx>=1.1.0") from e
        doc = Document(io.BytesIO(content_bytes))
        return "\n".join(p.text for p in doc.paragraphs if p.text.strip())
    raise ValueError(f"Unsupported file type: .{ext}. Supported types: txt, md, html, htm, pdf, docx")
