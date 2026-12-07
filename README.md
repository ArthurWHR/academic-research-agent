# Academic Research Agent

[简体中文](README.zh-CN.md)

A modular academic research workspace built on top of Pi. The core workflow is **local-first**: upload your own PDFs, then let the agent parse, chunk, embed and index them into a personal library. Academic search and open-access download remain available as an auxiliary path.

The project lives outside the Pi monorepo on purpose: it consumes published `@earendil-works/*` packages and keeps its own release, checks, and dependency policy.

## Scope

Implemented:

- A provider-neutral `Paper` domain model.
- A `SearchProvider` contract with two implementations: OpenAlex (default, no key) and Semantic Scholar (enabled when a key is configured).
- A `SearchService` that fans out to providers, keeps partial results, de-duplicates, ranks, and paginates.
- A `paper_search` tool for `@earendil-works/pi-agent-core`.
- A minimal agent assembly and three CLI entry points.
- A `DownloadService` that plans, validates and executes an approved batch of PDF downloads.
- A local Web UI with a Cursor-style sidebar: Dashboard, My Library, Search Papers and Collections.
- Multi-file local PDF upload with magic-byte validation, SHA-256 deduplication, automatic parse/chunk/embed/index, and a built-in **My Library** index; search is the secondary entry point.
- A SQLite store (`./data/research.db`) for papers, downloaded files, library items, persisted search snapshots and task state; the Phase 2 manifest is imported once on first run.
- A Library view listing downloaded papers with file metadata and a soft-remove action.
- PDF parsing with `unpdf`: page-preserving text extraction, heuristic section detection, and section-aware chunks stored in `documents / document_pages / sections / chunks` with FTS5.
- Knowledge bases with many-to-many membership, OpenAI-compatible embeddings, per-paper indexing tasks, and hybrid BM25 + vector retrieval fused with RRF; without an embedding key the same bases run keyword-only.
- Cited research chat: retrieval-grounded answers, validated chunk citations, SSE streaming, persisted conversations, and clickable PDF page links.
- A small in-process task runner that parses in a worker thread and indexes embeddings; parse and index status are visible and retryable.
- URL safety checks (private addresses, redirects, DNS pinning), bounded streaming, PDF magic-byte validation, atomic placement, and a JSONL manifest.
- Offline tests: fake providers, recorded fixtures, injected HTTP, a local fake HTTP server, and no network.

Not implemented:

- An agent-facing RAG tool (Research Chat is UI-only for now).
- OCR for scanned PDFs; those are reported as `no_text`.
- ANN vector indexes; retrieval currently scans vectors in SQLite and logs scan counts and timings.
- Caching or resumable downloads.
- Remote access or multi-user accounts.

## Architecture

Dependencies point downward. The domain and search core do not import Pi.

