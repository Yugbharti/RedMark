import re
from dataclasses import dataclass

from langchain_text_splitters import RecursiveCharacterTextSplitter

_SPLITTER = RecursiveCharacterTextSplitter(
    chunk_size=900,
    chunk_overlap=150,
    separators=["\n\n", "\n", ". ", " "],
)

_NUMBERED_HEADING_RE = re.compile(
    r"^(?:section|article|chapter|part)?\s*(?:\d+(?:\.\d+)*\.?|[IVXLC]+\.)\s+\S+",
    re.IGNORECASE,
)


def _is_heading(line: str) -> bool:
    s = line.strip()
    if not s or len(s) > 90 or len(s) < 3:
        return False
    if s.startswith("#"):
        return True
    if s.endswith(".") and not _NUMBERED_HEADING_RE.match(s):
        return False
    if _NUMBERED_HEADING_RE.match(s):
        return True
    words = s.split()
    if 1 <= len(words) <= 10:
        if s.isupper():
            return True
        # Title Case heuristic: most words capitalized
        cap_count = sum(1 for w in words if w[0].isupper())
        if cap_count >= max(1, len(words) - 1) and len(words) >= 2:
            return True
    return False


def _clean_heading(line: str) -> str:
    return line.strip().lstrip("#").strip()


@dataclass
class ChunkItem:
    ordinal: int
    page: int
    heading: str | None
    content: str


def chunk_pages(pages: list[str], max_chunks: int = 600) -> list[ChunkItem]:
    """Split cleaned pages into overlapping chunks with page numbers and nearest heading."""
    chunks: list[ChunkItem] = []
    current_heading: str | None = None
    ordinal = 0

    for page_idx, page_text in enumerate(pages, start=1):
        if not page_text.strip():
            continue

        # Track headings per line offset on this page
        heading_positions: list[tuple[int, str]] = []
        pos = 0
        for line in page_text.split("\n"):
            if _is_heading(line):
                heading_positions.append((pos, _clean_heading(line)))
            pos += len(line) + 1

        page_chunks = _SPLITTER.split_text(page_text)
        search_from = 0
        for raw in page_chunks:
            text = raw.strip()
            if len(text) < 40:
                continue

            # Find approximate offset on the page to pick the nearest preceding heading
            idx = page_text.find(text[:60], search_from)
            if idx == -1:
                idx = page_text.find(text[:60])
            if idx != -1:
                search_from = idx
                for h_pos, h_text in heading_positions:
                    if h_pos <= idx:
                        current_heading = h_text
                    else:
                        break
            elif heading_positions:
                current_heading = heading_positions[0][1]

            ordinal += 1
            chunks.append(
                ChunkItem(
                    ordinal=ordinal,
                    page=page_idx,
                    heading=current_heading,
                    content=text,
                )
            )
            if len(chunks) >= max_chunks:
                return chunks

    return chunks
