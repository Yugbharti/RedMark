import difflib
import re

from app.agent.schemas import ClaimIn, VerifiedCitation
from app.retrieval.hybrid import SearchResult

_NUM_RE = re.compile(r"\d+(?:[.,:/-]\d+)*")


def _normalize(text: str) -> str:
    return " ".join(text.lower().split())


def _quote_matches_chunk(quote: str, chunk_text: str, max_fuzz: float = 0.02) -> bool:
    """Return True if normalized quote appears in normalized chunk_text within <= 2% fuzzy tolerance."""
    nq = _normalize(quote)
    nc = _normalize(chunk_text)
    if len(nq) < 8 or not nc:
        return False
    if nq in nc:
        return True

    # Sliding window fuzzy check for <= 2% difference (e.g., minor punctuation/hyphenation)
    q_len = len(nq)
    if q_len > len(nc) + max(2, int(q_len * max_fuzz)):
        return False

    best_ratio = 0.0
    step = max(1, q_len // 10)
    for start in range(0, max(1, len(nc) - q_len + 1), step):
        window = nc[start : start + q_len]
        ratio = difflib.SequenceMatcher(None, nq, window).ratio()
        if ratio > best_ratio:
            best_ratio = ratio
            if best_ratio >= 1.0 - max_fuzz:
                return True
    return best_ratio >= 1.0 - max_fuzz


def _numbers_preserved(claim_text: str, quote: str) -> bool:
    """Ensure every number/date token in claim_text also appears in quote."""
    quote_norm = _normalize(quote)
    quote_nums = set(_NUM_RE.findall(quote_norm))
    for num in _NUM_RE.findall(_normalize(claim_text)):
        if num in quote_nums or num in quote_norm:
            continue
        return False
    return True


def verify_claims(
    claims: list[ClaimIn],
    passage_map: dict[str, SearchResult],
) -> tuple[list[VerifiedCitation], int]:
    """Verify every claim's quote against its cited passage. Returns (verified, dropped_count)."""
    verified: list[VerifiedCitation] = []
    dropped = 0

    for claim in claims:
        pid = claim.passage_id.strip().upper()
        passage = passage_map.get(pid)
        if passage is None:
            dropped += 1
            continue
        if not _quote_matches_chunk(claim.quote, passage.content):
            dropped += 1
            continue
        if not _numbers_preserved(claim.text, claim.quote):
            dropped += 1
            continue

        verified.append(
            VerifiedCitation(
                index=len(verified) + 1,
                passage_id=pid,
                chunk_id=passage.chunk_id,
                document_id=passage.document_id,
                document_title=passage.document_title,
                version_number=passage.version_number,
                version_label=passage.version_label,
                effective_from=passage.effective_from,
                is_current=passage.is_current,
                page=passage.page,
                heading=passage.heading,
                quote=claim.quote.strip(),
                claim_text=claim.text.strip(),
            )
        )

    return verified, dropped
