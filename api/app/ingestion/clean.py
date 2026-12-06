import re
import unicodedata
from collections import Counter


def clean_pages(pages: list[str]) -> list[str]:
    """Normalize Unicode, de-hyphenate line breaks, drop repeated headers/footers, and collapse whitespace."""
    normalized_pages: list[list[str]] = []
    line_doc_freq: Counter[str] = Counter()

    for page in pages:
        text = unicodedata.normalize("NFKC", page)
        text = text.replace("\r\n", "\n").replace("\r", "\n")
        # Fix hyphenated line breaks across lines
        text = re.sub(r"(\w)-\n(\w)", r"\1\2", text)
        lines = [line.strip() for line in text.split("\n")]
        normalized_pages.append(lines)

        unique_lines = {ln for ln in lines if ln and len(ln) <= 120}
        for ln in unique_lines:
            line_doc_freq[ln] += 1

    repeated_lines: set[str] = set()
    if len(pages) >= 3:
        threshold = len(pages) * 0.5
        repeated_lines = {ln for ln, count in line_doc_freq.items() if count > threshold}

    cleaned: list[str] = []
    for lines in normalized_pages:
        kept = [ln for ln in lines if ln not in repeated_lines]
        joined = "\n".join(kept)
        # Collapse 3+ newlines to paragraph break and multiple spaces/tabs to single space
        joined = re.sub(r"[ \t]+", " ", joined)
        joined = re.sub(r"\n{3,}", "\n\n", joined)
        cleaned.append(joined.strip())
    return cleaned
