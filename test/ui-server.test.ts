import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AnswerService } from "../src/answer/answer-service.ts";
import type {
	ChatMessage,
	ChatModel,
	ChatStreamEvent,
	ChatStreamOptions,
} from "../src/answer/model.ts";
import type { Paper } from "../src/domain/paper.ts";
import type { DownloadEvent } from "../src/domain/download.ts";
import { DownloadService } from "../src/download/service.ts";
import { DownloadManifest } from "../src/download/manifest.ts";
import type { DownloadedTempFile, PdfDownloadRequest, PdfFetcher } from "../src/download/fetcher.ts";
import { KnowledgeBaseService } from "../src/knowledge/knowledge-base-service.ts";
import { LibraryService } from "../src/library/library-service.ts";
import { HybridRetriever } from "../src/rag/hybrid-retriever.ts";
import type { PaperSearcher, SearchOutcome } from "../src/search/service.ts";
import { openStore, type ResearchStore } from "../src/store/store.ts";
import { startUiServer, type UiServerHandle } from "../src/ui/server.ts";
import type { AppConfig } from "../src/config.ts";
import { makePaper } from "./fake-provider.ts";
import { addPaper } from "./rag-fixtures.ts";

const PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n");
const TOKEN = "test-startup-token";

class FakeFetcher implements PdfFetcher {
	async download(request: PdfDownloadRequest): Promise<DownloadedTempFile> {
		if (request.signal?.aborted) throw new Error("canceled");
		const tempPath = path.join(request.directory, `.fake-${randomUUID()}.part`);
		await writeFile(tempPath, PDF);
		return {
			tempPath,
			bytes: PDF.length,
			sha256: createHash("sha256").update(PDF).digest("hex"),
			finalUrl: request.url,
			contentType: "application/pdf",
		};
	}
}

class FakeChatModel implements ChatModel {
	readonly provider = "fake";
	readonly model = "fake-answer";
	readonly calls: Array<{
		messages: readonly ChatMessage[];
		options?: ChatStreamOptions;
	}> = [];

	async *stream(
		messages: readonly ChatMessage[],
		options?: ChatStreamOptions,
	): AsyncIterable<ChatStreamEvent> {
		this.calls.push({ messages, options });
		yield { type: "delta", text: "The paper uses diffusion [1]." };
		yield { type: "done", usage: { inputTokens: 8, outputTokens: 4 } };
	}
}

const searcher: PaperSearcher = {
	async search(query): Promise<SearchOutcome> {
		// Simulates a provider that ignores the abort signal; the server deadline must still answer.
		if (query.text === "hang") await new Promise<never>(() => {});
		const paper: Paper = makePaper({			key: "doi:10.1000/ui",
			title: "A Paper With A PDF",
			authors: [{ name: "Ada Lovelace" }],
			year: 2024,
			identifiers: { doi: "10.1000/ui" },
			pdfCandidates: [{ url: "https://example.org/a.pdf", source: "openalex", version: "unknown" }],
		});
		return { papers: [paper], errors: [] };
	},
};

function config(root: string): AppConfig {
	return {
		openAlexBaseUrl: "https://api.openalex.org",
		semanticScholarBaseUrl: "https://api.semanticscholar.org",
		httpTimeoutMs: 1000,
		httpMaxAttempts: 1,
		defaultLimit: 10,
		dataDir: root,
		dbPath: path.join(root, "research.db"),
		parseMaxPages: 500,
		downloadRoot: root,
		downloadConcurrency: 2,
		downloadMaxBytes: 1024 * 1024,
		downloadTimeoutMs: 5000,
		downloadIdleTimeoutMs: 1000,
		downloadConflict: "rename",
		uiPort: 0,
	};
}

interface SearchResponse {
	readonly searchId: string;
	readonly papers: ReadonlyArray<{ readonly candidates: ReadonlyArray<{ readonly candidateId: string }> }>;
}

interface PlanResponse {
	readonly planId: string;
	readonly items: ReadonlyArray<{ readonly action: string }>;
}

interface ExecuteResponse {
	readonly executionId: string;
}

interface LibraryResponse {
	readonly items: ReadonlyArray<{
		readonly paperKey: string;
		readonly title: string;
		readonly file?: { readonly relativePath: string; readonly fileId: string };
	}>;
}

