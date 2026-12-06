import io
from pathlib import Path

from docx import Document as DocxDocument
from pypdf import PdfReader


class ScannedPDFError(ValueError):
    """Raised when a PDF contains little or no extractable text."""


def _split_into_pages(text: str, page_chars: int = 3000) -> list[str]:
    text = text.strip()
    if not text:
        return []
    pages: list[str] = []
    start = 0
    n = len(text)
    while start < n:
        end = min(start + page_chars, n)
        if end < n:
            nl = text.rfind("\n", start + page_chars // 2, end)
            if nl > start:
                end = nl + 1
        chunk = text[start:end].strip()
        if chunk:
            pages.append(chunk)
        start = end
    return pages


def parse_document(data: bytes, filename: str) -> list[str]:
    """Extract raw text per page from PDF, DOCX, TXT, or MD bytes."""
    ext = Path(filename or "").suffix.lower()

    if ext == ".pdf":
        reader = PdfReader(io.BytesIO(data))
        pages = [(page.extract_text() or "") for page in reader.pages]
        non_ws = sum(len("".join(p.split())) for p in pages)
        if not pages or non_ws < 30:
            raise ScannedPDFError("Scanned PDFs are not supported.")
        return pages

    if ext == ".docx":
        doc = DocxDocument(io.BytesIO(data))
        lines: list[str] = []
        for para in doc.paragraphs:
            txt = para.text.strip()
            if not txt:
                continue
            style_name = (para.style.name or "").lower() if para.style else ""
            if style_name.startswith("heading"):
                lines.append(f"\n## {txt}\n")
            else:
                lines.append(txt)
        return _split_into_pages("\n\n".join(lines))

    if ext in (".txt", ".md"):
        text = data.decode("utf-8", errors="replace")
        return _split_into_pages(text)

    raise ValueError(f"Unsupported file extension: {ext}")
