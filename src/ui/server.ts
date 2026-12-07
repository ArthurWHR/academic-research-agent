// Local-only Web UI server. It binds loopback, authenticates with a startup token, accepts only
// candidate ids from server-held search snapshots, and serves files that appear in the manifest.

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, open, readFile, realpath, rename, stat, unlink } from "node:fs/promises";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { AppConfig } from "../config.ts";
import { displayPath } from "../config.ts";
import { AnswerError, type AnswerService } from "../answer/answer-service.ts";
import type { AnswerScope, AnswerStreamEvent } from "../domain/answer.ts";
import type { DownloadCandidate, DownloadEvent, DownloadPlan, DownloadResult, DownloadSummary } from "../domain/download.ts";
import { DownloadPathError, fileIdFor, fromPosixRelative } from "../domain/download-path.ts";
import type { KnowledgeBasePaper } from "../domain/knowledge-base.ts";
import type { LibraryItem } from "../domain/library.ts";
import type { PersistedCandidate } from "../domain/search-snapshot.ts";
import type { SearchQuery, SearchSort } from "../domain/query.ts";
import type { TaskKind, TaskRecord, TaskStatus } from "../domain/task.ts";
import { DownloadFailure } from "../download/errors.ts";
import type { DownloadManifest } from "../download/manifest.ts";
import { DownloadRequestError, type DownloadService } from "../download/service.ts";
import {
	KnowledgeBaseError,
	type KnowledgeBaseService,
} from "../knowledge/knowledge-base-service.ts";
import type { LibraryService } from "../library/library-service.ts";
import type { HybridRetriever } from "../rag/hybrid-retriever.ts";
import type { SearchRepository } from "../store/search-repository.ts";
import type { TaskRepository } from "../store/task-repository.ts";
import type { PaperSearcher, SearchOutcome } from "../search/service.ts";

const SESSION_COOKIE = "research_ui_session";
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const PLAN_TTL_MS = 60 * 60 * 1000;
const EXECUTION_TTL_MS = 60 * 60 * 1000;
const MAX_PLANS = 20;
const MAX_EXECUTIONS = 20;
const MAX_BODY_BYTES = 64 * 1024;
const MAX_EVENTS = 5000;
/** Overall deadline for an interactive search, including provider retries. */
const SEARCH_DEADLINE_MS = 30_000;

const DEFAULT_PUBLIC_DIR = fileURLToPath(new URL("./public/", import.meta.url));

const STATIC_FILES: Readonly<Record<string, { readonly file: string; readonly type: string }>> = {
	"/": { file: "index.html", type: "text/html; charset=utf-8" },
	"/index.html": { file: "index.html", type: "text/html; charset=utf-8" },
	"/app.js": { file: "app.js", type: "text/javascript; charset=utf-8" },
	"/styles.css": { file: "styles.css", type: "text/css; charset=utf-8" },
};

const PAGE_CSP =
	"default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; " +
	"connect-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

export interface UiServerOptions {
	readonly searcher: PaperSearcher;
	readonly searches: SearchRepository;
	readonly downloads: DownloadService;
	readonly library: LibraryService;
	readonly manifest: DownloadManifest;
	readonly config: AppConfig;
	/** Optional: enqueue a parse job after a download. The CLI wires this to TaskRunner. */
	readonly enqueueParse?: (fileId: string, options?: { readonly force?: boolean }) => void;
	readonly knowledgeBases?: KnowledgeBaseService;
	readonly retriever?: HybridRetriever;
	readonly answers?: AnswerService;
	readonly tasks?: TaskRepository;
	readonly port?: number;
	readonly host?: "127.0.0.1";
	readonly publicDir?: string;
	/** Test-only override. Production callers let the server generate one. */
	readonly token?: string;
	/** Overall search deadline; tests shorten it. Defaults to 30 s. */
	readonly searchTimeoutMs?: number;
}

export interface UiServerHandle {
	readonly url: string;
	readonly token: string;
	readonly port: number;
	close(): Promise<void>;
}

interface PlanRecord {
	readonly plan: DownloadPlan;
	readonly createdAt: number;
	executionId?: string;
}

interface ExecutionRecord {
	readonly id: string;
	readonly planId: string;
	readonly controller: AbortController;
	readonly events: DownloadEvent[];
	readonly subscribers: Set<(event: DownloadEvent) => void>;
	readonly createdAt: number;
	status: "running" | "completed" | "failed";
	summaryEmitted: boolean;
}

class HttpProblem extends Error {
	readonly status: number;
	constructor(status: number, message: string) {
		super(message);
		this.name = "HttpProblem";
		this.status = status;
	}
}

