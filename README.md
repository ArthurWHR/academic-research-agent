# Academic Research Agent

[简体中文](README.zh-CN.md)

A modular academic research agent built on top of Pi. It implements **phase 1: paper search** and **phase 2: explicit PDF download**. PDF parsing is deliberately out of scope and will be added as a separate slice.

The project lives outside the Pi monorepo on purpose: it consumes published `@earendil-works/*` packages and keeps its own release, checks, and dependency policy.

## Scope

Implemented:

- A provider-neutral `Paper` domain model.
- A `SearchProvider` contract with two implementations: OpenAlex (default, no key) and Semantic Scholar (enabled when a key is configured).
- A `SearchService` that fans out to providers, keeps partial results, de-duplicates, ranks, and paginates.
- A `paper_search` tool for `@earendil-works/pi-agent-core`.
- A minimal agent assembly and three CLI entry points.
- A `DownloadService` that plans, validates and executes an approved batch of PDF downloads.
- A local Web UI for search, candidate selection, subdirectory choice, progress and PDF preview.
- URL safety checks (private addresses, redirects, DNS pinning), bounded streaming, PDF magic-byte validation, atomic placement, and a JSONL manifest.
- Offline tests: fake providers, recorded fixtures, injected HTTP, a local fake HTTP server, and no network.

Not implemented:

- PDF parsing or full-text extraction.
- Embeddings, vector search, or RAG.
- Caching, background indexing, or resumable downloads.
- Remote access, multi-user accounts, or a model-facing download tool.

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
  server.ts            loopback server, token auth, API, SSE, file serving
  public/              zero-build HTML/CSS/JS

src/domain/          pure data
  paper.ts             Paper, Author, Identifiers, PdfCandidate
  query.ts             SearchQuery, SearchPage, limits
  identifiers.ts       DOI/arXiv/OpenAlex normalization and stable keys
  pdf.ts               PDF URL normalization for duplicate detection
  download.ts          download plan, result and error types
  download-path.ts     filename, subdirectory and root containment rules

src/transport/       infrastructure
  http.ts              fetch injection, timeout, bounded body, retries (search JSON only)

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
- `ui` is an adapter over search and download; it never accepts URLs or filesystem paths from the browser.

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
| `SEMANTIC_SCHOLAR_API_KEY` | unset | Enables Semantic Scholar as a second source |
| `SEMANTIC_SCHOLAR_BASE_URL` | `https://api.semanticscholar.org` | Override for a proxy or test server |
| `RESEARCH_HTTP_TIMEOUT_MS` | `15000` | Per-attempt timeout |
| `RESEARCH_HTTP_MAX_ATTEMPTS` | `3` | Retries for 429/5xx and network failures |
| `RESEARCH_DEFAULT_LIMIT` | `10` | Default results per search |
| `RESEARCH_PROVIDER` | `anthropic` | Provider used by `npm run agent`: `anthropic` or `deepseek` |
| `RESEARCH_MODEL` | per provider | Model used by `npm run agent`; defaults to `claude-sonnet-5-5` for Anthropic, `deepseek-flash` for DeepSeek |
| `ANTHROPIC_API_KEY` | unset | Needed only when `RESEARCH_PROVIDER=anthropic` |
| `DEEPSEEK_API_KEY` | unset | Needed only when `RESEARCH_PROVIDER=deepseek` |
| `RESEARCH_DOWNLOAD_ROOT` | `./downloads` | Download root, relative to the directory where `npm run ui` starts; the UI only accepts subdirectories |
| `RESEARCH_DOWNLOAD_CONCURRENCY` | `2` | Total concurrent downloads (1-8) |
| `RESEARCH_DOWNLOAD_MAX_BYTES` | `104857600` | Per-file limit (100 MB) |
| `RESEARCH_DOWNLOAD_TIMEOUT_MS` | `60000` | Total per-attempt timeout |
| `RESEARCH_DOWNLOAD_IDLE_TIMEOUT_MS` | `15000` | Idle read timeout |
| `RESEARCH_DOWNLOAD_CONFLICT` | `rename` | `rename` or `skip` when a destination exists |
| `RESEARCH_UI_PORT` | `4317` | Local UI port; the server binds `127.0.0.1` only |

Put these in `.env.local` at the repository root. It is git-ignored and loaded automatically by `npm run agent`, `npm run search`, and `npm run ui`; `.env.example` is the committed template. Shell variables set explicitly take precedence over the file.

## Providers

- **OpenAlex** is always enabled and needs no key. It returns DOIs, OpenAlex IDs, PubMed IDs, reconstructed abstracts, citation counts, topics, and open-access PDF links. `OPENALEX_MAILTO` moves requests into its polite pool.
- **Semantic Scholar** is added only when `SEMANTIC_SCHOLAR_API_KEY` is set. It enriches OpenAlex records through DOI/arXiv de-duplication. Without a key its shared pool returns 429 frequently, so it stays off by default.

Provider failures never fail the whole search. If Semantic Scholar is enabled and fails, OpenAlex results still come back with a typed error listed alongside them.

## Run

Search without a model or any API key (OpenAlex):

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

The agent can call only `paper_search` in this phase. It cannot download or parse a PDF.

Start the local Web UI:

```bash
npm run ui
# or, without opening a browser:
npm run ui -- --no-open
```

The terminal prints a loopback URL with a startup token in its fragment. Open it, search, tick the PDF candidates you want, choose an optional subdirectory, review the server-built plan, and confirm. Downloads never start until that confirmation. Files land under `RESEARCH_DOWNLOAD_ROOT`; the page can preview a finished file in a new tab. The UI binds `127.0.0.1` only and requires the printed token.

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

Phase 3, parsing, will add a `PaperParser` that accepts local bytes or a path and returns a `ParsedPaper`. It can consume `<root>/.manifest.jsonl` and does not need to change the search or download contracts.

## Testing

```bash
npm test          # vitest, offline
npm run typecheck
npm run build
```

Tests use `FakeProvider`, a fake `HttpClient`, recorded OpenAlex and Semantic Scholar fixtures, injected `fetch`, a fake `PdfFetcher`, and a local HTTP server for download behavior. No test performs a real network request. Live smoke testing is intentionally not part of the default suite.

`vitest.config.ts` selects the `vmForks` pool because Node 26.14 with Vitest 4.1.12 fails to initialize the threads/forks pools ("failed to find the current suite"). The tests themselves are pool-independent.
