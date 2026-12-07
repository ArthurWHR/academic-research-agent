# Phase 4 — Knowledge Base, Embeddings and Hybrid Retrieval

Design for the RAG foundation that Phase 5 (cited answers) will build on. No new runtime
dependencies: SQLite, `node:sqlite`, Node's global `fetch`, and the existing task runner.

## 1. Scope

In scope:

- Knowledge bases (many-to-many with papers).
- An OpenAI-compatible embedding port and adapter.
- Per-paper indexing tasks with progress, cancellation and restart recovery.
- FTS5 keyword retrieval, vector cosine retrieval, and RRF fusion.
- A retrieval interface that returns everything a citation needs.
- A bilingual UI section plus a small retrieval debug surface.

Out of scope: answer generation (implemented separately in Phase 5, see
[phase5-answer.md](phase5-answer.md)), agent tools for RAG, ANN indexes, OCR, rerankers, explicit
data purge/GC, multi-user isolation.

**Local-first update:** a built-in knowledge base named `My Library` now backs the Library page.
Every paper registered in the Library (local upload or completed download) is added to it
automatically, so uploads are indexed without first creating a collection. It is hidden from the
Collections page and cannot be deleted; `GET /api/library` includes its per-paper index state
(`indexed / partial / pending / no_document / text_only`). Collections remain optional subsets that
share the same chunks and vectors.

## 2. Design decisions

### 2.1 Changing the embedding model

An embedding row is keyed by `(chunk_id, model_key)`. `model_key` is canonical and includes the
protocol, endpoint, model and configured dimensions, for example:

```
openai-compatible:v1:https://api.openai.com/v1:text-embedding-3-small@auto
```

Consequences:

- Changing model/endpoint/dimensions produces a different `model_key`; old vectors stay in the
  database and are simply invisible to retrieval, so switching back restores them without cost.
- Nothing is silently mixed: retrieval only reads rows for the active `model_key`, and rows whose
  `dimensions` disagree with the query vector are skipped with a warning.
- `Reindex` runs indexing for every paper in a knowledge base with the current model. Normal runs
  embed only missing chunks; a forced run re-embeds every chunk of the active document.
- Reparsing replaces chunk rows (new UUIDs), so their embeddings cascade-delete. A successful
  parse auto-enqueues indexing for papers that belong to at least one knowledge base.

### 2.2 Sharing, removal and deletion

Papers are global entities; knowledge-base membership is many-to-many.

| Action | Effect |
| --- | --- |
| Same paper in several KBs | One `chunks` set and one `embeddings` set per model, shared by all KBs |
| Remove from one KB | Delete that `knowledge_base_papers` row only; other KBs unaffected |
| Remove from Library | Soft-delete `library_items.removed_at`; KB membership, document, chunks and embeddings are untouched |
| Delete a KB | Membership rows cascade; chunks/embeddings stay (shared and reusable) |
| Reparse a paper | New document/chunks; old chunks cascade-delete their embeddings; old document versions become inactive |
| Remove from the last KB | Embeddings become invisible to retrieval (membership filter) but are kept for cheap re-adding |

Rationale: Library is a browsing collection, a KB is an index, and embeddings are expensive.
Destructive cleanup needs an explicit product action; Phase 4 does not silently delete user data.
Orphan vectors are filtered out by the active-document view and can be collected by a future
maintenance task.

### 2.3 Index task lifecycle

One task per `(paper, active document, model)` — not per KB, so adding a paper to a second KB
never duplicates embedding work.

- Kind: `index` (the existing `TaskKind`). Payload `{ paperId, force?: true }`.
- Idempotency key: `index:<paperId>:<documentId>:<modelKey>`. Forced runs omit the key (same
  pattern as forced reparse) so they always execute.
- Handler is idempotent: it embeds missing chunks in batches and writes each batch in its own
  transaction. An interrupted run keeps completed batches; a retry fills the gaps.
- Progress: `{ embedded, total, batches }` through `TaskRunner.report`.
- Cancellation: the `AbortSignal` is passed to the embedding HTTP call and checked between
  batches; the runner marks the task `canceled`. Partial vectors remain valid.
- Restart: `TaskRunner.recover()` requeues `queued`/`interrupted`; the handler re-checks existing
  vectors, so recovery is safe.
- Membership check at the start: if the paper is no longer in any KB, the task succeeds as a
  no-op rather than spending API calls.
- No embedding configuration: no task is enqueued; the KB runs in keyword-only mode. Adding a key
  later and clicking Reindex enables vectors.

### 2.4 Retrieval interface

The service returns citation-ready hits:

