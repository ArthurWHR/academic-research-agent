# Phase 2: PDF download

This document is the design contract for the download slice. It records the decisions that the
code and tests must preserve. Search stays read-only; downloading is always a separate, explicit
step.

## Scope

In scope:

- A provider-neutral `PdfFetcher` contract and a Node implementation.
- A server-side download plan that the user explicitly approves.
- URL safety checks, bounded streaming, content validation, atomic writes.
- A manifest of downloaded files that Phase 3 can consume.
- A local-only Web UI: search, select candidates, choose a subdirectory, watch progress, preview.
- Offline tests, including a local fake HTTP server.

Out of scope:

- PDF parsing, thumbnails, full-text extraction, RAG.
- Resumable downloads and background queues.
- Remote access, multi-user auth, arbitrary-URL downloads.
- Agent chat UI and a model-facing download tool.

## Flow

```
SearchProvider results
  -> Paper.pdfCandidates
  -> server-side candidate ids (scoped to one search snapshot)
  -> DownloadPlan (filenames, duplicates, conflicts, warnings)
  -> explicit approval (UI confirm button)
  -> DownloadService.execute
  -> files + .manifest.jsonl
```

The UI never sends a URL or a filesystem path. It sends candidate ids that are resolved against a
server-held search snapshot. Filenames and the destination are derived on the server.

## Modules

```
src/domain/download.ts          download types
src/domain/download-path.ts     filename and subdirectory rules
src/download/errors.ts          DownloadFailure and error mapping
src/download/url-guard.ts       protocol, host, DNS and IP checks
src/download/fetcher.ts         PdfFetcher contract
src/download/fetch-pdf.ts       streaming HTTP download with redirects and retries
src/download/finalize.ts        exclusive, atomic placement of the temp file
src/download/manifest.ts        append-only JSONL index
src/download/service.ts         planning, dedupe, conflict handling, execution, events
src/ui/server.ts                loopback HTTP server, auth, API, SSE, file serving
src/ui/public/                  zero-build HTML/CSS/JS
src/cli/ui.ts                   UI entry point
```

The search `HttpClient` is deliberately not reused. It reads text and caps bodies at 8 MB; PDF
downloads need binary streaming, larger limits, redirect control, and a different error model.

## Duplicate and conflict rules

Duplicate detection runs in this order:

1. Normalized candidate URL, including the final URL after redirects.
2. SHA-256 of the downloaded bytes.
3. `paperKey` (metadata identity, used to explain a hash match).

| Scenario | Behavior |
| --- | --- |
| Same candidate selected twice | Collapsed at plan time. |
| Same paper, different candidate URLs | Both may download; identical bytes are detected by hash. |
| URL in manifest and file still present | `skipped_duplicate`. |
| Manifest entry but file deleted | Treated as stale; download again. |
| File present, no manifest entry | Conflict policy applies. |
| Same hash, same `paperKey` | `skipped_duplicate`, existing path returned. |
| Same hash, different `paperKey` | File is kept; result carries `duplicate_content_other_paper`. |
| File name already taken, policy `rename` | `... (2).pdf`, reserved per plan. |
| File name already taken, policy `skip` | `skipped_conflict`. |
| User chooses re-download | Plan is built with `force`; existing files are replaced via a new unique name. |

## Failure matrix

### Network and HTTP

| Condition | Result code | Retry |
| --- | --- | --- |
| DNS failure, TLS error, connection reset | `network` | yes |
| 408, 425, 429, 5xx | `rate_limited` / `network` | yes |
| 429 with `Retry-After` above 30 s | `rate_limited` | no; reported immediately |
| 401, 403 | `unauthorized` | no |
| 404, 410 | `not_found` | no |
| Other 4xx | `http_error` | no |
| Redirect loop, missing `Location`, more than 5 hops | `redirect_invalid` | no |
| Redirect to a non-http(s) URL or https -> http | `redirect_invalid` | no |
| Redirect to a blocked address | `blocked_url` | no |

### Content

| Condition | Result code | Retry |
| --- | --- | --- |
| Declared `Content-Length` above the limit | `too_large` | no |
| Streamed bytes above the limit | `too_large` | no |
| Body does not contain `%PDF-` in the first 1024 bytes | `not_a_pdf` | no |
| Empty body, short body, connection closed early | `content_incomplete` | yes |
| Slow trickle | `network` after the idle timeout | yes |
| Compressed transfer | Never requested (`Accept-Encoding: identity`) | - |