```
src/cli/             CLI entry points
  search.ts            direct search command
  agent.ts             pi-agent-core agent command
  ui.ts                local Web UI command

src/tools/           Pi boundary
  paper-search.ts      AgentTool adapter

src/search/          orchestration
  provider.ts          SearchProvider contract and typed errors
  service.ts           fan-out, partial failure, de-duplication, ranking, slicing
  dedupe.ts            identity keys and metadata merge
  rank.ts              Ranker interface (provider order for now)
  factory.ts           provider wiring
  providers/
    openalex.ts                request, error mapping, wire -> domain
    openalex.types.ts          wire schema and validation
    semantic-scholar.ts        request, error mapping, wire -> domain
    semantic-scholar.types.ts  wire schema and validation

src/download/        PDF download
  fetcher.ts           PdfFetcher contract
  fetch-pdf.ts         streaming HTTP, redirects, timeouts, retries
  url-guard.ts         scheme, DNS, private-address and redirect validation
  finalize.ts          exclusive atomic placement
  manifest.ts          append-only JSONL index
  errors.ts            DownloadFailure and mapping
  service.ts           planning, dedupe, conflicts, execution, events

src/ui/              local Web UI
  server.ts            loopback server, token auth, API, SSE, upload endpoint, file serving
  public/              zero-build sidebar + workspace HTML/CSS/JS

src/store/           persistence
  database.ts          SQLite connection and nested transactions
  migrations.ts        ordered schema migrations
  *-repository.ts      papers, files, library, searches, tasks, documents, chunks,
                       knowledge bases, embeddings, retrieval
  manifest-import.ts   one-time Phase 2 manifest import

src/library/         library use cases
  library-service.ts   register papers/files/uploads, list, soft remove, index hooks

src/parse/           PDF parsing and chunking
  parser.ts            PdfParser contract and typed errors
  unpdf-parser.ts      unpdf/pdf.js adapter with page and heading extraction
  chunker.ts           page- and section-aware chunking
  parse-service.ts     read file, parse, chunk, persist
  parse-worker.ts      worker-thread entry
  worker-parser.ts     main-thread worker wrapper

src/tasks/           in-process durable task runner
  task-runner.ts       queue, concurrency, cancellation, restart recovery

src/embedding/       embedding port and OpenAI-compatible adapter
  provider.ts          EmbeddingProvider, canonical model key, endpoint normalization
  openai-compatible.ts /embeddings client with batching, retries and validation
  factory.ts           provider wiring (missing config -> keyword-only mode)

src/knowledge/       knowledge base use cases
  knowledge-base-service.ts  membership, states, add/remove, reindex, built-in My Library

src/rag/             retrieval and indexing
  index-service.ts     batch embeddings for the active document, stale-write guard
  hybrid-retriever.ts  BM25 + vector scan, RRF fusion, citation-ready hits, scan metrics
  fts-query.ts         safe FTS5 MATCH construction
  rrf.ts               reciprocal rank fusion

src/answer/          cited answers
  model.ts             ChatModel streaming port and typed failures
  pi-chat-model.ts     OpenCode Go adapter (Pi provider, session header)
  answer-service.ts    retrieve, prompt, stream, validate, persist
  citations.ts         [n] extraction and snapshot validation
  prompt.ts            source-fenced RAG prompt

src/domain/          pure data
  paper.ts             Paper, Author, Identifiers, PdfCandidate
  query.ts             SearchQuery, SearchPage, limits
  identifiers.ts       DOI/arXiv/OpenAlex normalization and stable keys
  pdf.ts               PDF URL normalization for duplicate detection
  download.ts          download plan, result and error types
  download-path.ts     filename, subdirectory and root containment rules
  document.ts          document versions, sections and parse status
  chunk.ts             chunk drafts and persisted chunks
  task.ts              durable task kinds, statuses and payloads
  search-snapshot.ts   persisted search results and candidate ids
  knowledge-base.ts    knowledge base and index states
  retrieval.ts         retrieval hits and scan metrics
  answer.ts            conversations, cited answers and stream events

src/transport/       infrastructure
  http.ts              fetch injection, timeout, bounded body, retries (search JSON only)
  proxy.ts             standard proxy env + Windows Internet Settings discovery

src/config.ts        environment parsing
src/agent.ts         pi-agent-core assembly
src/index.ts         public exports
```

Why the split:

- `domain` can be tested and reused without HTTP or Pi.
- `providers` translate one API into `Paper`; they do not retry, rank, or merge.
- `service` owns cross-provider behavior; it does not know any API shape.
- `tools` only validates arguments and formats output; it contains no search logic.
- `transport` owns retries and timeouts for search JSON; providers map HTTP failures to typed `ProviderError`s.
- `download` is a separate port/adapter: planning is pure, execution streams bytes, and the UI only sends candidate ids.
- `ui` is an adapter over search, download and library: it never accepts URLs or filesystem paths from the browser; uploads carry bytes and a filename header, and all storage paths are derived server-side.

See [docs/phase2-download.md](docs/phase2-download.md) for the download threat model, failure matrix, and API. See [NOTES.md](NOTES.md) for a handover note covering design patterns, implicit ordering assumptions, provider configuration, and known rough edges.

## Setup

Requires Node 22.19 or newer; this checkout is developed and tested on Node 26.14.0. Node does not need a virtual environment: `node_modules` is project-local. Portability comes from a pinned Node version, a lockfile, and `npm ci`.