```ts
interface RetrievalHit {
  chunkId: string;
  documentId: string;
  fileId: string;          // for PDF preview at #page=N
  paperId: string;
  paperKey: string;
  title: string;
  authors: readonly PaperAuthor[];
  year?: number;
  venue?: string;
  text: string;            // original chunk text, no rewriting
  pageStart: number;
  pageEnd: number;
  sectionPath?: string;    // e.g. "3 Method > 3.2 Retrieval"
  charStart: number;
  charEnd: number;
  score: number;           // RRF score
  bm25?: number;
  cosine?: number;
}

interface RetrievalResult {
  mode: "hybrid" | "fts" | "vector";
  hits: readonly RetrievalHit[];
  warnings: readonly string[];
}
```

## 3. Data model (migration v3)

```sql
CREATE TABLE knowledge_bases (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL COLLATE NOCASE UNIQUE,
    description TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
) STRICT;

CREATE TABLE knowledge_base_papers (
    knowledge_base_id TEXT NOT NULL REFERENCES knowledge_bases(id) ON DELETE CASCADE,
    paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
    added_at TEXT NOT NULL,
    PRIMARY KEY (knowledge_base_id, paper_id)
) STRICT;

CREATE INDEX knowledge_base_papers_paper
    ON knowledge_base_papers(paper_id);

CREATE TABLE embeddings (
    chunk_id TEXT NOT NULL REFERENCES chunks(id) ON DELETE CASCADE,
    paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
    document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    model_key TEXT NOT NULL,
    dimensions INTEGER NOT NULL,
    vector BLOB NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (chunk_id, model_key)
) STRICT;

CREATE INDEX embeddings_model_paper ON embeddings(model_key, paper_id);
CREATE INDEX embeddings_model_document ON embeddings(model_key, document_id);

-- One active document per paper, matching DocumentRepository.findByPaperId():
-- prefer a ready parse, then the newest document (created_at, rowid as a stable tie-break).
CREATE VIEW active_documents AS
SELECT document_id, paper_id
FROM (
    SELECT
        id AS document_id,
        paper_id,
        ROW_NUMBER() OVER (
            PARTITION BY paper_id
            ORDER BY
                CASE WHEN status = 'ready' THEN 0 ELSE 1 END,
                created_at DESC,
                rowid DESC
        ) AS position
    FROM documents
)
WHERE position = 1;
```

Vectors are little-endian `Float32Array` buffers, normalised at write time so cosine similarity
is a dot product. The repository validates `vector.byteLength === dimensions * 4`.

## 4. Core interfaces

```ts
// domain/knowledge-base.ts
interface KnowledgeBase { id: string; name: string; description?: string;
    createdAt: string; updatedAt: string; }

type IndexState = "indexed" | "partial" | "pending" | "no_document" | "text_only";

interface KnowledgeBasePaper {
    paperId: string; paperKey: string; title: string; addedAt: string;
    documentId?: string; chunkCount: number; embeddedChunkCount: number;
    state: IndexState;
}

interface KnowledgeBaseSummary extends KnowledgeBase {
    paperCount: number; indexedPaperCount: number; pendingPaperCount: number;
}

// embedding/provider.ts
interface EmbeddingProvider {
    readonly id: string;
    readonly model: string;
    readonly modelKey: string;
    embed(texts: readonly string[], options?: { signal?: AbortSignal }):
        Promise<Float32Array[]>;
}

// rag/index-service.ts
interface IndexPaperInput {
    paperId: string;
    force?: boolean;
    signal?: AbortSignal;
    onProgress?: (progress: { embedded: number; total: number; batches: number }) => void;
}
interface IndexResult {
    documentId: string; modelKey: string;
    chunks: number; embedded: number; skipped: number;
}

// rag/hybrid-retriever.ts
interface RetrievalQuery {
    knowledgeBaseId: string;
    text: string;
    limit?: number;                 // default 10
    paperIds?: readonly string[];   // optional filter
}
```

Repositories:

- `KnowledgeBaseRepository`: `create`, `list` (with counts), `get`, `remove`, `addPaper`,
  `removePaper`, `listPapers`, `paperIds(kbId)`, `containsPaper(paperId)`, `activeDocumentIds(kbId)`.
- `EmbeddingRepository`: `upsertMany`, `embeddedChunkIds(modelKey, documentId)`,
  `iterateForKnowledgeBase(modelKey, kbId)`, `countForKnowledgeBase(modelKey, kbId)`.
- `RetrievalRepository`: `searchFts(kbId, match, limit)` (BM25 over `chunks_fts`, joined to KB
  membership and `active_documents`), plus chunk hydration by id.

The FTS SQL is the only place that has to know about the view and the join order:

```sql
SELECT c.id AS chunk_id, c.paper_id, c.document_id, bm25(chunks_fts) AS rank
FROM chunks_fts
JOIN chunks c ON c.pk = chunks_fts.rowid
JOIN knowledge_base_papers kp
    ON kp.paper_id = c.paper_id AND kp.knowledge_base_id = ?
JOIN active_documents ad ON ad.document_id = c.document_id
WHERE chunks_fts MATCH ?
ORDER BY rank ASC
LIMIT ?;
```

## 5. Embedding adapter

- OpenAI-compatible `POST {baseUrl}/embeddings`, body `{ model, input: string[] }`, response
  `data[].embedding` sorted by `index`.
- Uses global `fetch` (already proxied by `installProxyFromEnv`), with timeout, abort support,
  and retries for 429/5xx/timeouts (default 3 attempts, bounded exponential backoff, honours
  `Retry-After`).
- Rejects responses with wrong count, non-numeric values, or a dimension different from the
  configured `dimensions`.
- Batch size default 16 chunks; configurable.
- Errors carry `code` and `retryable` so the existing task runner persists useful failures.

## 6. Index pipeline

```
add paper to KB ──► KnowledgeBaseService.addPaper
                        ├─ INSERT OR IGNORE membership
                        └─ enqueueIndexPaper(paperId)
                                ├─ no embedding config ──► stop (text_only)
                                ├─ no ready document ─────► task fails: no_parsed_document
                                └─ task index(paperId, force?)
                                        ├─ verify membership still exists
                                        ├─ load active document + chunks
                                        ├─ existing = embeddedChunkIds(modelKey, documentId)
                                        ├─ for each batch of missing chunks:
                                        │     embed → validate → normalise → upsert
                                        │     report({ embedded, total, batches })
                                        └─ result { documentId, modelKey, chunks, embedded, skipped }
```

Successful parse hook (UI composition): after `ParseService.parseFile`, call
`indexer.enqueueForPaper(document.paperId)` when the paper belongs to a KB and a provider exists.
Reindex a KB: enqueue a forced task for every member paper with a ready document.

## 7. Retrieval pipeline

```
query ──► build FTS match ──► BM25 top-N ─┐
      └─► embed query ─────► cosine top-N ─┴─► RRF (k=60) ─► hydrate chunks/papers ─► hits
```

1. `buildFtsMatch` extracts Unicode letters/numbers, keeps at most 12 terms, and quotes each term
   (`"term" OR …`), so user punctuation can never break FTS5 syntax.
2. FTS candidates: `candidateLimit` 40 (constant for now), filtered by KB membership and the
   active-document view.
3. Vector candidates: only if a provider is configured and the KB has rows for the active
   `model_key`; the query is embedded once. Rows are scanned with `StatementSync.iterate()` and
   scored by dot product; vectors with mismatched dimensions are skipped and reported as a
   warning. Scores are kept in an array and sorted (O(N log N)); the scan itself is O(N·d).
   With the target scale (≤ ~200k chunks) this is acceptable; an ANN/`sqlite-vec` adapter can be
   added behind the same port later.
4. RRF: `score = Σ 1 / (60 + rank)` across the BM25 and cosine rankings; dedupe by `chunkId`.
5. Hydrate the chunks and papers in one query each, then order by fused score. `mode` is
   `hybrid` when both lists ran, `fts` when no vectors/provider, `vector` when FTS produced no
   usable terms but vectors did.
6. Query embedding failure degrades to FTS with a warning instead of failing the request.

## 8. Configuration

Embedding is enabled only when both `RESEARCH_EMBEDDING_BASE_URL` and
`RESEARCH_EMBEDDING_MODEL` are set. The API key is optional, so local OpenAI-compatible servers
(Ollama, LM Studio) work.

| Variable | Default | Meaning |
| --- | --- | --- |
| `RESEARCH_EMBEDDING_BASE_URL` | unset | e.g. `https://api.openai.com/v1` or `http://127.0.0.1:11434/v1` |
| `RESEARCH_EMBEDDING_MODEL` | unset | e.g. `text-embedding-3-small`, `bge-m3` |
| `RESEARCH_EMBEDDING_API_KEY` | unset | bearer token; omitted when empty |
| `RESEARCH_EMBEDDING_DIMENSIONS` | auto | expected vector size; mismatch is an error |
| `RESEARCH_EMBEDDING_BATCH_SIZE` | `16` | chunks per request |
| `RESEARCH_EMBEDDING_TIMEOUT_MS` | `30000` | per-request timeout |

`modelKey` includes protocol version, endpoint, model and dimensions; credentials are rejected in
the URL and never included in the key or logs.

## 9. API and UI

Mutating routes keep the existing POST + Origin + session rules.

