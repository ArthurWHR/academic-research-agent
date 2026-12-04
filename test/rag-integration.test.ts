import { createHash } from "node:crypto";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { OpenAICompatibleEmbeddingProvider } from "../src/embedding/openai-compatible.ts";
import { KnowledgeBaseService } from "../src/knowledge/knowledge-base-service.ts";
import { LibraryService } from "../src/library/library-service.ts";
import { UnpdfParser } from "../src/parse/unpdf-parser.ts";
import { ParseService } from "../src/parse/parse-service.ts";
import { HybridRetriever } from "../src/rag/hybrid-retriever.ts";
import { IndexService } from "../src/rag/index-service.ts";
import { openStore, type ResearchStore } from "../src/store/store.ts";
import { makeSamplePdf } from "./make-pdf.ts";

interface FakeEmbeddingServer {
	readonly baseUrl: string;
	readonly requests: number;
	close(): Promise<void>;
}

const cleanup: Array<() => Promise<void>> = [];

afterEach(async () => {
	for (const run of cleanup.splice(0).reverse()) await run();
});

async function startEmbeddingServer(): Promise<FakeEmbeddingServer> {
	let requests = 0;
	const server = createServer((request, response) => {
		if (request.method !== "POST" || request.url !== "/v1/embeddings") {
			response.writeHead(404);
			response.end();
			return;
		}
		const chunks: Buffer[] = [];
		request.on("data", (chunk: Buffer) => chunks.push(chunk));
		request.on("end", () => {
			requests += 1;
			const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
				input: string[];
			};
			const data = body.input.map((text, index) => {
				const lower = text.toLowerCase();
				const dense = lower.includes("dense") || lower.includes("retrieval") ? 1 : 0.1;
				const sparse = lower.includes("sparse") ? 1 : 0.1;
				return { index, embedding: [dense, sparse] };
			});
			response.writeHead(200, { "content-type": "application/json" });
			response.end(JSON.stringify({ data }));
		});
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const port = (server.address() as AddressInfo).port;
	cleanup.push(
		() =>
			new Promise<void>((resolve) => {
				server.closeAllConnections();
				server.close(() => resolve());
			}),
	);
	return {
		baseUrl: `http://127.0.0.1:${port}/v1`,
		get requests() {
			return requests;
		},
		close: async () => {},
	};
}

describe("RAG integration", () => {
	it("ingests a PDF, indexes it and returns citation-ready hits", async () => {
		const root = await mkdtemp(path.join(os.tmpdir(), "ara-rag-"));
		cleanup.push(async () => rm(root, { recursive: true, force: true }));
		await mkdir(path.join(root, "papers"), { recursive: true });
		const pdf = await makeSamplePdf();
		await writeFile(path.join(root, "papers", "sample.pdf"), pdf);
		const sha256 = createHash("sha256").update(pdf).digest("hex");

		const store: ResearchStore = openStore({ path: ":memory:" });
		cleanup.push(async () => store.database.close());

		const library = new LibraryService({
			papers: store.papers,
			files: store.files,
			library: store.library,
		});
		const item = library.registerDownloaded({
			paperKey: "doi:10.1/sample",
			title: "A Sample Paper About Retrieval",
			authors: [{ name: "Ada Lovelace" }],
			year: 2026,
			relativePath: "papers/sample.pdf",
			sha256,
			bytes: pdf.length,
			sourceUrl: "https://example.org/sample.pdf",
			finalUrl: "https://example.org/sample.pdf",
		});
		if (item.file === undefined) throw new Error("missing file");

		const parseService = new ParseService({
			documents: store.documents,
			files: store.files,
			parser: new UnpdfParser(),
			root,
		});
		const parsed = await parseService.parseFile(item.file.id);
		expect(parsed.status).toBe("ready");
		expect(parsed.chunkCount).toBeGreaterThan(0);

		const embeddingServer = await startEmbeddingServer();
		const provider = new OpenAICompatibleEmbeddingProvider({
			baseUrl: embeddingServer.baseUrl,
			model: "integration-embed",
			dimensions: 2,
			maxAttempts: 2,
		});
		const knowledgeBase = new KnowledgeBaseService({
			knowledgeBases: store.knowledgeBases,
			papers: store.papers,
			documents: store.documents,
			provider,
		});
		const base = knowledgeBase.create({ name: "Integration" });
		knowledgeBase.addPapers(base.id, ["doi:10.1/sample"]);

		const indexService = new IndexService({
			documents: store.documents,
			embeddings: store.embeddings,
			knowledgeBases: store.knowledgeBases,
			provider,
			batchSize: 4,
		});
		const indexed = await indexService.indexPaper({ paperId: item.paperId });
		expect(indexed.embedded).toBe(parsed.chunkCount);
		expect(embeddingServer.requests).toBeGreaterThan(0);

		const retriever = new HybridRetriever({
			retrieval: store.retrieval,
			embeddings: store.embeddings,
			documents: store.documents,
			papers: store.papers,
			provider,
		});
		const result = await retriever.search({
			knowledgeBaseId: base.id,
			text: "dense retrieval",
		});

		expect(result.mode).toBe("hybrid");
		expect(result.hits.length).toBeGreaterThan(0);
		const hit = result.hits[0];
		expect(hit?.paperKey).toBe("doi:10.1/sample");
		expect(hit?.fileId).toBeTruthy();
		expect(hit?.text.length).toBeGreaterThan(0);
		expect(hit?.pageStart).toBeGreaterThanOrEqual(1);
		expect(hit?.sectionPath).toBeTruthy();
		expect(result.metrics.vector?.scanned).toBeGreaterThan(0);
	});
});