```bash
# With fnm, nvm, or asdf: .nvmrc and .node-version pin Node 26.14.0.
npm install
npm test
npm run typecheck
```

Other machines:

```bash
nvm use
npm ci
```

`npm ci` requires `package-lock.json`. Commit it after the first install.

## Environment

| Variable | Default | Purpose |
| --- | --- | --- |
| `OPENALEX_BASE_URL` | `https://api.openalex.org` | Override for a proxy or test server |
| `OPENALEX_MAILTO` | unset | Contact email for the OpenAlex polite pool; optional |
| `OPENALEX_API_KEY` | unset | OpenAlex key with its own daily budget; strongly recommended in 2026 |
| `SEMANTIC_SCHOLAR_API_KEY` | unset | Enables Semantic Scholar as a second source |
| `SEMANTIC_SCHOLAR_BASE_URL` | `https://api.semanticscholar.org` | Override for a proxy or test server |
| `RESEARCH_HTTP_TIMEOUT_MS` | `15000` | Per-attempt timeout |
| `RESEARCH_HTTP_MAX_ATTEMPTS` | `3` | Retries for 429/5xx and network failures |
| `RESEARCH_DEFAULT_LIMIT` | `10` | Default results per search |
| `HTTPS_PROXY` / `HTTP_PROXY` | unset | Outbound proxy for search APIs and PDF downloads; `NO_PROXY` is honored |
| `RESEARCH_USE_SYSTEM_PROXY` | `1` on Windows | Follow the Windows Internet Settings proxy when no proxy variables are set |
| `RESEARCH_PROVIDER` | `anthropic` | Provider used by `npm run agent`: `anthropic`, `deepseek` or `opencode-go` |
| `RESEARCH_MODEL` | per provider | Model used by `npm run agent`; defaults to `claude-sonnet-5-5`, `deepseek-flash` or `deepseek-v4.1-flash` |
| `ANTHROPIC_API_KEY` | unset | Needed only when `RESEARCH_PROVIDER=anthropic` |
| `DEEPSEEK_API_KEY` | unset | Needed only when `RESEARCH_PROVIDER=deepseek` (DeepSeek official API) |
| `OPENCODE_API_KEY` | unset | Needed when `RESEARCH_PROVIDER=opencode-go` (OpenCode Go subscription) |
| `RESEARCH_ANSWER_PROVIDER` | agent provider | Override the provider used by Research Chat |
| `RESEARCH_ANSWER_MODEL` | agent model | Override the model used by Research Chat |
| `RESEARCH_ANSWER_TOP_K` | `10` | Retrieved chunks per answer (1-20) |
| `RESEARCH_ANSWER_MAX_CONTEXT_CHARS` | `12000` | Source context budget |
| `RESEARCH_ANSWER_MAX_TOKENS` | `1200` | Answer token budget |
| `RESEARCH_ANSWER_TIMEOUT_MS` | `60000` | Per-answer timeout |
| `RESEARCH_ANSWER_TEMPERATURE` | `0.2` | Sampling temperature |
| `RESEARCH_DOWNLOAD_ROOT` | `./downloads` | Download root, relative to the directory where `npm run ui` starts; the UI only accepts subdirectories |
| `RESEARCH_DOWNLOAD_CONCURRENCY` | `2` | Total concurrent downloads (1-8) |
| `RESEARCH_DOWNLOAD_MAX_BYTES` | `104857600` | Per-file limit (100 MB); also caps local PDF uploads |
| `RESEARCH_DOWNLOAD_TIMEOUT_MS` | `60000` | Total per-attempt timeout |
| `RESEARCH_DOWNLOAD_IDLE_TIMEOUT_MS` | `15000` | Idle read timeout |
| `RESEARCH_DOWNLOAD_CONFLICT` | `rename` | `rename` or `skip` when a destination exists |
| `RESEARCH_DATA_DIR` | `./data` | Local data directory for the SQLite database |
| `RESEARCH_DB_PATH` | `<dataDir>/research.db` | Override the database file |
| `RESEARCH_PARSE_MAX_PAGES` | `500` | Reject PDFs above this page count; scanned PDFs are reported, not OCR'd |
| `RESEARCH_EMBEDDING_BASE_URL` | unset | OpenAI-compatible base URL, e.g. `https://api.openai.com/v1`; unset = keyword-only |
| `RESEARCH_EMBEDDING_MODEL` | unset | Embedding model id, required with the base URL |
| `RESEARCH_EMBEDDING_API_KEY` | unset | Bearer token; optional for local servers |
| `RESEARCH_EMBEDDING_DIMENSIONS` | auto | Expected vector size; mismatches are rejected |
| `RESEARCH_EMBEDDING_BATCH_SIZE` | `16` | Chunks per embeddings request |
| `RESEARCH_EMBEDDING_TIMEOUT_MS` | `30000` | Per-request timeout |
| `RESEARCH_EMBEDDING_MAX_ATTEMPTS` | `3` | Retries for 429/5xx/timeouts |
| `RESEARCH_UI_PORT` | `4317` | Local UI port; the server binds `127.0.0.1` only |