export async function startUiServer(options: UiServerOptions): Promise<UiServerHandle> {
	const host = options.host ?? "127.0.0.1";
	if (host !== "127.0.0.1") {
		throw new Error("The UI server may only bind to 127.0.0.1");
	}
	const token = options.token ?? randomBytes(32).toString("base64url");
	const publicDir = options.publicDir ?? DEFAULT_PUBLIC_DIR;
	const sessions = new Map<string, number>();
	const plans = new Map<string, PlanRecord>();
	const executions = new Map<string, ExecutionRecord>();

	const server = createServer((request, response) => {
		void handleRequest(request, response).catch((error: unknown) => {
			if (response.headersSent) {
				response.destroy();
				return;
			}
			const problem =
				error instanceof HttpProblem
					? error
					: new HttpProblem(500, error instanceof Error ? error.message : String(error));
			sendJson(response, problem.status, { error: problem.message });
		});
	});

	try {
		await new Promise<void>((resolve, reject) => {
			const onError = (error: Error): void => reject(error);
			server.once("error", onError);
			server.listen(options.port ?? 0, host, () => {
				server.off("error", onError);
				resolve();
			});
		});
	} catch (error) {
		server.close();
		throw error;
	}

	const address = server.address() as AddressInfo;
	const port = address.port;
	const origin = `http://${host}:${port}`;
	// Do not accept `localhost`: cookies are port- and scheme-scoped but not path-scoped, and
	// accepting a second hostname would widen where a session cookie can be replayed.
	const allowedHosts = new Set([`${host}:${port}`]);
	const allowedOrigins = new Set([origin]);
	const publicRoot = path.resolve(publicDir);

	async function handleRequest(
		request: IncomingMessage,
		response: ServerResponse,
	): Promise<void> {
		setCommonHeaders(response);
		const hostHeader = request.headers.host;
		if (hostHeader === undefined || !allowedHosts.has(hostHeader)) {
			throw new HttpProblem(403, "Unexpected Host header");
		}
		const method = request.method ?? "GET";
		const url = new URL(request.url ?? "/", origin);
		const pathname = url.pathname;

		if (pathname.startsWith("/api/")) {
			await handleApi(method, pathname, url, request, response);
			return;
		}
		handleStatic(method, pathname, response);
	}

	async function handleApi(
		method: string,
		pathname: string,
		url: URL,
		request: IncomingMessage,
		response: ServerResponse,
	): Promise<void> {
		if (pathname === "/api/auth" && method === "POST") {
			assertOrigin(request, allowedOrigins);
			const body = await readJson(request);
			const value = bodyRecord(body).token;
			if (typeof value !== "string" || value.length === 0 || value.length > 256) {
				throw new HttpProblem(400, "A token is required");
			}
			if (!constantTimeEquals(value, token)) {
				throw new HttpProblem(401, "Invalid token");
			}
			const session = randomBytes(32).toString("base64url");
			sessions.set(session, Date.now() + SESSION_TTL_MS);
			response.setHeader(
				"Set-Cookie",
				`${SESSION_COOKIE}=${session}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${Math.floor(
					SESSION_TTL_MS / 1000,
				)}`,
			);
			response.writeHead(204);
			response.end();
			return;
		}

		if (!isAuthenticated(request)) {
			throw new HttpProblem(401, "Sign in with the link printed by npm run ui");
		}
		if (method !== "GET" && method !== "HEAD") {
			assertOrigin(request, allowedOrigins);
		}

		if (pathname === "/api/session" && method === "GET") {
			sendJson(response, 200, {
				authenticated: true,
				root: options.downloads.root,
				rootDisplay: displayPath(options.downloads.root),
				defaultLimit: options.config.defaultLimit,
				conflict: options.config.downloadConflict,
				maxBytes: options.config.downloadMaxBytes,
				concurrency: options.config.downloadConcurrency,
				knowledgeBasesEnabled: options.knowledgeBases !== undefined,
				embeddingEnabled: options.knowledgeBases?.embeddingEnabled ?? false,
				answersEnabled: options.answers !== undefined,
				...(options.answers === undefined ? {} : { answerModel: options.answers.modelName }),
				...(options.knowledgeBases?.embeddingModel === undefined
					? {}
					: { embeddingModel: options.knowledgeBases.embeddingModel }),
			});
			return;
		}

		if (pathname === "/api/library" && method === "GET") {
			handleLibrary(response);
			return;
		}

		if (pathname === "/api/uploads" && method === "POST") {
			await handleUpload(request, response);
			return;
		}

		if (pathname === "/api/library/remove" && method === "POST") {
			await handleLibraryRemove(request, response);
			return;
		}

		if (pathname === "/api/library/reparse" && method === "POST") {
			await handleLibraryReparse(request, response);
			return;
		}

		if (pathname === "/api/knowledge-bases" && method === "GET") {
			sendJson(response, 200, { bases: requireKnowledgeBases().list() });
			return;
		}

		if (pathname === "/api/knowledge-bases/create" && method === "POST") {
			await handleKnowledgeBaseCreate(request, response);
			return;
		}

		if (pathname === "/api/knowledge-bases/remove" && method === "POST") {
			await handleKnowledgeBaseRemove(request, response);
			return;
		}

		if (pathname === "/api/knowledge-bases/papers/add" && method === "POST") {
			await handleKnowledgeBaseAddPapers(request, response);
			return;
		}

		if (pathname === "/api/knowledge-bases/papers/remove" && method === "POST") {
			await handleKnowledgeBaseRemovePaper(request, response);
			return;
		}

		if (pathname === "/api/knowledge-bases/reindex" && method === "POST") {
			await handleKnowledgeBaseReindex(request, response);
			return;
		}

		if (pathname === "/api/knowledge-bases/retrieve" && method === "POST") {
			await handleKnowledgeBaseRetrieve(request, response);
			return;
		}

		const knowledgeBaseDetail = /^\/api\/knowledge-bases\/([^/]+)$/.exec(pathname);
		if (knowledgeBaseDetail !== null && method === "GET") {
			handleKnowledgeBaseDetail(knowledgeBaseDetail[1] ?? "", response);
			return;
		}

		if (pathname === "/api/tasks" && method === "GET") {
			handleTasks(url, response);
			return;
		}

		if (pathname === "/api/conversations" && method === "GET") {
			const answers = requireAnswers();
			sendJson(response, 200, { conversations: answers.listConversations() });
			return;
		}

		if (pathname === "/api/chat" && method === "POST") {
			await handleChat(request, response);
			return;
		}

		if (pathname === "/api/chat/stream" && method === "POST") {
			await handleChatStream(request, response);
			return;
		}

		const conversationDelete = /^\/api\/conversations\/([^/]+)\/delete$/.exec(pathname);
		if (conversationDelete !== null && method === "POST") {
			const answers = requireAnswers();
			const removed = answers.removeConversation(decodeURIComponent(conversationDelete[1] ?? ""));
			sendJson(response, 200, { removed });
			return;
		}

		const conversationDetail = /^\/api\/conversations\/([^/]+)$/.exec(pathname);
		if (conversationDetail !== null && method === "GET") {
			const answers = requireAnswers();
			const detail = answers.getConversation(
				decodeURIComponent(conversationDetail[1] ?? ""),
			);
			if (detail === undefined) throw new HttpProblem(404, "Conversation not found");
			sendJson(response, 200, detail);
			return;
		}

		if (pathname === "/api/search" && method === "POST") {
			await handleSearch(request, response);
			return;
		}

		if (pathname === "/api/plans" && method === "POST") {
			await handlePlan(request, response);
			return;
		}

		const planExecute = /^\/api\/plans\/([^/]+)\/execute$/.exec(pathname);
		if (planExecute !== null && method === "POST") {
			await handleExecute(planExecute[1] ?? "", response);
			return;
		}

		const executionEvents = /^\/api\/executions\/([^/]+)\/events$/.exec(pathname);
		if (executionEvents !== null && method === "GET") {
			await handleEvents(executionEvents[1] ?? "", request, response);
			return;
		}

		const executionCancel = /^\/api\/executions\/([^/]+)\/cancel$/.exec(pathname);
		if (executionCancel !== null && method === "POST") {
			handleCancel(executionCancel[1] ?? "", response);
			return;
		}

		const fileRoute = /^\/api\/files\/([^/]+)$/.exec(pathname);
		if (fileRoute !== null && (method === "GET" || method === "HEAD")) {
			await handleFile(fileRoute[1] ?? "", method, request, response);
			return;
		}

		throw new HttpProblem(404, "Not found");
	}

	function handleLibrary(response: ServerResponse): void {
		const indexByPaperKey = new Map<string, KnowledgeBasePaper>();
		if (options.knowledgeBases !== undefined) {
			const detail = options.knowledgeBases.get(options.knowledgeBases.ensureDefault().id);
			for (const paper of detail?.papers ?? []) indexByPaperKey.set(paper.paperKey, paper);
		}
		sendJson(response, 200, {
			items: options.library
				.list()
				.map((item) => libraryView(item, indexByPaperKey.get(item.paperKey))),
		});
	}

	async function handleLibraryRemove(
		request: IncomingMessage,
		response: ServerResponse,
	): Promise<void> {
		const body = bodyRecord(await readJson(request));
		const paperKey = requiredString(body.paperKey, "paperKey", 1, 500);
		const removed = options.library.remove(paperKey);
		sendJson(response, 200, { paperKey, removed });
	}

	async function handleUpload(
		request: IncomingMessage,
		response: ServerResponse,
	): Promise<void> {
		const maxBytes = options.config.downloadMaxBytes;
		const declared = Number(request.headers["content-length"] ?? Number.NaN);
		if (Number.isFinite(declared) && declared > maxBytes) {
			throw new HttpProblem(413, `The PDF is larger than the ${maxBytes}-byte limit`);
		}
		const rawName = Array.isArray(request.headers["x-file-name"])
			? request.headers["x-file-name"][0]
			: request.headers["x-file-name"];
		const uploadedTitle = titleFromUploadName(rawName);

		const uploadsDir = path.join(options.downloads.root, "uploads");
		await mkdir(uploadsDir, { recursive: true });
		const tempPath = path.join(
			uploadsDir,
			`.upload-${randomBytes(12).toString("hex")}.part`,
		);
		const handle = await open(tempPath, "wx", 0o600);
		const hash = createHash("sha256");
		let bytes = 0;
		let magic = Buffer.alloc(0);
		try {
			for await (const chunk of request) {
				const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
				bytes += buffer.byteLength;
				if (bytes > maxBytes) {
					throw new HttpProblem(413, `The PDF is larger than the ${maxBytes}-byte limit`);
				}
				if (magic.byteLength < 5) {
					magic = Buffer.concat([magic, buffer.subarray(0, 5 - magic.byteLength)]);
				}
				hash.update(buffer);
				await handle.write(buffer);
			}
			await handle.close();
			if (bytes === 0) throw new HttpProblem(400, "The uploaded file is empty");
			if (magic.toString("latin1") !== "%PDF-") {
				throw new HttpProblem(415, "Only PDF files can be uploaded");
			}

			const sha256 = hash.digest("hex");
			// Identical bytes are the same document even if the filename or source differs.
			const existingItem = options.library.findBySha256(sha256);
			const paperKey = existingItem?.paperKey ?? `upload:${sha256}`;
			const title = existingItem?.title ?? uploadedTitle;
			const relativePath = `uploads/${sha256}.pdf`;
			const destination = path.join(options.downloads.root, ...relativePath.split("/"));
			let duplicate = false;
			try {
				await stat(destination);
				duplicate = true;
			} catch (error) {
				if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
			}
			if (duplicate) {
				await unlink(tempPath).catch(() => {});
			} else {
				try {
					await rename(tempPath, destination);
				} catch (error) {
					if ((error as NodeJS.ErrnoException).code === "EEXIST") {
						duplicate = true;
						await unlink(tempPath).catch(() => {});
					} else {
						throw error;
					}
				}
			}

			const now = new Date().toISOString();
			await options.manifest.load();
			if (!options.manifest.entries().some((entry) => entry.path === relativePath)) {
				await options.manifest.append({
					paperKey,
					title,
					url: "upload://local",
					finalUrl: "upload://local",
					sha256,
					bytes,
					path: relativePath,
					downloadedAt: now,
				});
			}
			const libraryItem = options.library.registerUpload({
				paperKey,
				title,
				relativePath,
				sha256,
				bytes,
				uploadedAt: now,
			});
			if (libraryItem.file !== undefined) options.enqueueParse?.(libraryItem.file.id);
			sendJson(response, 201, {
				paperKey,
				fileId: fileIdFor(relativePath),
				title,
				bytes,
				duplicate,
				queued: libraryItem.file !== undefined && options.enqueueParse !== undefined,
			});
		} catch (error) {
			await handle.close().catch(() => {});
			await unlink(tempPath).catch(() => {});
			throw error;
		}
	}

	async function handleLibraryReparse(
		request: IncomingMessage,
		response: ServerResponse,
	): Promise<void> {
		const body = bodyRecord(await readJson(request));
		const paperKey = requiredString(body.paperKey, "paperKey", 1, 500);
		const item = options.library.get(paperKey);
		if (item?.file === undefined) {
			throw new HttpProblem(400, "This paper has no PDF in the library");
		}
		if (options.enqueueParse === undefined) {
			throw new HttpProblem(501, "PDF parsing is not configured");
		}
		options.enqueueParse(item.file.id, { force: true });
		sendJson(response, 202, { paperKey, fileId: item.file.id, queued: true });
	}

	function requireKnowledgeBases(): KnowledgeBaseService {
		if (options.knowledgeBases === undefined) {
			throw new HttpProblem(501, "Knowledge bases are not configured");
		}
		return options.knowledgeBases;
	}

	function requireRetriever(): HybridRetriever {
		if (options.retriever === undefined) {
			throw new HttpProblem(501, "Retrieval is not configured");
		}
		return options.retriever;
	}

	function requireAnswers(): AnswerService {
		if (options.answers === undefined) {
			throw new HttpProblem(501, "Answer generation is not configured");
		}
		return options.answers;
	}

	function knowledgeBaseProblem(error: unknown): never {
		if (error instanceof KnowledgeBaseError) throw new HttpProblem(error.status, error.message);
		throw error;
	}

	async function handleKnowledgeBaseCreate(
		request: IncomingMessage,
		response: ServerResponse,
	): Promise<void> {
		const service = requireKnowledgeBases();
		const body = bodyRecord(await readJson(request));
		const name = requiredString(body.name, "name", 1, 120);
		const description =
			body.description === undefined
				? undefined
				: requiredString(body.description, "description", 0, 1_000);
		try {
			sendJson(
				response,
				201,
				service.create({
					name,
					...(description === undefined ? {} : { description }),
				}),
			);
		} catch (error) {
			knowledgeBaseProblem(error);
		}
	}

	async function handleKnowledgeBaseRemove(
		request: IncomingMessage,
		response: ServerResponse,
	): Promise<void> {
		const service = requireKnowledgeBases();
		const body = bodyRecord(await readJson(request));
		const knowledgeBaseId = requiredString(body.knowledgeBaseId, "knowledgeBaseId", 1, 64);
		try {
			sendJson(response, 200, {
				knowledgeBaseId,
				removed: service.remove(knowledgeBaseId),
			});
		} catch (error) {
			knowledgeBaseProblem(error);
		}
	}

	function handleKnowledgeBaseDetail(id: string, response: ServerResponse): void {
		const detail = requireKnowledgeBases().get(id);
		if (detail === undefined) throw new HttpProblem(404, "Knowledge base not found");
		sendJson(response, 200, detail);
	}

	async function handleKnowledgeBaseAddPapers(
		request: IncomingMessage,
		response: ServerResponse,
	): Promise<void> {
		const service = requireKnowledgeBases();
		const body = bodyRecord(await readJson(request));
		const knowledgeBaseId = requiredString(body.knowledgeBaseId, "knowledgeBaseId", 1, 64);
		const paperKeys = requiredKeyArray(body.paperKeys, 1, 100);
		try {
			const result = service.addPapers(knowledgeBaseId, paperKeys);
			sendJson(response, 200, { knowledgeBaseId, ...result });
		} catch (error) {
			knowledgeBaseProblem(error);
		}
	}

	async function handleKnowledgeBaseRemovePaper(
		request: IncomingMessage,
		response: ServerResponse,
	): Promise<void> {
		const service = requireKnowledgeBases();
		const body = bodyRecord(await readJson(request));
		const knowledgeBaseId = requiredString(body.knowledgeBaseId, "knowledgeBaseId", 1, 64);
		const paperKey = requiredString(body.paperKey, "paperKey", 1, 500);
		try {
			sendJson(response, 200, {
				knowledgeBaseId,
				paperKey,
				removed: service.removePaper(knowledgeBaseId, paperKey),
			});
		} catch (error) {
			knowledgeBaseProblem(error);
		}
	}

	async function handleKnowledgeBaseReindex(
		request: IncomingMessage,
		response: ServerResponse,
	): Promise<void> {
		const service = requireKnowledgeBases();
		const body = bodyRecord(await readJson(request));
		const knowledgeBaseId = requiredString(body.knowledgeBaseId, "knowledgeBaseId", 1, 64);
		const force = optionalBoolean(body.force, "force") ?? false;
		try {
			const result = service.reindex(knowledgeBaseId, { force });
			sendJson(response, 202, { knowledgeBaseId, ...result });
		} catch (error) {
			knowledgeBaseProblem(error);
		}
	}

	async function handleKnowledgeBaseRetrieve(
		request: IncomingMessage,
		response: ServerResponse,
	): Promise<void> {
		const service = requireKnowledgeBases();
		const retriever = requireRetriever();
		const body = bodyRecord(await readJson(request));
		const knowledgeBaseId = requiredString(body.knowledgeBaseId, "knowledgeBaseId", 1, 64);
		const text = requiredString(body.query, "query", 1, 500);
		const limit = optionalInteger(body.limit, "limit", 1, 50);
		if (service.get(knowledgeBaseId) === undefined) {
			throw new HttpProblem(404, "Knowledge base not found");
		}
		const controller = new AbortController();
		response.on("close", () => controller.abort());
		try {
			const result = await retriever.search({
				knowledgeBaseId,
				text,
				...(limit === undefined ? {} : { limit }),
				signal: controller.signal,
			});
			sendJson(response, 200, result);
		} catch (error) {
			if (controller.signal.aborted) throw new HttpProblem(499, "Retrieval canceled");
			throw error;
		}
	}

	function handleTasks(url: URL, response: ServerResponse): void {
		const tasks = options.tasks;
		if (tasks === undefined) throw new HttpProblem(501, "Tasks are not configured");
		const kindParam = url.searchParams.get("kind");
		const kind = kindParam === null ? undefined : taskKind(kindParam);
		const statusParam = url.searchParams.get("status");
		const status = statusParam === null ? undefined : taskStatus(statusParam);
		const limitParam = url.searchParams.get("limit");
		const limit = limitParam === null ? 20 : Number(limitParam);
		if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
			throw new HttpProblem(400, "limit must be an integer between 1 and 100");
		}
		sendJson(response, 200, {
			tasks: tasks
				.list({
					...(kind === undefined ? {} : { kind }),
					...(status === undefined ? {} : { status }),
					limit,
				})
				.map(taskView),
		});
	}


	async function handleChat(
		request: IncomingMessage,
		response: ServerResponse,
	): Promise<void> {
		const answers = requireAnswers();
		const input = answerInput(bodyRecord(await readJson(request)));
		try {
			const result = await answers.answer(input);
			sendJson(response, 200, result);
		} catch (error) {
			answerProblem(error);
		}
	}

	async function handleChatStream(
		request: IncomingMessage,
		response: ServerResponse,
	): Promise<void> {
		const answers = requireAnswers();
		const input = answerInput(bodyRecord(await readJson(request)));
		response.writeHead(200, {
			"content-type": "text/event-stream; charset=utf-8",
			"cache-control": "no-cache, no-transform",
			connection: "keep-alive",
			"x-accel-buffering": "no",
		});
		response.flushHeaders?.();
		const controller = new AbortController();
		response.on("close", () => controller.abort());
		const send = (event: AnswerStreamEvent): void => {
			if (response.writableEnded || response.destroyed) return;
			try {
				response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
			} catch {
				// The client went away; the abort path will persist the canceled message.
			}
		};
		try {
			for await (const event of answers.stream({ ...input, signal: controller.signal })) {
				send(event);
			}
		} catch (error) {
			if (error instanceof AnswerError) {
				send({
					type: "error",
					error: {
						code: error.code,
						message: error.message,
						retryable: error.retryable,
					},
				});
			} else {
				send({
					type: "error",
					error: {
						code: "answer_failed",
						message: error instanceof Error ? error.message : String(error),
						retryable: true,
					},
				});
			}
		} finally {
			if (!response.writableEnded && !response.destroyed) response.end();
		}
	}

	function answerInput(body: Record<string, unknown>) {
		const question = requiredString(body.question, "question", 1, 2_000);
		const conversationId =
			body.conversationId === undefined || body.conversationId === null
				? undefined
				: requiredString(body.conversationId, "conversationId", 1, 64);
		const scopeValue = bodyRecord(body.scope);
		const kind = scopeValue.kind;
		if (kind !== "library" && kind !== "collection") {
			throw new HttpProblem(400, "scope.kind must be library or collection");
		}
		const knowledgeBaseId =
			scopeValue.knowledgeBaseId === undefined || scopeValue.knowledgeBaseId === null
				? undefined
				: requiredString(scopeValue.knowledgeBaseId, "scope.knowledgeBaseId", 1, 64);
		if (kind === "collection" && knowledgeBaseId === undefined) {
			throw new HttpProblem(400, "scope.knowledgeBaseId is required for a collection");
		}
		const scope: AnswerScope = {
			kind,
			...(knowledgeBaseId === undefined ? {} : { knowledgeBaseId }),
		};
		return {
			question,
			...(conversationId === undefined ? {} : { conversationId }),
			scope,
		};
	}

	function answerProblem(error: unknown): never {
		if (error instanceof AnswerError) {
			throw new HttpProblem(error.status, error.message);
		}
		throw error;
	}

	async function handleSearch(
		request: IncomingMessage,
		response: ServerResponse,
	): Promise<void> {
		const body = bodyRecord(await readJson(request));
		const text = requiredString(body.query, "query", 1, 500);
		const limit = optionalInteger(body.limit, "limit", 1, 100);
		const yearFrom = optionalInteger(body.yearFrom, "yearFrom", 1900, 2100);
		const yearTo = optionalInteger(body.yearTo, "yearTo", 1900, 2100);
		if (yearFrom !== undefined && yearTo !== undefined && yearFrom > yearTo) {
			throw new HttpProblem(400, "yearFrom must not be after yearTo");
		}
		const openAccessOnly = optionalBoolean(body.openAccessOnly, "openAccessOnly");
		const sort = optionalSort(body.sort);
		const year =
			yearFrom === undefined && yearTo === undefined
				? undefined
				: {
						...(yearFrom === undefined ? {} : { from: yearFrom }),
						...(yearTo === undefined ? {} : { to: yearTo }),
					};
		const query: SearchQuery = {
			text,
			...(limit === undefined ? {} : { limit }),
			...(year === undefined ? {} : { year }),
			...(openAccessOnly === undefined ? {} : { openAccessOnly }),
			...(sort === undefined ? {} : { sort }),
		};

		const controller = new AbortController();
		response.on("close", () => controller.abort());
		const deadlineMs = Math.max(1, options.searchTimeoutMs ?? SEARCH_DEADLINE_MS);
		let timedOut = false;
		let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
		// Race independently of provider cooperation: even a provider that ignores the abort signal
		// can no longer leave the browser waiting on this request.
		const deadline = new Promise<never>((_resolve, reject) => {
			deadlineTimer = setTimeout(() => {
				timedOut = true;
				controller.abort(new DOMException("Search timed out", "TimeoutError"));
				reject(new Error("Search deadline exceeded"));
			}, deadlineMs);
		});
		let outcome: SearchOutcome;
		try {
			outcome = await Promise.race([
				options.searcher.search(query, { signal: controller.signal }),
				deadline,
			]);
		} catch (error) {
			if (timedOut) {
				throw new HttpProblem(
					504,
					`Search timed out after ${Math.round(deadlineMs / 1000)} s. ` +
						"The source may be rate limited; try again in a moment.",
				);
			}
			if (controller.signal.aborted) throw new HttpProblem(499, "Search canceled");
			throw error;
		} finally {
			if (deadlineTimer !== undefined) clearTimeout(deadlineTimer);
		}

		const snapshot = options.searches.create({ query, papers: outcome.papers });
		const candidatesByPaper = new Map<string, PersistedCandidate[]>();
		for (const candidate of snapshot.candidates) {
			const list = candidatesByPaper.get(candidate.paperKey);
			if (list === undefined) candidatesByPaper.set(candidate.paperKey, [candidate]);
			else list.push(candidate);
		}
		const papers = snapshot.papers.map((paper) => {
			const views = (candidatesByPaper.get(paper.key) ?? []).map((candidate) => ({
				candidateId: candidate.id,
				source: candidate.source,
				...(candidate.license === undefined ? {} : { license: candidate.license }),
				...(candidate.version === undefined ? {} : { version: candidate.version }),
				host: urlHost(candidate.url),
				displayUrl: displayUrl(candidate.url),
			}));
			return {
				key: paper.key,
				title: paper.title,
				authors: paper.authors.map((author) => author.name),
				...(paper.year === undefined ? {} : { year: paper.year }),
				...(paper.venue === undefined ? {} : { venue: paper.venue }),
				...(paper.abstract === undefined ? {} : { abstract: paper.abstract }),
				...(paper.citationCount === undefined ? {} : { citationCount: paper.citationCount }),
				...(paper.isOpenAccess === undefined ? {} : { isOpenAccess: paper.isOpenAccess }),
				identifiers: paper.identifiers,
				fieldsOfStudy: paper.fieldsOfStudy,
				candidates: views,
			};
		});

		sendJson(response, 200, {
			searchId: snapshot.id,
			papers,
			errors: outcome.errors,
			...(outcome.total === undefined ? {} : { total: outcome.total }),
			...(outcome.nextOffset === undefined ? {} : { nextOffset: outcome.nextOffset }),
		});
	}

	async function handlePlan(
		request: IncomingMessage,
		response: ServerResponse,
	): Promise<void> {
		const body = bodyRecord(await readJson(request));
		const searchId = requiredString(body.searchId, "searchId", 1, 64);
		const snapshot = options.searches.get(searchId);
		if (snapshot === undefined) {
			throw new HttpProblem(410, "The search expired; run it again");
		}
		const candidateIds = requiredStringArray(body.candidateIds, 1, 100);
		const subdir = body.subdir === undefined ? "" : requiredString(body.subdir, "subdir", 0, 200);
		const conflict =
			body.conflict === undefined
				? undefined
				: body.conflict === "rename" || body.conflict === "skip"
					? body.conflict
					: (() => {
							throw new HttpProblem(400, "conflict must be rename or skip");
						})();
		const force = optionalBoolean(body.force, "force") ?? false;
		const papersByKey = new Map(snapshot.papers.map((paper) => [paper.key, paper]));

		const selected: DownloadCandidate[] = [];
		for (const candidateId of candidateIds) {
			const record = options.searches.candidate(candidateId);
			if (record === undefined || record.searchId !== searchId) {
				throw new HttpProblem(400, `Unknown candidate id: ${candidateId}`);
			}
			const paper = papersByKey.get(record.paperKey);
			if (paper === undefined) {
				throw new HttpProblem(400, `Unknown candidate id: ${candidateId}`);
			}
			selected.push({
				candidateId: record.id,
				paperKey: record.paperKey,
				title: paper.title,
				authors: paper.authors.map((author) => author.name),
				...(paper.year === undefined ? {} : { year: paper.year }),
				url: record.url,
				source: record.source,
				...(record.license === undefined ? {} : { license: record.license }),
				...(record.version === undefined ? {} : { version: record.version }),
			});
		}

		let plan: DownloadPlan;
		try {
			plan = await options.downloads.plan({
				subdir,
				...(conflict === undefined ? {} : { conflict }),
				force,
				items: selected,
			});
		} catch (error) {
			if (
				error instanceof DownloadRequestError ||
				error instanceof DownloadPathError ||
				error instanceof DownloadFailure
			) {
				throw new HttpProblem(400, error.message);
			}
			throw error;
		}
		plans.set(plan.id, { plan, createdAt: Date.now() });
		sweep(plans, MAX_PLANS, (record) => record.createdAt, PLAN_TTL_MS);

		sendJson(response, 200, planView(plan));
	}

	async function handleExecute(planId: string, response: ServerResponse): Promise<void> {
		const record = plans.get(planId);
		if (record === undefined) {
			throw new HttpProblem(404, "Plan not found");
		}
		if (record.executionId !== undefined) {
			const existing = executions.get(record.executionId);
			if (existing !== undefined) {
				sendJson(response, 200, {
					executionId: existing.id,
					planId,
					status: existing.status,
				});
				return;
			}
		}

		const execution: ExecutionRecord = {
			id: randomBytes(18).toString("base64url"),
			planId,
			controller: new AbortController(),
			events: [],
			subscribers: new Set(),
			createdAt: Date.now(),
			status: "running",
			summaryEmitted: false,
		};
		executions.set(execution.id, execution);
		record.executionId = execution.id;
		sweep(executions, MAX_EXECUTIONS, (value) => value.createdAt, EXECUTION_TTL_MS);

		void options.downloads
			.execute(record.plan, {
				signal: execution.controller.signal,
				onEvent: (event) => {
					publish(execution, event);
					if (event.type === "item_done") {
						try {
							registerLibraryItem(record.plan, event.result);
						} catch (error) {
							publish(execution, {
								type: "error",
								message: `Library update failed: ${
									error instanceof Error ? error.message : String(error)
								}`,
							});
						}
					}
				},
			})
			.then(() => {
				execution.status = "completed";
			})
			.catch((error: unknown) => {
				execution.status = "failed";
				publish(execution, {
					type: "error",
					message: error instanceof Error ? error.message : String(error),
				});
				if (!execution.summaryEmitted) {
					const summary: DownloadSummary = {
						total: record.plan.items.length,
						downloaded: 0,
						skippedDuplicate: 0,
						skippedConflict: 0,
						failed: record.plan.items.length,
						canceled: 0,
					};
					publish(execution, { type: "summary", summary });
				}
			});

		sendJson(response, 202, {
			executionId: execution.id,
			planId,
			status: "running",
		});
	}

	async function handleEvents(
		executionId: string,
		request: IncomingMessage,
		response: ServerResponse,
	): Promise<void> {
		const execution = executions.get(executionId);
		if (execution === undefined) {
			throw new HttpProblem(404, "Execution not found");
		}
		const record: ExecutionRecord = execution;
		response.writeHead(200, {
			"Content-Type": "text/event-stream; charset=utf-8",
			"Cache-Control": "no-store",
			Connection: "keep-alive",
			"X-Accel-Buffering": "no",
		});
		let closed = false;
		let heartbeat: NodeJS.Timeout | undefined;

		function finish(): void {
			if (closed) return;
			closed = true;
			if (heartbeat !== undefined) clearInterval(heartbeat);
			record.subscribers.delete(listener);
			response.end();
		}

		function listener(event: DownloadEvent): void {
			if (closed) return;
			writeSse(response, event);
			if (event.type === "summary") finish();
		}

		for (const event of record.events) {
			writeSse(response, event);
			if (event.type === "summary") {
				finish();
				return;
			}
		}
		if (record.status !== "running") {
			finish();
			return;
		}
		record.subscribers.add(listener);
		heartbeat = setInterval(() => {
			if (!closed) response.write(": ping\n\n");
		}, 15_000);
		heartbeat.unref();
		request.on("close", finish);
		response.on("close", finish);
	}

	function handleCancel(executionId: string, response: ServerResponse): void {
		const execution = executions.get(executionId);
		if (execution === undefined) {
			throw new HttpProblem(404, "Execution not found");
		}
		if (execution.status === "running") execution.controller.abort();
		sendJson(response, 202, { executionId, canceled: true });
	}

	async function handleFile(
		fileId: string,
		method: string,
		request: IncomingMessage,
		response: ServerResponse,
	): Promise<void> {
		await options.manifest.load();
		const entry = options.manifest.entries().find((candidate) => fileIdFor(candidate.path) === fileId);
		if (entry === undefined) {
			throw new HttpProblem(404, "File not found");
		}
		let absolutePath: string;
		try {
			absolutePath = fromPosixRelative(options.downloads.root, entry.path);
		} catch {
			throw new HttpProblem(404, "File not found");
		}
		let size: number;
		try {
			const stats = await stat(absolutePath);
			if (!stats.isFile()) throw new HttpProblem(404, "File not found");
			size = stats.size;
			// A tampered manifest or a link inside the root must not expose files elsewhere.
			const realRoot = await realpath(options.downloads.root);
			const realFile = await realpath(absolutePath);
			const relative = path.relative(realRoot, realFile);
			if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
				throw new HttpProblem(404, "File not found");
			}
		} catch (error) {
			if (error instanceof HttpProblem) throw error;
			throw new HttpProblem(404, "File not found");
		}

		const range = parseRange(request.headers.range, size);
		if (range === "invalid") {
			response.writeHead(416, {
				"Content-Range": `bytes */${size}`,
				"Content-Type": "text/plain; charset=utf-8",
			});
			response.end("Range not satisfiable");
			return;
		}
		const filename = path.posix.basename(entry.path);
		const headers: Record<string, string | number> = {
			"Content-Type": "application/pdf",
			"Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(filename)}`,
			"Accept-Ranges": "bytes",
			"Cache-Control": "private, no-store",
			"X-Content-Type-Options": "nosniff",
		};
		if (range === undefined) {
			headers["Content-Length"] = size;
			response.writeHead(200, headers);
			if (method === "HEAD") {
				response.end();
				return;
			}
			const stream = createReadStream(absolutePath);
			stream.on("error", () => response.destroy());
			stream.pipe(response);
			return;
		}
		headers["Content-Range"] = `bytes ${range.start}-${range.end}/${size}`;
		headers["Content-Length"] = range.end - range.start + 1;
		response.writeHead(206, headers);
		if (method === "HEAD") {
			response.end();
			return;
		}
		const stream = createReadStream(absolutePath, { start: range.start, end: range.end });
		stream.on("error", () => response.destroy());
		stream.pipe(response);
	}

	function registerLibraryItem(plan: DownloadPlan, result: DownloadResult): void {
		if (result.status !== "downloaded" && result.status !== "skipped_duplicate") return;
		if (result.relativePath === undefined) return;
		const item = plan.items.find((entry) => entry.candidateId === result.candidateId);
		if (item === undefined) return;
		const common = {
			paperKey: item.paperKey,
			title: item.title,
			url: item.url,
			...(item.license === undefined ? {} : { license: item.license }),
		};
		if (
			result.status === "downloaded" &&
			result.sha256 !== undefined &&
			result.bytes !== undefined
		) {
			const libraryItem = options.library.registerDownloaded({
				...common,
				relativePath: result.relativePath,
				sha256: result.sha256,
				bytes: result.bytes,
				sourceUrl: item.url,
				finalUrl: item.url,
			});
			if (libraryItem.file !== undefined) options.enqueueParse?.(libraryItem.file.id);
			return;
		}
		const libraryItem = options.library.registerPaper(common);
		if (libraryItem.file !== undefined) options.enqueueParse?.(libraryItem.file.id);
	}

	function publish(execution: ExecutionRecord, event: DownloadEvent): void {
		if (event.type === "summary") execution.summaryEmitted = true;
		execution.events.push(event);
		if (execution.events.length > MAX_EVENTS) {
			execution.events.splice(0, execution.events.length - MAX_EVENTS);
		}
		for (const subscriber of [...execution.subscribers]) {
			try {
				subscriber(event);
			} catch {
				execution.subscribers.delete(subscriber);
			}
		}
	}

	function handleStatic(method: string, pathname: string, response: ServerResponse): void {
		if (method !== "GET" && method !== "HEAD") {
			throw new HttpProblem(405, "Method not allowed");
		}
		if (pathname === "/favicon.ico") {
			response.writeHead(204);
			response.end();
			return;
		}
		const asset = STATIC_FILES[pathname];
		if (asset === undefined) {
			throw new HttpProblem(404, "Not found");
		}
		void readFile(path.join(publicRoot, asset.file))
			.then((body) => {
				response.writeHead(200, {
					"Content-Type": asset.type,
					"Content-Length": body.byteLength,
					"Cache-Control": "no-store",
					"Content-Security-Policy": PAGE_CSP,
					"X-Frame-Options": "DENY",
					"Referrer-Policy": "no-referrer",
				});
				if (method === "HEAD") response.end();
				else response.end(body);
			})
			.catch((error: unknown) => {
				if (response.headersSent) {
					response.destroy();
					return;
				}
				sendJson(response, 500, {
					error: error instanceof Error ? error.message : String(error),
				});
			});
	}

	function isAuthenticated(request: IncomingMessage): boolean {
		const session = parseCookies(request.headers.cookie)[SESSION_COOKIE];
		if (session === undefined) return false;
		const expiresAt = sessions.get(session);
		if (expiresAt === undefined) return false;
		if (expiresAt < Date.now()) {
			sessions.delete(session);
			return false;
		}
		sessions.set(session, Date.now() + SESSION_TTL_MS);
		return true;
	}

	async function close(): Promise<void> {
		for (const execution of executions.values()) execution.controller.abort();
		server.closeAllConnections();
		await new Promise<void>((resolve) => {
			server.close(() => resolve());
		});
	}

	await mkdir(publicRoot, { recursive: true });

	return {
		url: `${origin}/`,
		token,
		port,
		close,
	};
}

