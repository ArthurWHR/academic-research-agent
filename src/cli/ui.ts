// Start the local Web UI. The printed URL contains the startup token in its fragment.

import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { AnswerService } from "../answer/answer-service.ts";
import { PiChatModel } from "../answer/pi-chat-model.ts";
import { displayPath, loadConfig } from "../config.ts";
import { NodePdfFetcher } from "../download/fetch-pdf.ts";
import { cleanupStaleParts } from "../download/maintenance.ts";
import { DownloadManifest } from "../download/manifest.ts";
import { DownloadService } from "../download/service.ts";
import type { TaskKind } from "../domain/task.ts";
import { createEmbeddingProvider } from "../embedding/factory.ts";
import { KnowledgeBaseService } from "../knowledge/knowledge-base-service.ts";
import { LibraryService } from "../library/library-service.ts";
import { CHUNKER_VERSION, ParseService } from "../parse/parse-service.ts";
import { WorkerPdfParser } from "../parse/worker-parser.ts";
import { HybridRetriever } from "../rag/hybrid-retriever.ts";
import { IndexService } from "../rag/index-service.ts";
import { createSearchService } from "../search/factory.ts";
import { importManifest } from "../store/manifest-import.ts";
import { openStore } from "../store/store.ts";
import { TaskRunner, type TaskHandler } from "../tasks/task-runner.ts";
import { installProxyFromEnv, redactProxyUrl } from "../transport/proxy.ts";
import { startUiServer, type UiServerHandle } from "../ui/server.ts";

// Route outbound requests (search providers and PDF downloads) through the same proxy the
// browser uses. Standard proxy variables win; on Windows the system proxy is the fallback.
const proxy = installProxyFromEnv();
const noOpen = process.argv.includes("--no-open") || process.env.RESEARCH_UI_OPEN === "0";
const config = loadConfig();
await mkdir(config.downloadRoot, { recursive: true });
await cleanupStaleParts(config.downloadRoot);

const manifest = new DownloadManifest(config.downloadRoot);
const store = openStore({ path: config.dbPath });
store.searches.deleteExpired();
store.tasks.recoverInterrupted();
// The manifest is a Phase 2 format. Import it once, when the database is still empty; after that
// the database is the source of truth and a soft-deleted library item must not come back.
if (store.papers.count() === 0) {
	await importManifest({
		database: store.database,
		manifest,
		papers: store.papers,
		files: store.files,
		library: store.library,
	});
}
let knowledgeBase: KnowledgeBaseService;
const library = new LibraryService({
	papers: store.papers,
	files: store.files,
	library: store.library,
	// Every visible paper joins the built-in My Library index. The parse/parse-success hook later
	// enqueues embeddings once a document is ready; registering a paper with no file is harmless.
	onRegistered: (item) => {
		knowledgeBase.addToDefault(item.paperKey);
	},
	onRemoved: (paperKey) => {
		knowledgeBase.removeFromDefault(paperKey);
	},
});
const parser = new WorkerPdfParser();
const parseService = new ParseService({
	documents: store.documents,
	files: store.files,
	parser,
	root: config.downloadRoot,
	maxPages: config.parseMaxPages,
	chunkOptions: { targetChars: 3_200, maxChars: 4_800, overlapChars: 400 },
});
const embeddingProvider = createEmbeddingProvider(config.embedding);
const indexService =
	embeddingProvider === undefined
		? undefined
		: new IndexService({
				documents: store.documents,
				embeddings: store.embeddings,
				knowledgeBases: store.knowledgeBases,
				provider: embeddingProvider,
				...(config.embedding === undefined ? {} : { batchSize: config.embedding.batchSize }),
			});

const taskHandlers: Partial<Record<TaskKind, TaskHandler>> = {
	parse: async (task, context) => {
		const payload = task.payload as { fileId?: unknown; force?: unknown } | undefined;
		if (typeof payload?.fileId !== "string") {
			throw new Error("Parse task is missing fileId");
		}
		const document = await parseService.parseFile(payload.fileId, {
			signal: context.signal,
			...(payload.force === true ? { force: true } : {}),
		});
		// A reparse replaces chunks; papers already in a knowledge base need fresh vectors.
		if (document.status === "ready") knowledgeBase.enqueueForPaper(document.paperId);
		return document;
	},
};
const taskRunner = new TaskRunner({
	tasks: store.tasks,
	handlers: taskHandlers,
	concurrency: 2,
});

function enqueueIndexPaper(
	paperId: string,
	options: { readonly force?: boolean } = {},
): void {
	if (indexService === undefined || embeddingProvider === undefined) return;
	const document = store.documents.findByPaperId(paperId);
	if (document === undefined || document.status !== "ready") return;
	const key = `index:${paperId}:${document.id}:${embeddingProvider.modelKey}`;
	const existing = store.tasks.findByIdempotencyKey(key);
	// A failed or canceled attempt should be retryable; a queued/running/succeeded one is reused.
	const retry =
		existing !== undefined &&
		(existing.status === "failed" || existing.status === "canceled");
	const useKey = options.force !== true && !retry;
	taskRunner.enqueue({
		kind: "index",
		title: "Index paper",
		payload: { paperId, ...(options.force === true ? { force: true } : {}) },
		...(useKey ? { idempotencyKey: key } : {}),
	});
}

if (indexService !== undefined) {
	taskHandlers.index = async (task, context) => {
		const payload = task.payload as { paperId?: unknown; force?: unknown } | undefined;
		if (typeof payload?.paperId !== "string") {
			throw new Error("Index task is missing paperId");
		}
		return await indexService.indexPaper({
			paperId: payload.paperId,
			...(payload.force === true ? { force: true } : {}),
			signal: context.signal,
			onProgress: (progress) => context.report(progress),
		});
	};
}