Put these in `.env.local` at the repository root. It is git-ignored and loaded automatically by `npm run agent`, `npm run search`, and `npm run ui`; `.env.example` is the committed template. Shell variables set explicitly take precedence over the file.

The models and parameters currently used on the development machine are recorded in [docs/current-setup.md](docs/current-setup.md), including the local Ollama `bge-m3` embedding setup and the recovery steps for a new machine.

## Providers

- **OpenAlex** is always enabled and needs no key. It returns DOIs, OpenAlex IDs, PubMed IDs, reconstructed abstracts, citation counts, topics, and open-access PDF links. `OPENALEX_MAILTO` moves requests into its polite pool. Since 2026 OpenAlex charges a shared daily budget to unkeyed callers (per network IP), which commonly surfaces as HTTP 429; set `OPENALEX_API_KEY` from <https://openalex.org/settings/api> to get a separate daily budget.
- **Semantic Scholar** is added only when `SEMANTIC_SCHOLAR_API_KEY` is set. It enriches OpenAlex records through DOI/arXiv de-duplication. Without a key its shared pool returns 429 frequently, so it stays off by default.

Provider failures never fail the whole search. If Semantic Scholar is enabled and fails, OpenAlex results still come back with a typed error listed alongside them.

For interactive searches the HTTP client gives up immediately when a server asks for a wait longer than 5 seconds instead of retrying into the same rate limit, and the UI server enforces a 30-second overall deadline. The page therefore always leaves the "Searching…" state and reports the typed error (for example `openalex (rate_limited)`).

## Local-first workflow

The primary entry point is upload, not search:

```
choose/drop PDFs → POST /api/uploads → validate %PDF- and SHA-256
  → <downloadRoot>/uploads/<sha256>.pdf → manifest + Library
  → parse worker → section-aware chunks → FTS5
  → optional embeddings → built-in My Library index
```

- Files are stored by content hash, so re-uploading the same bytes is idempotent. The original filename becomes the paper title.
- Parsing and chunking run automatically. Chunks target ~3,200 characters, never cross section boundaries, keep page ranges and section paths, and carry up to 400 characters of overlap. Details: [chunker.ts](src/parse/chunker.ts).
- Every Library paper is added to the built-in **My Library** knowledge base, including papers downloaded from search. Removing a paper from the Library removes it from this index but keeps files, chunks, vectors and other collections.
- Embeddings are optional. With `RESEARCH_EMBEDDING_BASE_URL` + `RESEARCH_EMBEDDING_MODEL` the pipeline calls an OpenAI-compatible `/embeddings` endpoint and retrieval becomes hybrid. Without them the same index runs keyword-only. Local servers need no key; hosted services usually need `RESEARCH_EMBEDDING_API_KEY`.
- Vectors are keyed by canonical endpoint + model + dimensions, so changing the model creates a separate index instead of mixing vectors.

The design and data model are in [docs/phase4-rag.md](docs/phase4-rag.md).

## Run

Search without a model key (OpenAlex works without a key, but `OPENALEX_API_KEY` is recommended):

```bash
npm run search -- "retrieval augmented generation" --limit 5
npm run search -- "graph neural networks" --year-from 2022 --open-access --sort citationCount
```