function setCommonHeaders(response: ServerResponse): void {
	response.setHeader("X-Content-Type-Options", "nosniff");
	response.setHeader("Referrer-Policy", "no-referrer");
	response.setHeader("X-Robots-Tag", "noindex");
}

function assertOrigin(request: IncomingMessage, allowed: ReadonlySet<string>): void {
	const origin = request.headers.origin;
	if (origin === undefined || !allowed.has(origin)) {
		throw new HttpProblem(403, "Unexpected Origin header");
	}
}

function sendJson(response: ServerResponse, status: number, value: unknown): void {
	const body = JSON.stringify(value);
	response.writeHead(status, {
		"Content-Type": "application/json; charset=utf-8",
		"Content-Length": Buffer.byteLength(body),
		"Cache-Control": "no-store",
	});
	response.end(body);
}

async function readJson(request: IncomingMessage): Promise<unknown> {
	const chunks: Buffer[] = [];
	let total = 0;
	for await (const chunk of request) {
		const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
		total += buffer.length;
		if (total > MAX_BODY_BYTES) {
			throw new HttpProblem(413, "Request body is too large");
		}
		chunks.push(buffer);
	}
	if (total === 0) return undefined;
	try {
		return JSON.parse(Buffer.concat(chunks).toString("utf8"));
	} catch {
		throw new HttpProblem(400, "Request body must be JSON");
	}
}