### Filesystem and process

| Condition | Result code | Retry |
| --- | --- | --- |
| Disk full | `insufficient_space` | no |
| No write permission | `permission` | no |
| File locked by a viewer or antivirus | `file_locked` | no |
| Destination escapes the root or is invalid | `invalid_destination` | no |
| Destination appeared between planning and placement | `file_exists`; policy applies | no |
| `.part` left by a crash | Removed before a new attempt and at startup | - |
| Manifest line corrupt | Skipped while loading; file itself is authoritative | - |
| File saved but manifest append failed | `downloaded` plus a warning | - |

### Concurrency and session

| Condition | Behavior |
| --- | --- |
| Execute clicked twice | Same `executionId` is returned (idempotent). |
| Two tabs execute the same plan | Same execution. |
| Candidate already in another execution | The plan-level lock serializes; duplicate checks at execution time catch it. |
| Search snapshot expired | Plan creation fails with `stale_search`. |
| SSE client disconnects | Downloads continue; a later connection replays buffered events. |
| User cancels | In-flight request aborted, temp file removed, pending items `canceled`. |
| More than 100 selections | Plan rejected. |
| Two server processes share a root | Not supported in Phase 2; documented risk. |

## Security model

- Listener binds `127.0.0.1` only. `Host` and `Origin` must be `127.0.0.1:<port>`; `localhost` is
  intentionally rejected so a session cookie has exactly one hostname.
- A 32-byte startup token is printed in a URL fragment. The page swaps it for an HttpOnly,
  SameSite=Strict session cookie. Fragments never reach HTTP or proxy logs.
- State-changing requests require `Origin` to equal the server origin.
- URLs are accepted only from server-held search snapshots, never from the client.
- `http`/`https` only; embedded credentials rejected.
- Loopback, private, link-local, CGNAT, multicast, reserved and metadata addresses rejected.
- DNS is resolved once per hop, every address is validated, and the validated address is pinned
  through the socket `lookup` hook. This closes the DNS-rebinding window.
- Redirects are followed manually, revalidated at every hop, and limited to five.
- Files are streamed into `.part`, validated, synced, then placed with an exclusive link/copy.
- Filenames are generated from metadata, never from `Content-Disposition` or user input.
- Subdirectories are relative, segment-validated, and resolved inside the configured root.
- The file endpoint serves only paths present in the manifest.
- PDFs open in a new tab; they are not embedded in the authenticated application page.

Residual risks recorded here:

- Hard links or `COPYFILE_EXCL` are used for placement. On filesystems without either, a small
  check-then-rename race remains.
- Node cannot guarantee `O_NOFOLLOW` behavior for every path component on Windows. Symlink escapes
  inside the root are mitigated by `realpath` checks but not eliminated at the syscall level.
- A malicious PDF is stored, not executed. Structural validation belongs to Phase 3.

## Manifest

`<root>/.manifest.jsonl`, one JSON object per line:

```json
{"paperKey":"doi:10.1/x","url":"https://...","finalUrl":"https://...","sha256":"...","bytes":1234,"license":"cc-by","path":"2024-lovelace-...-a1b2c3d4.pdf","downloadedAt":"2026-12-03T10:00:00.000Z"}
```

Writes are serialized. Reads tolerate corrupt lines and report how many were skipped. Entries are a
derived index: if the file is missing, the entry is stale.

## UI API

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/api/auth` | Exchange the startup token for a session cookie. |
| GET | `/api/session` | Session check and read-only config. |
| POST | `/api/search` | Search and create a server-side snapshot. |
| POST | `/api/plans` | Build a download plan from candidate ids. |
| POST | `/api/plans/:id/execute` | Start (or join) execution. |
| GET | `/api/executions/:id/events` | SSE progress stream. |
| POST | `/api/executions/:id/cancel` | Abort pending and in-flight work. |
| GET | `/api/files/:fileId` | Serve a manifest file, with Range support. |

All API responses are `no-store`. The HTML shell is served without auth so the fragment can be read;
it exposes no data.

## Tests

- Pure tests for filenames, subdirectories, URL/IP classification.
- A local HTTP server for redirects, 429 retries, truncation, oversized bodies, HTML masquerading
  as PDF, timeouts and cancellation.
- Service tests with a fake fetcher for dedupe, conflicts, hash matches and partial failure.
- UI tests for auth, Origin checks, forged candidate ids, path traversal and Range responses.

No default test touches the public internet.