Set `SEMANTIC_SCHOLAR_API_KEY` to add Semantic Scholar as a second source. Results from both providers are merged and de-duplicated by DOI/arXiv id.

Run the agent (provider and key come from `.env.local`):

```bash
npm run agent -- "Find recent papers about retrieval evaluation and summarize the top three."
```

To use a different provider for one run, override on the command line:

```bash
RESEARCH_PROVIDER=anthropic npm run agent -- "Find recent papers about retrieval evaluation."
```

OpenCode Go uses its own provider id and key; the base URL and required `x-opencode-session` header are built into the Pi adapter:

```env
RESEARCH_PROVIDER=opencode-go
RESEARCH_MODEL=deepseek-v4.1-flash
OPENCODE_API_KEY=oc_sk_...
```

The agent can call only `paper_search` in this phase. It cannot download or parse a PDF.

Start the local Web UI:

```bash
npm run ui
# or, without opening a browser:
npm run ui -- --no-open
```

The terminal prints a loopback URL with a startup token in its fragment. Open it to enter the workspace. The sidebar switches between Dashboard, My Library, Search Papers and Collections; the language selector in the sidebar switches the interface between English and 中文, and the choice is remembered.

**My Library is the core path.** Choose or drag several PDFs at once. Each file is checked for the `%PDF-` magic bytes, stored by SHA-256 under `<downloadRoot>/uploads/`, registered as a paper (title from the filename), added to the built-in **My Library** index, and queued for parsing. Parsing runs in a worker thread, then chunking, embedding and indexing follow automatically. Duplicate bytes resolve to the same paper and file. `Reparse` queues the same file again; scanned PDFs without an extractable text layer are reported, not silently indexed.

**Search Papers is the auxiliary path.** Search, tick PDF candidates, choose an optional subdirectory, review the server-built plan, and confirm. Downloads never start until that confirmation. Completed downloads also enter My Library and are parsed/indexed automatically.

Every paper in My Library is searchable from the Library page. Retrieval fuses FTS5 BM25 with vector cosine via RRF; hits show the paper, page range, section path, original passage and a PDF link at `#page=N`. Without embedding configuration the built-in index runs in keyword-only mode. Retrieval metrics are logged and returned by the API.

**Collections** are additional knowledge bases. Create one, add papers from My Library, and watch each row move through `Pending / Partial / Indexed / No parsed PDF`; `Reindex` forces the current model to recompute. Collections are subsets: a paper can be in several, and vectors are shared. The built-in My Library index cannot be deleted. Index failures appear in the Collections page via `GET /api/tasks?kind=index`.

**Research Chat** answers only from My Library or a selected collection. It retrieves the top chunks, streams an answer, and validates every `[n]` marker against the retrieved sources before saving. Each citation carries the paper, page range, section path, quote and `fileId`; clicking it opens the PDF at that page. Conversations are persisted in SQLite. If the library does not support an answer, the assistant refuses instead of using outside knowledge.

Each vector scan logs `[retrieval] vectors scanned=… scored=… skipped=… candidates=… duration=…ms`, and the same metrics are returned by the retrieval API. This is the evidence for deciding whether an ANN index is needed later.

The first run imports an existing `<downloadRoot>/.manifest.jsonl` into SQLite. After that the database is the query source; the manifest remains an append-only export/audit file.

Outbound requests use `HTTPS_PROXY`/`HTTP_PROXY`/`NO_PROXY` when set. On Windows, if no proxy variables are set, the app follows the system proxy from Internet Settings, so downloads take the same network route as the browser. The startup banner prints the proxy in use; set `RESEARCH_USE_SYSTEM_PROXY=0` to force direct connections.

## Download semantics