function bodyRecord(value: unknown): Record<string, unknown> {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		throw new HttpProblem(400, "Request body must be a JSON object");
	}
	return value as Record<string, unknown>;
}

function requiredString(value: unknown, name: string, min: number, max: number): string {
	if (typeof value !== "string") throw new HttpProblem(400, `${name} must be a string`);
	const trimmed = value.trim();
	if (trimmed.length < min || trimmed.length > max) {
		throw new HttpProblem(400, `${name} must be ${min}-${max} characters`);
	}
	return trimmed;
}

function requiredStringArray(value: unknown, min: number, max: number): string[] {
	if (!Array.isArray(value) || value.length < min || value.length > max) {
		throw new HttpProblem(400, `Expected an array of ${min}-${max} ids`);
	}
	const result: string[] = [];
	for (const item of value) {
		if (typeof item !== "string" || item.length === 0 || item.length > 64) {
			throw new HttpProblem(400, "Candidate ids must be short strings");
		}
		result.push(item);
	}
	return result;
}

function requiredKeyArray(value: unknown, min: number, max: number): string[] {
	if (!Array.isArray(value) || value.length < min || value.length > max) {
		throw new HttpProblem(400, `Expected an array of ${min}-${max} paper keys`);
	}
	const result: string[] = [];
	for (const item of value) {
		if (typeof item !== "string") {
			throw new HttpProblem(400, "Paper keys must be strings");
		}
		const key = item.trim();
		if (key.length === 0 || key.length > 500) {
			throw new HttpProblem(400, "Paper keys must be 1-500 characters");
		}
		result.push(key);
	}
	return result;
}