| Route | Purpose |
| --- | --- |
| `GET /api/knowledge-bases` | List with paper/indexed/pending counts (includes `isDefault`) |
| `POST /api/uploads` | Raw PDF body + URI-encoded `x-file-name`; registers, parses and indexes a local file |
| `POST /api/knowledge-bases/create` | `{ name, description? }`; duplicate name → 409 |
| `POST /api/knowledge-bases/remove` | `{ knowledgeBaseId }` |
| `GET /api/knowledge-bases/:id` | Detail: papers with `state`, counts, embedding mode |
| `POST /api/knowledge-bases/papers/add` | `{ knowledgeBaseId, paperKeys[] }`; idempotent |
| `POST /api/knowledge-bases/papers/remove` | `{ knowledgeBaseId, paperKey }` |
| `POST /api/knowledge-bases/reindex` | `{ knowledgeBaseId, force? }`; returns enqueued count |
| `POST /api/knowledge-bases/retrieve` | `{ knowledgeBaseId, query, limit? }` → `RetrievalResult` |
| `GET /api/tasks?kind=index&limit=20` | Recent index tasks and errors |

UI (bilingual, sidebar + workspace):

- **My Library** is the primary page: multi-file PDF upload with automatic parse/chunk/embed/index,
  per-paper index state (`Indexed / Partial / Pending / No parsed PDF / Keyword only`), and a
  hybrid search box over the built-in `My Library` knowledge base.
- **Collections** page: create/select a KB, list member papers, add papers from the Library,
  remove, Reindex. The built-in base is hidden and cannot be deleted.
- A mode badge derived from the session: `Hybrid` or `Keyword only`.
- Retrieval hits show title, pages, section path, snippet, and a Preview link to
  `/api/files/:fileId#page=<pageStart>`.
- Recent index task errors so failed embeddings are visible without a separate task panel.
- **Search Papers** remains the auxiliary path for academic search and explicit PDF download;
  downloaded papers enter My Library and are indexed automatically.

## 10. Error handling

| Condition | Task / response | Retryable |
| --- | --- | --- |
| No embedding config | No task; KB state `text_only` | — |
| No ready parsed document | `no_parsed_document` | no |
| Rate limit / 5xx / timeout | `embedding_rate_limited` / `embedding_unavailable` | yes |
| 401/403 | `embedding_unauthorized` | no |
| Bad JSON / wrong vector count / dimension mismatch | `embedding_invalid_response` | no |
| Canceled signal | Task `canceled`; partial vectors kept | — |
| Paper removed from all KBs mid-run | Task succeeds as no-op | — |
| Query embedding fails | FTS result + warning | — |
| FTS syntax/empty terms | Empty FTS list; vector path still works | — |
| Duplicate KB name / membership | 409 / idempotent no-op | — |

## 11. Test plan (all offline)

- `migrations`: fresh v3; upgrade v2 → v3; view picks the ready/latest document; cascades.
- `knowledge-base-repository`: create/list/dedupe name, membership idempotency, remove one KB
  leaves other memberships, counts and states, paper in multiple KBs.
- `embedding-repository`: BLOB round-trip, dimensions validation, model isolation, force overwrite,
  cascade on chunk/document delete, iterate for a KB.
- `openai-compatible`: request shape, batch order, optional key, 429 retry, abort, bad response,
  dimension mismatch (fake fetch, no network).
- `index-service`: only missing chunks embedded, progress callbacks, partial failure then resume,
  forced run, no provider → no work, no document → typed failure, membership revoked mid-run.
- `task-runner` integration: index task succeed/fail/cancel/recover; idempotency key behavior.
- `retrieval`: FTS-only; vector-only; RRF ordering on fixed rankings; KB filter; active document
  filter (old parse version ignored); page/section/fileId present; empty/punctuation/injection
  query; query embedding failure fallback; dimension mismatch warning.
- `ui-server`: new routes require session + exact Origin; create/add/remove/reindex/retrieve.
- `rag-integration`: fake OpenAI-compatible HTTP server + synthetic PDF: ingest → parse → index →
  retrieve, verify chunk/page/section and that no network is used outside the fake server.

Acceptance: `npm run typecheck`, `npm test`, plus a runtime smoke of the UI with the fake embedding
server.

## 12. Implementation order

1. Migration v3 + domain types + repositories (+ tests).
2. Embedding provider/adapter/factory (+ tests).
3. KnowledgeBaseService and IndexService, task wiring, parse-success hook (+ tests).
4. Retrieval: FTS, vector scan, RRF, hydration (+ tests).
5. Server routes, UI section, session mode badge (+ tests).
6. README/NOTES, `.env.example`, runtime smoke.

## 13. Known limits

- Brute-force vector scan is intentional for Phase 4; it is linear in KB size.
- FTS5 is keyword-oriented; multilingual/semantic queries rely on the vector path.
- No automatic GC of orphan embeddings or inactive documents; retrieval filters them.
- Reparse invalidates chunk IDs; reindexing is automatic but costs embedding calls.