- **Explicit plan**: the service builds filenames, duplicate checks, and conflict handling without touching the network. Execution starts only from an approved plan.
- **Server-owned URLs**: the UI sends candidate ids scoped to one search snapshot. The browser can never submit a URL or an absolute path.
- **Duplicates**: normalized URL first, then SHA-256, then `paperKey`. Same paper with the same bytes is skipped; identical bytes from another paper are kept and flagged `duplicate_content_other_paper`.
- **Conflicts**: `rename` produces `name (2).pdf`; `skip` leaves the existing file alone. Nothing is overwritten. `force` picks a new name instead of overwriting.
- **Validation**: only `http`/`https`; loopback, private, link-local, CGNAT, metadata and reserved addresses are rejected; DNS is resolved and pinned per hop; redirects are revalidated and capped at five.
- **Content**: bodies are streamed to a `.part` file with a byte limit and idle timeout; the file must contain `%PDF-` in its first 1024 bytes; failures delete the temp file.
- **Placement**: `link`/`COPYFILE_EXCL` into the destination, so an existing file is never overwritten. Successful downloads are appended to `<root>/.manifest.jsonl` with URL, final URL, hash, size, license, and relative path.
- **Failure model**: every failed item has a typed code and retryability flag; one failure does not stop the rest. Cancellation aborts in-flight requests, removes temp files, and marks pending items `canceled`.
- **Tests are offline**: a local HTTP server covers redirects, 429 retries, truncation, oversized bodies, HTML masquerading as PDF, stalls and cancellation.

## Search semantics

- **Normalization**: providers normalize DOIs and arXiv ids at their edge, so the core compares canonical values.
- **De-duplication**: records are grouped by strong identifiers (DOI, arXiv id, Semantic Scholar id, OpenAlex id, PubMed id). A record with none of those may match another such record by a normalized title of at least 24 characters plus year. The earliest record is primary; missing scalar fields are filled from later records; PDF candidates, identifiers, fields of study, and provenance are unioned. Identified records never match by title, so different papers that share a common title stay separate.
- **Partial failure**: a provider failure becomes a `SearchError` in the outcome. Remaining providers still answer. The tool marks the result as an error only when there are no papers at all.
- **Limits**: `limit` is clamped to 1-100 per provider. The service slices the merged result to the requested limit.
- **Pagination**: `nextOffset` is the largest next offset reported by any provider. With several providers this is approximate.
- **Sorting**: OpenAlex and Semantic Scholar relevance is the default. `citationCount` and `publicationDate` map to each provider's descending sort. The service keeps provider priority order (OpenAlex first, Semantic Scholar second) unless a `Ranker` changes it.
- **Unsupported filters**: OpenAlex has no exact `fieldsOfStudy` filter, so that field is ignored by the OpenAlex provider. Year, venue, open-access, and minimum-citation filters are supported.
- **No side effects**: search returns candidate PDF URLs but never downloads them.

## Add a provider

1. Create `src/search/providers/<name>.types.ts` with a `pi-schema` wire schema and a validator.
2. Create `src/search/providers/<name>.ts` implementing `SearchProvider`; map its response to `Paper`, normalize identifiers, and throw `ProviderError` with a typed kind.
3. Register it in `src/search/factory.ts` with a priority.
4. Add a fixture, a provider test, and, if it changes merge behavior, a service test.

The service, tool, and agent do not change.

## Next slices

Phase 5 is implemented: `AnswerService`, citation validation, streaming SSE and the Research Chat page. `HybridRetriever` returns chunk ids, original text, page ranges, section paths and file ids, so citations render without another storage pass.

Next slices: expose the same retrieval/answer path as an agent tool, add optional query rewriting for multi-turn questions, evaluate evidence thresholds, OCR for scanned PDFs, and an ANN/`sqlite-vec` adapter once scan metrics justify it.

## Testing

```bash
npm test          # vitest, offline
npm run typecheck
npm run build
```

Tests use `FakeProvider`, a fake `HttpClient`, recorded OpenAlex and Semantic Scholar fixtures, injected `fetch`, a fake `PdfFetcher`, a local HTTP server for download behavior and uploads, `pdf-lib`-generated PDFs for parsing, a fake embedding provider, and a scripted `ChatModel` for cited answers. No test performs a real network request. Live smoke testing is intentionally not part of the default suite.

`vitest.config.ts` selects the `vmForks` pool because Node 26.14 with Vitest 4.1.12 fails to initialize the threads/forks pools ("failed to find the current suite"). The tests themselves are pool-independent.