const TASK_KINDS: ReadonlySet<string> = new Set([
	"download",
	"parse",
	"embed",
	"index",
	"agent_run",
]);
const TASK_STATUSES: ReadonlySet<string> = new Set([
	"queued",
	"running",
	"succeeded",
	"failed",
	"canceled",
	"interrupted",
]);

function taskKind(value: string): TaskKind {
	if (!TASK_KINDS.has(value)) throw new HttpProblem(400, `Unknown task kind: ${value}`);
	return value as TaskKind;
}

function taskStatus(value: string): TaskStatus {
	if (!TASK_STATUSES.has(value)) throw new HttpProblem(400, `Unknown task status: ${value}`);
	return value as TaskStatus;
}

function taskView(task: TaskRecord): unknown {
	return {
		id: task.id,
		kind: task.kind,
		status: task.status,
		title: task.title,
		...(task.progress === undefined ? {} : { progress: task.progress }),
		...(task.result === undefined ? {} : { result: task.result }),
		...(task.error === undefined ? {} : { error: task.error }),
		createdAt: task.createdAt,
		...(task.startedAt === undefined ? {} : { startedAt: task.startedAt }),
		...(task.finishedAt === undefined ? {} : { finishedAt: task.finishedAt }),
	};
}

function optionalInteger(
	value: unknown,
	name: string,
	min: number,
	max: number,
): number | undefined {
	if (value === undefined || value === null) return undefined;
	if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
		throw new HttpProblem(400, `${name} must be an integer between ${min} and ${max}`);
	}
	return value;
}

