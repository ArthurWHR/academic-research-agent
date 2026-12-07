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
	identifiersFromPaperKey,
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
	installProxyFromEnv,
	proxyFromEnv,
	proxyFromWindowsRegistry,
	redactProxyUrl,
	systemProxyFromWindows,
	type ProxySettings,
	type WindowsProxy,
} from "./transport/proxy.ts";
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
	resolvePinnedAddresses,
	validateTargetUrl,
	type PinnedAddress,
	type UrlGuardOptions,
} from "./download/url-guard.ts";
export {
	startUiServer,
	type UiServerHandle,
	type UiServerOptions,
} from "./ui/server.ts";
export type { LibraryDocumentInfo, LibraryFileInfo, LibraryItem } from "./domain/library.ts";
export type { Chunk, ChunkDraft } from "./domain/chunk.ts";
export type {
	Document,
	DocumentError,
	DocumentPage,
	DocumentPageDraft,
	DocumentSection,
	DocumentStatus,
	ParsedDocument,
	SectionDraft,
} from "./domain/document.ts";
export type {
	CreateTaskInput,
	TaskKind,
	TaskRecord,
	TaskStatus,
} from "./domain/task.ts";
export type {
	CreateSearchSnapshotInput,
	PersistedCandidate,
	SearchSnapshot,
} from "./domain/search-snapshot.ts";
export {
	IN_MEMORY_DATABASE,
	openDatabase,
	withTransaction,
	type OpenDatabaseOptions,
} from "./store/database.ts";
export { latestSchemaVersion, migrate, type Migration } from "./store/migrations.ts";
export { PaperRepository, type StoredPaper } from "./store/paper-repository.ts";
export { FileRepository, type FileRecord, type RecordFileInput } from "./store/file-repository.ts";
export {
	LibraryRepository,
	type AddLibraryItemOptions,
} from "./store/library-repository.ts";
export {
	DEFAULT_SEARCH_SNAPSHOT_TTL_MS,
	SearchRepository,
} from "./store/search-repository.ts";
export { TaskRepository, type TaskFilter } from "./store/task-repository.ts";
export {
	DocumentRepository,
	type MarkDocumentFailedInput,
	type MarkDocumentRunningInput,
	type ReplaceDocumentInput,
} from "./store/document-repository.ts";
export {
	createRepositories,
	openStore,
	type Repositories,
	type ResearchStore,
} from "./store/store.ts";
export { importManifest, type ManifestImportResult } from "./store/manifest-import.ts";
export {
	LibraryService,
	type EnsurePaperInput,
	type LibraryServiceOptions,
	type RegisterDownloadInput,
	type RegisterUploadInput,
} from "./library/library-service.ts";
export {
	CHUNKER_VERSION,
	ParseService,
	type ParseFileOptions,
	type ParseServiceOptions,
} from "./parse/parse-service.ts";
export {
	chunkDocument,
	type ChunkOptions,
} from "./parse/chunker.ts";
export {
	DEFAULT_MAX_PAGES,
	PdfParseError,
	type ParsedLine,
	type ParsedPage,
	type ParsedPdf,
	type PdfParseErrorCode,
	type PdfParseInput,
	type PdfParser,
} from "./parse/parser.ts";
export { UNPDF_PARSER_ID, UNPDF_PARSER_VERSION } from "./parse/constants.ts";
export { UnpdfParser } from "./parse/unpdf-parser.ts";
export { WorkerPdfParser } from "./parse/worker-parser.ts";
export {
	TaskRunner,
	type TaskContext,
	type TaskHandler,
	type TaskRunnerOptions,
} from "./tasks/task-runner.ts";
export type {
	KnowledgeBase,
	KnowledgeBaseDetail,
	KnowledgeBasePaper,
	KnowledgeBasePaperState,
	KnowledgeBaseSummary,
} from "./domain/knowledge-base.ts";
export type {
	RetrievalHit,
	RetrievalMetrics,
	RetrievalQuery,
	RetrievalResult,
	VectorScanMetrics,
} from "./domain/retrieval.ts";
export type {
	AnswerCitation,
	AnswerErrorInfo,
	AnswerRequest,
	AnswerResult,
	AnswerScope,
	AnswerSource,
	AnswerStatus,
	AnswerStreamEvent,
	AnswerUsage,
	Conversation,
	ConversationDetail,
	ConversationSummary,
	MessageRole,
	MessageStatus,
	StoredMessage,
} from "./domain/answer.ts";
export { ConversationRepository } from "./store/conversation-repository.ts";
export { KnowledgeBaseRepository } from "./store/knowledge-base-repository.ts";
export { EmbeddingRepository } from "./store/embedding-repository.ts";
export { RetrievalRepository } from "./store/retrieval-repository.ts";
export {
	EmbeddingError,
	embeddingModelKey,
	normalizeEmbeddingEndpoint,
	normalizeVector,
	type EmbeddingErrorCode,
	type EmbeddingModelKeyInput,
	type EmbeddingOptions,
	type EmbeddingProvider,
} from "./embedding/provider.ts";
export { OpenAICompatibleEmbeddingProvider } from "./embedding/openai-compatible.ts";
export { createEmbeddingProvider } from "./embedding/factory.ts";
export {
	DEFAULT_KNOWLEDGE_BASE_NAME,
	KnowledgeBaseError,
	KnowledgeBaseService,
	type AddPapersResult,
	type KnowledgeBaseServiceOptions,
	type ReindexResult,
} from "./knowledge/knowledge-base-service.ts";
export {
	IndexError,
	IndexService,
	type IndexPaperInput,
	type IndexProgress,
	type IndexResult,
	type IndexServiceOptions,
} from "./rag/index-service.ts";
export { HybridRetriever, type HybridRetrieverOptions } from "./rag/hybrid-retriever.ts";
export { buildFtsMatch } from "./rag/fts-query.ts";
export { reciprocalRankFusion } from "./rag/rrf.ts";
export {
	AnswerError,
	AnswerService,
	type AnswerErrorCode,
	type AnswerServiceOptions,
} from "./answer/answer-service.ts";
export {
	ChatModelError,
	type ChatMessage,
	type ChatModel,
	type ChatModelErrorCode,
	type ChatStreamEvent,
	type ChatStreamOptions,
	type ChatUsage,
} from "./answer/model.ts";
export { PiChatModel, type PiChatModelOptions } from "./answer/pi-chat-model.ts";
export {
	INSUFFICIENT_EVIDENCE,
	extractCitationOrdinals,
	isInsufficientEvidence,
	validateAnswer,
	type CitationValidation,
} from "./answer/citations.ts";
