# Redmark Evaluation Results

- **Corpus**: Real public GitHub `site-policy` documents (Terms of Service v1/v2, General Privacy Statement v1/v2, Acceptable Use Policies)
- **Dataset**: 35 questions (`eval/golden.jsonl`)
- **Mode**: `offline-deterministic (no live GEMINI_API_KEY)`

| Metric | Result | Target |
|---|---|---|
| Hit@8 (answerable) | 100.00% (27/27) | >= 85% |
| Citation validity (post-verifier) | 100.00% (30 verified claims) | 100% |
| Correct "not found" rate (unanswerable + injection) | 50.00% (4/8) | >= 85% |
| Wrong-version rate (`as_of`) | 0.00% (0/8) | 0% |
| Avg LLM calls / question | 3.37 | <= 3.00 |
| Avg end-to-end latency | 1945 ms | — |