function optionalBoolean(value: unknown, name: string): boolean | undefined {
	if (value === undefined || value === null) return undefined;
	if (typeof value !== "boolean") throw new HttpProblem(400, `${name} must be a boolean`);
	return value;
}

function optionalSort(value: unknown): SearchSort | undefined {
	if (value === undefined || value === null) return undefined;
	if (value === "relevance" || value === "citationCount" || value === "publicationDate") {
		return value;
	}
	throw new HttpProblem(400, "sort must be relevance, citationCount or publicationDate");
}

function planView(plan: DownloadPlan): unknown {
	const items = plan.items.map((item) => ({
		candidateId: item.candidateId,
		paperKey: item.paperKey,
		title: item.title,
		relativePath: item.relativePath,
		host: urlHost(item.url),
		source: item.source,
		...(item.license === undefined ? {} : { license: item.license }),
		...(item.version === undefined ? {} : { version: item.version }),
		action: item.action,
		...(item.note === undefined ? {} : { note: item.note }),
		...(item.error === undefined ? {} : { error: item.error }),
	}));
	return {
		planId: plan.id,
		root: plan.root,
		rootDisplay: displayPath(plan.root),
		subdir: plan.subdir,
		conflict: plan.conflict,
		force: plan.force,
		createdAt: plan.createdAt,
		items,
		summary: {
			total: items.length,
			download: items.filter((item) => item.action === "download").length,
			skipped: items.filter((item) => item.action.startsWith("skip_")).length,
			blocked: items.filter((item) => item.action === "blocked").length,
		},
	};
}