describe("UI server", () => {
	let root: string;
	let handle: UiServerHandle;
	let store: ResearchStore;
	let knowledgeBase: KnowledgeBaseService;
	let origin: string;
	let cookie: string | undefined;
	const parsedFileIds: string[] = [];

	beforeEach(async () => {
		root = await mkdtemp(path.join(os.tmpdir(), "ara-ui-"));
		parsedFileIds.length = 0;
		store = openStore({ path: ":memory:" });
		const manifest = new DownloadManifest(root);
		const downloads = new DownloadService({
			root,
			fetcher: new FakeFetcher(),
			manifest,
			maxAttempts: 1,
			maxBytes: 1024 * 1024,
			timeoutMs: 5000,
		});
		const library = new LibraryService({
			papers: store.papers,
			files: store.files,
			library: store.library,
			onRegistered: (item) => knowledgeBase.addToDefault(item.paperKey),
			onRemoved: (paperKey) => knowledgeBase.removeFromDefault(paperKey),
		});
		knowledgeBase = new KnowledgeBaseService({
			knowledgeBases: store.knowledgeBases,
			papers: store.papers,
			documents: store.documents,
		});
		knowledgeBase.ensureDefault();
		const retriever = new HybridRetriever({
			retrieval: store.retrieval,
			embeddings: store.embeddings,
			documents: store.documents,
			papers: store.papers,
		});
		const answers = new AnswerService({
			retrieval: retriever,
			knowledgeBases: knowledgeBase,
			conversations: store.conversations,
			model: new FakeChatModel(),
		});
		handle = await startUiServer({
			searcher,
			searches: store.searches,
			downloads,
			library,
			enqueueParse: (fileId) => parsedFileIds.push(fileId),
			knowledgeBases: knowledgeBase,
			retriever,
			answers,
			tasks: store.tasks,
			manifest,
			config: config(root),
			token: TOKEN,
			searchTimeoutMs: 500,
		});
		origin = `http://127.0.0.1:${handle.port}`;
		cookie = undefined;
	});

	afterEach(async () => {
		await handle.close();
		store.database.close();
		await rm(root, { recursive: true, force: true });
	});

	async function authenticate(): Promise<void> {
		const response = await fetch(`${origin}/api/auth`, {
			method: "POST",
			headers: { "content-type": "application/json", origin },
			body: JSON.stringify({ token: TOKEN }),
		});
		expect(response.status).toBe(204);
		cookie = (response.headers.get("set-cookie") ?? "").split(";")[0];
		expect(cookie).toContain("research_ui_session=");
	}

	async function post(pathname: string, body: unknown, withOrigin = true): Promise<Response> {
		return fetch(`${origin}${pathname}`, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				...(cookie === undefined ? {} : { cookie }),
				...(withOrigin ? { origin } : {}),
			},
			body: JSON.stringify(body),
		});
	}

	it("serves the shell without data and requires a session", async () => {
		const shell = await fetch(`${origin}/`);
		expect(shell.status).toBe(200);
		expect(await shell.text()).toContain("Academic Research");

		const session = await fetch(`${origin}/api/session`);
		expect(session.status).toBe(401);

		const bad = await post("/api/auth", { token: "wrong" });
		expect(bad.status).toBe(401);

		await authenticate();
		const good = await fetch(`${origin}/api/session`, { headers: { cookie: cookie ?? "" } });
		expect(good.status).toBe(200);
		expect(((await good.json()) as { root: string }).root).toBe(root);
	});

	it("rejects state-changing requests without the exact Origin", async () => {
		await authenticate();
		const response = await post("/api/search", { query: "rag" }, false);
		expect(response.status).toBe(403);
	});

	it("returns 504 instead of leaving a search pending forever", async () => {
		await authenticate();
		const started = Date.now();
		const response = await post("/api/search", { query: "hang" });
		expect(response.status).toBe(504);
		const body = (await response.json()) as { error: string };
		expect(body.error).toContain("timed out");
		expect(Date.now() - started).toBeLessThan(5000);
	});

	it("searches and rejects forged or escaping plans", async () => {
		await authenticate();
		const searchResponse = await post("/api/search", { query: "rag" });
		expect(searchResponse.status).toBe(200);
		const search = (await searchResponse.json()) as SearchResponse;
		const candidateId = search.papers[0].candidates[0].candidateId;
		expect(search.searchId).toBeTruthy();

		const forged = await post("/api/plans", {
			searchId: search.searchId,
			candidateIds: ["999:999"],
		});
		expect(forged.status).toBe(400);

		const traversal = await post("/api/plans", {
			searchId: search.searchId,
			candidateIds: [candidateId],
			subdir: "../escape",
		});
		expect(traversal.status).toBe(400);
	});

	it("answers from the library with citations and streams the same pipeline", async () => {
		await authenticate();
		const paper = addPaper(store, "doi:10.1/chat", [
			{
				text: "The diffusion model generates IPv6 target addresses.",
				sectionPath: "2 Method",
				pageStart: 3,
				pageEnd: 3,
			},
		]);
		knowledgeBase.addToDefault(paper.paperKey);

		const response = await post("/api/chat", {
			scope: { kind: "library" },
			question: "How does diffusion generate IPv6 addresses?",
		});
		expect(response.status).toBe(200);
		const result = (await response.json()) as {
			conversationId: string;
			messageId: string;
			status: string;
			answer: string;
			citations: Array<{
				ordinal: number;
				chunkId: string;
				pageStart: number;
				sectionPath?: string;
			}>;
		};
		expect(result.status).toBe("answered");
		expect(result.answer).toContain("[1]");
		expect(result.citations[0]).toMatchObject({
			ordinal: 1,
			pageStart: 3,
			sectionPath: "2 Method",
		});

		const listResponse = await fetch(`${origin}/api/conversations`, {
			headers: { cookie: cookie ?? "" },
		});
		const list = (await listResponse.json()) as {
			conversations: Array<{ id: string; title: string }>;
		};
		expect(list.conversations[0]?.id).toBe(result.conversationId);

		const detailResponse = await fetch(
			`${origin}/api/conversations/${result.conversationId}`,
			{ headers: { cookie: cookie ?? "" } },
		);
		const detail = (await detailResponse.json()) as {
			messages: Array<{ role: string; citations: unknown[] }>;
		};
		expect(detail.messages).toHaveLength(2);
		expect(detail.messages[1]?.citations).toHaveLength(1);

		const streamResponse = await fetch(`${origin}/api/chat/stream`, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				origin,
				cookie: cookie ?? "",
			},
			body: JSON.stringify({
				scope: { kind: "library" },
				question: "What model generates the addresses?",
			}),
		});
		expect(streamResponse.status).toBe(200);
		const streamText = await streamResponse.text();
		expect(streamText).toContain("event: start");
		expect(streamText).toContain("event: delta");
		expect(streamText).toContain("event: done");
	});

	it("accepts a local PDF upload, registers it in My Library, and serves it", async () => {
		await authenticate();
		const upload = await fetch(`${origin}/api/uploads`, {
			method: "POST",
			headers: {
				"content-type": "application/pdf",
				"x-file-name": encodeURIComponent("My Uploaded Paper.pdf"),
				origin,
				cookie: cookie ?? "",
			},
			body: PDF,
		});
		expect(upload.status).toBe(201);
		const created = (await upload.json()) as {
			paperKey: string;
			fileId: string;
			title: string;
			duplicate: boolean;
			queued: boolean;
		};
		expect(created.paperKey).toMatch(/^upload:/);
		expect(created.title).toBe("My Uploaded Paper");
		expect(created.duplicate).toBe(false);
		expect(created.queued).toBe(true);
		expect(parsedFileIds).toHaveLength(1);

		const libraryResponse = await fetch(`${origin}/api/library`, {
			headers: { cookie: cookie ?? "" },
		});
		expect(libraryResponse.status).toBe(200);
		const library = (await libraryResponse.json()) as {
			items: Array<{
				title: string;
				index?: { state: string };
				file?: { fileId: string };
			}>;
		};
		const item = library.items.find((entry) => entry.title === "My Uploaded Paper");
		expect(item?.file?.fileId).toBe(created.fileId);
		expect(item?.index?.state).toBe("no_document");

		const file = await fetch(`${origin}/api/files/${created.fileId}`, {
			headers: { cookie: cookie ?? "" },
		});
		expect(file.status).toBe(200);
		expect(Buffer.from(await file.arrayBuffer()).subarray(0, 5).toString("latin1")).toBe(
			"%PDF-",
		);

		const duplicate = await fetch(`${origin}/api/uploads`, {
			method: "POST",
			headers: {
				"content-type": "application/pdf",
				"x-file-name": encodeURIComponent("Renamed Copy.pdf"),
				origin,
				cookie: cookie ?? "",
			},
			body: PDF,
		});
		expect(duplicate.status).toBe(201);
		expect(((await duplicate.json()) as { duplicate: boolean }).duplicate).toBe(true);

		const rejected = await fetch(`${origin}/api/uploads`, {
			method: "POST",
			headers: {
				"content-type": "application/pdf",
				"x-file-name": encodeURIComponent("not-a-pdf.pdf"),
				origin,
				cookie: cookie ?? "",
			},
			body: "hello",
		});
		expect(rejected.status).toBe(415);

		const basesResponse = await fetch(`${origin}/api/knowledge-bases`, {
			headers: { cookie: cookie ?? "" },
		});
		const bases = (await basesResponse.json()) as {
			bases: Array<{ id: string; isDefault: boolean }>;
		};
		const defaultId = bases.bases.find((entry) => entry.isDefault)?.id;
		expect(defaultId).toBeTruthy();
		const removed = await post("/api/library/remove", { paperKey: created.paperKey });
		expect(removed.status).toBe(200);
		const defaultDetail = await fetch(
			`${origin}/api/knowledge-bases/${defaultId}`,
			{ headers: { cookie: cookie ?? "" } },
		);
		const detail = (await defaultDetail.json()) as { papers: unknown[] };
		expect(detail.papers).toEqual([]);
	});

	it("executes a plan, streams progress and serves the file with Range", async () => {
		await authenticate();
		const search = (await (await post("/api/search", { query: "rag" })).json()) as SearchResponse;
		const candidateId = search.papers[0].candidates[0].candidateId;

		const plan = (await (
			await post("/api/plans", {
				searchId: search.searchId,
				candidateIds: [candidateId],
				subdir: "rag",
			})
		).json()) as PlanResponse;
		expect(plan.items[0].action).toBe("download");

		const execute = await post(`/api/plans/${plan.planId}/execute`, {});
		expect(execute.status).toBe(202);
		const { executionId } = (await execute.json()) as ExecuteResponse;

		const second = await post(`/api/plans/${plan.planId}/execute`, {});
		expect(((await second.json()) as ExecuteResponse).executionId).toBe(executionId);

		const sse = await fetch(`${origin}/api/executions/${executionId}/events`, {
			headers: { cookie: cookie ?? "" },
		});
		expect(sse.status).toBe(200);
		const text = await sse.text();
		expect(text).toContain("event: item_done");
		expect(text).toContain("event: summary");

		const events: DownloadEvent[] = text
			.split("\n")
			.filter((line) => line.startsWith("data: "))
			.map((line) => JSON.parse(line.slice(6)) as DownloadEvent);
		const done = events.find(
			(event): event is Extract<DownloadEvent, { type: "item_done" }> =>
				event.type === "item_done",
		);
		expect(done?.result.status).toBe("downloaded");
		const fileId = (done?.result as { fileId?: string } | undefined)?.fileId;
		expect(fileId).toBeTruthy();

		const file = await fetch(`${origin}/api/files/${fileId}`, {
			headers: { cookie: cookie ?? "" },
		});
		expect(file.status).toBe(200);
		expect(file.headers.get("content-type")).toBe("application/pdf");
		expect(Buffer.from(await file.arrayBuffer())).toEqual(PDF);

		const range = await fetch(`${origin}/api/files/${fileId}`, {
			headers: { cookie: cookie ?? "", range: "bytes=0-4" },
		});
		expect(range.status).toBe(206);
		expect(await range.text()).toBe("%PDF-");

		const unauthenticated = await fetch(`${origin}/api/files/${fileId}`);
		expect(unauthenticated.status).toBe(401);
	});

	it("manages a knowledge base and retrieves citation-ready passages", async () => {
		await authenticate();
		const stored = store.papers.upsert(
			makePaper({
				key: "doi:10.1/kb",
				title: "Knowledge Base Paper",
				identifiers: { doi: "10.1/kb" },
			}),
		);
		const file = store.files.record({
			paperId: stored.id,
			relativePath: "kb/paper.pdf",
			sha256: "kb-sha",
			bytes: 42,
			sourceUrl: "https://example.org/kb.pdf",
			finalUrl: "https://example.org/kb.pdf",
			downloadedAt: "2026-01-01T00:00:00.000Z",
		});
		store.library.add(stored.id);
		store.documents.replaceParsed({
			paperId: stored.id,
			fileId: file.id,
			sha256: "kb-sha",
			parser: "fake",
			parserVersion: "1",
			chunkerVersion: "1",
			pageCount: 3,
			pages: [{ pageNumber: 3, text: "dense retrieval for citations" }],
			sections: [],
			chunks: [
				{
					ordinal: 0,
					text: "dense retrieval for citations",
					tokenCount: 4,
					pageStart: 3,
					pageEnd: 3,
					sectionPath: "2 Method",
					charStart: 0,
					charEnd: 30,
					contentHash: "kb",
				},
			],
			warnings: [],
		});

		const created = await post("/api/knowledge-bases/create", { name: "API KB" });
		expect(created.status).toBe(201);
		const base = (await created.json()) as { id: string; name: string };
		expect(base.name).toBe("API KB");

		const duplicate = await post("/api/knowledge-bases/create", { name: "api kb" });
		expect(duplicate.status).toBe(409);

		const basesResponse = await fetch(`${origin}/api/knowledge-bases`, {
			headers: { cookie: cookie ?? "" },
		});
		const bases = (await basesResponse.json()) as {
			bases: Array<{ id: string; name: string; isDefault: boolean }>;
		};
		const defaultBase = bases.bases.find((entry) => entry.isDefault);
		expect(defaultBase?.name).toBe("My Library");
		if (defaultBase === undefined) throw new Error("default knowledge base missing");
		const removeDefault = await post("/api/knowledge-bases/remove", {
			knowledgeBaseId: defaultBase.id,
		});
		expect(removeDefault.status).toBe(409);

		const add = await post("/api/knowledge-bases/papers/add", {
			knowledgeBaseId: base.id,
			paperKeys: ["doi:10.1/kb"],
		});
		expect(add.status).toBe(200);
		expect(((await add.json()) as { added: number }).added).toBe(1);

		const detailResponse = await fetch(`${origin}/api/knowledge-bases/${base.id}`, {
			headers: { cookie: cookie ?? "" },
		});
		expect(detailResponse.status).toBe(200);
		const detail = (await detailResponse.json()) as {
			embeddingEnabled: boolean;
			papers: Array<{ paperKey: string; state: string }>;
		};
		expect(detail.embeddingEnabled).toBe(false);
		expect(detail.papers[0]?.paperKey).toBe("doi:10.1/kb");
		expect(detail.papers[0]?.state).toBe("text_only");

		const retrieved = await post("/api/knowledge-bases/retrieve", {
			knowledgeBaseId: base.id,
			query: "retrieval",
		});
		expect(retrieved.status).toBe(200);
		const result = (await retrieved.json()) as {
			mode: string;
			hits: Array<{
				pageStart: number;
				sectionPath?: string;
				fileId?: string;
				text: string;
			}>;
		};
		expect(result.mode).toBe("fts");
		expect(result.hits).toHaveLength(1);
		expect(result.hits[0]?.pageStart).toBe(3);
		expect(result.hits[0]?.sectionPath).toBe("2 Method");
		expect(result.hits[0]?.fileId).toBeTruthy();

		const tasksResponse = await fetch(`${origin}/api/tasks?kind=index&limit=5`, {
			headers: { cookie: cookie ?? "" },
		});
		expect(tasksResponse.status).toBe(200);
		expect(((await tasksResponse.json()) as { tasks: unknown[] }).tasks).toEqual([]);

		const removed = await post("/api/knowledge-bases/papers/remove", {
			knowledgeBaseId: base.id,
			paperKey: "doi:10.1/kb",
		});
		expect(((await removed.json()) as { removed: boolean }).removed).toBe(true);
	});

	it("registers downloaded papers in the library and removes them", async () => {
		await authenticate();
		const search = (await (await post("/api/search", { query: "rag" })).json()) as SearchResponse;
		const candidateId = search.papers[0].candidates[0].candidateId;
		const plan = (await (
			await post("/api/plans", {
				searchId: search.searchId,
				candidateIds: [candidateId],
				subdir: "rag",
			})
		).json()) as PlanResponse;
		const execute = await post(`/api/plans/${plan.planId}/execute`, {});
		const { executionId } = (await execute.json()) as ExecuteResponse;
		const sse = await fetch(`${origin}/api/executions/${executionId}/events`, {
			headers: { cookie: cookie ?? "" },
		});
		await sse.text();

		const response = await fetch(`${origin}/api/library`, {
			headers: { cookie: cookie ?? "" },
		});
		expect(response.status).toBe(200);
		const library = (await response.json()) as LibraryResponse;
		expect(library.items).toHaveLength(1);
		const item = library.items[0];
		expect(item?.title).toBe("A Paper With A PDF");
		expect(item?.file?.relativePath).toContain("a-paper-with-a-pdf");
		expect(parsedFileIds).toHaveLength(1);

		const remove = await post("/api/library/remove", { paperKey: item?.paperKey });
		expect(remove.status).toBe(200);
		expect(((await remove.json()) as { removed: boolean }).removed).toBe(true);

		const after = (await (
			await fetch(`${origin}/api/library`, { headers: { cookie: cookie ?? "" } })
		).json()) as LibraryResponse;
		expect(after.items).toHaveLength(0);
	});
});
