// Public surface of the search phase.

export type {
	Paper,
	PaperAuthor,
	PaperIdentifiers,
	PaperProvenance,
	PdfCandidate,
} from "./domain/paper.ts";
export {
	type SearchPage,
	type SearchQuery,
	type SearchSort,
	type YearRange,
	DEFAULT_SEARCH_LIMIT,
	MAX_SEARCH_LIMIT,
	clampLimit,
	clampOffset,
} from "./domain/query.ts";
export {
	normalizeArxivId,
	normalizeDoi,
	normalizeTitle,
	paperDedupKeys,
	paperKey,
	titleSlug,
} from "./domain/identifiers.ts";
export {
	ProviderError,
	type SearchContext,
	type SearchError,
	type SearchErrorKind,
	type SearchProvider,
} from "./search/provider.ts";
export {
	InvalidSearchQueryError,
	SearchService,
	type PaperSearcher,
	type SearchOutcome,
	type SearchServiceOptions,
} from "./search/service.ts";
export { dedupePapers } from "./search/dedupe.ts";
export { providerOrderRanker, type Ranker } from "./search/rank.ts";
export {
	DEFAULT_OPENALEX_BASE_URL,
	OPENALEX_ID,
	OPENALEX_PAGE_SIZE,
	OpenAlexProvider,
	type OpenAlexProviderOptions,
} from "./search/providers/openalex.ts";
export {
	DEFAULT_SEMANTIC_SCHOLAR_BASE_URL,
	DEFAULT_SEMANTIC_SCHOLAR_FIELDS,
	SEMANTIC_SCHOLAR_ID,
	SemanticScholarProvider,
	type SemanticScholarProviderOptions,
} from "./search/providers/semantic-scholar.ts";
export { createSearchService } from "./search/factory.ts";
export {
	FetchHttpClient,
	HttpError,
	type FetchHttpClientOptions,
	type HttpClient,
	type HttpGetOptions,
	type HttpResponse,
} from "./transport/http.ts";
export {
	PAPER_SEARCH_TOOL_NAME,
	PaperSearchParameters,
	createPaperSearchTool,
	formatSearchOutcome,
	type PaperSearchDetails,
	type PaperSearchParams,
} from "./tools/paper-search.ts";
export {
	createResearchAgent,
	DEFAULT_MODEL_IDS,
	DEFAULT_PROVIDER_ID,
	DEFAULT_SYSTEM_PROMPT,
} from "./agent.ts";
export { displayPath, loadConfig, type AppConfig } from "./config.ts";
export type {
	DownloadAction,
	DownloadCandidate,
	DownloadConflictPolicy,
	DownloadError,
	DownloadErrorCode,
	DownloadEvent,
	DownloadPlan,
	DownloadPlanInput,
	DownloadPlanItem,
	DownloadResult,
	DownloadStatus,
	DownloadSummary,
} from "./domain/download.ts";
export { summarizeResults } from "./domain/download.ts";
export {
	buildPdfFilename,
	DownloadPathError,
	fileIdFor,
	fromPosixRelative,
	normalizeSubdirectory,
	resolveWithinRoot,
	sanitizeFilenamePart,
	stableHash,
	toPosixRelative,
	withConflictSuffix,
} from "./domain/download-path.ts";
export {
	asDownloadFailure,
	canceledFailure,
	DownloadFailure,
	toDownloadError,
} from "./download/errors.ts";
export type {
	DownloadedTempFile,
	PdfDownloadRequest,
	PdfFetcher,
} from "./download/fetcher.ts";
export { downloadWithRetry, NodePdfFetcher } from "./download/fetch-pdf.ts";
export { finalizeDownload } from "./download/finalize.ts";
export { cleanupStaleParts } from "./download/maintenance.ts";
export { DownloadManifest, MANIFEST_FILENAME, type ManifestEntry } from "./download/manifest.ts";
export {
	DownloadRequestError,
	DownloadService,
	type DownloadExecution,
	type DownloadServiceOptions,
	type ExecuteOptions,
} from "./download/service.ts";
export {
	createPinnedLookup,
	isBlockedAddress,
	normalizeUrlKey,
	resolvePinnedAddress,
	validateTargetUrl,
	type PinnedAddress,
	type UrlGuardOptions,
} from "./download/url-guard.ts";
export {
	startUiServer,
	type UiServerHandle,
	type UiServerOptions,
} from "./ui/server.ts";