function titleFromUploadName(raw: string | undefined): string {
	let name = "upload.pdf";
	if (raw !== undefined && raw.length > 0) {
		try {
			name = decodeURIComponent(raw);
		} catch {
			name = raw;
		}
	}
	const base = path.basename(name).replace(/[\u0000-\u001f<>:"/\\|?*]/g, "_");
	const title = base
		.replace(/\.pdf$/i, "")
		.replace(/[_-]+/g, " ")
		.replace(/\s+/g, " ")
		.trim();
	return (title.length === 0 ? "Untitled paper" : title).slice(0, 300);
}

function libraryView(item: LibraryItem, index?: KnowledgeBasePaper): unknown {
	return {
		paperKey: item.paperKey,
		title: item.title,
		authors: item.authors.map((author) => author.name),
		...(item.year === undefined ? {} : { year: item.year }),
		...(item.venue === undefined ? {} : { venue: item.venue }),
		tags: item.tags,
		...(item.notes === undefined ? {} : { notes: item.notes }),
		addedAt: item.addedAt,
		...(item.file === undefined
			? {}
			: {
					file: {
						relativePath: item.file.relativePath,
						bytes: item.file.bytes,
						sha256: item.file.sha256,
						downloadedAt: item.file.downloadedAt,
						fileId: fileIdFor(item.file.relativePath),
					},
				}),
		...(item.document === undefined
			? {}
			: {
					document: {
						id: item.document.id,
						status: item.document.status,
						...(item.document.pageCount === undefined
							? {}
							: { pageCount: item.document.pageCount }),
						chunkCount: item.document.chunkCount,
						...(item.document.error === undefined
							? {}
							: { error: item.document.error }),
					},
				}),
		...(index === undefined
			? {}
			: {
					index: {
						state: index.state,
						chunkCount: index.chunkCount,
						embeddedChunkCount: index.embeddedChunkCount,
					},
				}),
	};
}

function resultView(result: DownloadResult): unknown {
	const previewable = result.status === "downloaded" || result.status === "skipped_duplicate";
	return {
		...result,
		...(result.relativePath === undefined || !previewable
			? {}
			: {
					fileId: fileIdFor(result.relativePath),
					filename: path.posix.basename(result.relativePath),
				}),
	};
}

function writeSse(response: ServerResponse, event: DownloadEvent): void {
	const view =
		event.type === "item_done" ? { type: event.type, result: resultView(event.result) } : event;
	response.write(`event: ${event.type}\ndata: ${JSON.stringify(view)}\n\n`);
}

function parseCookies(header: string | undefined): Record<string, string> {
	const result: Record<string, string> = {};
	if (header === undefined) return result;
	for (const part of header.split(";")) {
		const index = part.indexOf("=");
		if (index < 0) continue;
		const key = part.slice(0, index).trim();
		const value = part.slice(index + 1).trim();
		if (key.length > 0) result[key] = value;
	}
	return result;
}

function constantTimeEquals(left: string, right: string): boolean {
	const leftBuffer = Buffer.from(left);
	const rightBuffer = Buffer.from(right);
	if (leftBuffer.length !== rightBuffer.length) return false;
	return timingSafeEqual(leftBuffer, rightBuffer);
}

function urlHost(value: string): string {
	try {
		return new URL(value).host;
	} catch {
		return "unknown";
	}
}

function displayUrl(value: string): string {
	try {
		const url = new URL(value);
		const display = `${url.host}${url.pathname}`;
		return display.length > 140 ? `${display.slice(0, 137)}...` : display;
	} catch {
		return value.length > 140 ? `${value.slice(0, 137)}...` : value;
	}
}

function parseRange(
	value: string | undefined,
	size: number,
): { readonly start: number; readonly end: number } | "invalid" | undefined {
	if (value === undefined || value.trim().length === 0) return undefined;
	const match = /^bytes=(\d*)-(\d*)$/.exec(value.trim());
	if (match === null) return "invalid";
	const startRaw = match[1] ?? "";
	const endRaw = match[2] ?? "";
	if (startRaw.length === 0 && endRaw.length === 0) return "invalid";
	if (startRaw.length === 0) {
		const suffix = Number(endRaw);
		if (!Number.isInteger(suffix) || suffix <= 0) return "invalid";
		const start = Math.max(0, size - suffix);
		return { start, end: size - 1 };
	}
	const start = Number(startRaw);
	let end = endRaw.length === 0 ? size - 1 : Number(endRaw);
	if (!Number.isInteger(start) || !Number.isInteger(end)) return "invalid";
	if (start < 0 || start >= size || end < start) return "invalid";
	end = Math.min(end, size - 1);
	return { start, end };
}

function sweep<T>(
	map: Map<string, T>,
	max: number,
	createdAt: (value: T) => number,
	ttlMs: number,
): void {
	const now = Date.now();
	for (const [key, value] of map) {
		if (now - createdAt(value) > ttlMs) map.delete(key);
	}
	while (map.size > max) {
		const oldest = map.keys().next().value;
		if (oldest === undefined) break;
		map.delete(oldest);
	}
}