knowledgeBase = new KnowledgeBaseService({
	knowledgeBases: store.knowledgeBases,
	papers: store.papers,
	documents: store.documents,
	...(embeddingProvider === undefined ? {} : { provider: embeddingProvider }),
	enqueueIndexPaper,
});
// The built-in "My Library" index exists even before the first upload, so the Library page can
// always retrieve and report index state.
knowledgeBase.ensureDefault();
// Backfill papers that were already in the Library before the built-in index was introduced.
const existingLibraryKeys = store.library.list({ limit: 10_000 }).map((item) => item.paperKey);
if (existingLibraryKeys.length > 0) knowledgeBase.addToDefaultMany(existingLibraryKeys);
taskRunner.recover();

function enqueueParse(fileId: string, options: { readonly force?: boolean } = {}): void {
	taskRunner.enqueue({
		kind: "parse",
		title: "Parse PDF",
		payload: { fileId, force: options.force === true },
		...(options.force === true
			? {}
			: { idempotencyKey: `parse:${fileId}:${parser.id}@${parser.version}:${CHUNKER_VERSION}` }),
	});
}

const retriever = new HybridRetriever({
	retrieval: store.retrieval,
	embeddings: store.embeddings,
	documents: store.documents,
	papers: store.papers,
	...(embeddingProvider === undefined ? {} : { provider: embeddingProvider }),
	onVectorScan: (metrics) => {
		console.log(
			`[retrieval] vectors scanned=${metrics.scanned} scored=${metrics.scored} ` +
				`skipped=${metrics.skipped} candidates=${metrics.candidates} ` +
				`duration=${metrics.durationMs.toFixed(1)}ms`,
		);
	},
});

const downloads = new DownloadService({
	root: config.downloadRoot,
	fetcher: new NodePdfFetcher(),
	manifest,
	concurrency: config.downloadConcurrency,
	maxBytes: config.downloadMaxBytes,
	timeoutMs: config.downloadTimeoutMs,
	idleTimeoutMs: config.downloadIdleTimeoutMs,
});
const searcher = createSearchService(config);

let answers: AnswerService | undefined;
if (config.answer !== undefined) {
	try {
		const model = new PiChatModel({
			providerId: config.answer.providerId,
			modelId: config.answer.modelId,
		});
		answers = new AnswerService({
			retrieval: retriever,
			knowledgeBases: knowledgeBase,
			conversations: store.conversations,
			model,
			topK: config.answer.topK,
			maxContextChars: config.answer.maxContextChars,
			maxTokens: config.answer.maxTokens,
			timeoutMs: config.answer.timeoutMs,
			temperature: config.answer.temperature,
		});
		store.conversations.markRunningInterrupted();
	} catch (error) {
		console.warn(
			`[answer] disabled: ${error instanceof Error ? error.message : String(error)}`,
		);
	}
}

let server: UiServerHandle | undefined;
for (let offset = 0; offset < 10; offset += 1) {
	try {
		server = await startUiServer({
			searcher,
			searches: store.searches,
			downloads,
			library,
			enqueueParse,
			knowledgeBases: knowledgeBase,
			retriever,
			...(answers === undefined ? {} : { answers }),
			tasks: store.tasks,
			manifest,
			config,
			port: config.uiPort + offset,
		});
		break;
	} catch (error) {
		const code = (error as NodeJS.ErrnoException).code;
		if (code !== "EADDRINUSE") throw error;
	}
}
if (server === undefined) {
	throw new Error(`No free port in ${config.uiPort}-${config.uiPort + 9}`);
}

const url = `${server.url}#token=${encodeURIComponent(server.token)}`;
console.log("");
console.log("Academic research UI");
console.log(`  ${url}`);
console.log(`  downloads: ${displayPath(config.downloadRoot)}`);
console.log(`  database: ${displayPath(config.dbPath)}`);
console.log(
	`  embeddings: ${
		embeddingProvider === undefined ? "off (keyword retrieval only)" : embeddingProvider.model
	}`,
);
console.log(
	`  answers: ${
		answers === undefined || config.answer === undefined
			? "off"
			: `${config.answer.providerId}/${config.answer.modelId}`
	}`,
);
if (proxy !== undefined) {
	const url = proxy.httpsProxy ?? proxy.httpProxy;
	if (url !== undefined) {
		console.log(`  proxy: ${redactProxyUrl(url)} (${proxy.source})`);
	}
}
console.log("  Press Ctrl+C to stop.");
console.log("");

if (!noOpen) openBrowser(url);

let closing = false;
const shutdown = async (): Promise<void> => {
	if (closing) return;
	closing = true;
	taskRunner.shutdown();
	await server?.close();
	try {
		store.database.close();
	} catch {
		// The connection may already be closed during a failed startup.
	}
	process.exit(0);
};
process.on("SIGINT", () => {
	void shutdown();
});
process.on("SIGTERM", () => {
	void shutdown();
});

function openBrowser(target: string): void {
	try {
		let child: ReturnType<typeof spawn>;
		if (process.platform === "win32") {
			child = spawn("cmd", ["/c", "start", "", target], {
				detached: true,
				stdio: "ignore",
			});
		} else if (process.platform === "darwin") {
			child = spawn("open", [target], { detached: true, stdio: "ignore" });
		} else {
			child = spawn("xdg-open", [target], { detached: true, stdio: "ignore" });
		}
		child.on("error", () => {});
		child.unref();
	} catch {
		// Opening a browser is a convenience; the printed URL still works.
	}
}
