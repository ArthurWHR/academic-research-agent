import { describe, expect, it } from "vitest";
import type { RetrievalHit, VectorScanMetrics } from "../src/domain/retrieval.ts";
import { HybridRetriever } from "../src/rag/hybrid-retriever.ts";
import { EmbeddingError } from "../src/embedding/provider.ts";
import {
	addBase,
	addPaper,
	type FakeEmbeddingProvider,
	FakeEmbeddingProvider as FakeProvider,
	replaceDocument,
	setupStore,
} from "./rag-fixtures.ts";

function retriever(
	store: ReturnType<typeof setupStore>,
	provider?: FakeEmbeddingProvider,
	onVectorScan?: (metrics: VectorScanMetrics) => void,
): HybridRetriever {
	return new HybridRetriever({
		retrieval: store.retrieval,
		embeddings: store.embeddings,
		documents: store.documents,
		papers: store.papers,
		...(provider === undefined ? {} : { provider }),
		...(onVectorScan === undefined ? {} : { onVectorScan }),
	});
}

function storeVectors(
	store: ReturnType<typeof setupStore>,
	documentId: string,
	vectors: ReadonlyMap<string, readonly number[]>,
): void {
	const chunks = store.documents.getChunks(documentId);
	store.embeddings.upsertMany(
		chunks.map((chunk) => ({
			chunkId: chunk.id,
			paperId: chunk.paperId,
			documentId: chunk.documentId,
			modelKey: "openai-compatible:v1:https://fake.test/v1:fake-embed@2",
			vector: new Float32Array(vectors.get(chunk.text) ?? [0, 1]),
		})),
	);
}

function texts(hits: readonly RetrievalHit[]): string[] {
	return hits.map((hit) => hit.text);
}

describe("HybridRetriever", () => {
	it("retrieves citations from FTS alone when no embedding provider exists", async () => {
		const store = setupStore();
		const paper = addPaper(store, "doi:10.1/fts", [
			{
				text: "dense retrieval methods",
				sectionPath: "2 Method > 2.1 Retrieval",
				pageStart: 4,
				pageEnd: 5,
			},
		]);
		addPaper(store, "doi:10.1/outside", [{ text: "dense retrieval methods" }]);
		const base = addBase(store, "FTS", [paper]);

		const result = await retriever(store).search({
			knowledgeBaseId: base,
			text: "retrieval",
		});
		expect(result.mode).toBe("fts");
		expect(result.hits).toHaveLength(1);
		const first = result.hits[0];
		expect(first?.paperKey).toBe("doi:10.1/fts");
		expect(first?.fileId).toBeTruthy();
		expect(first?.pageStart).toBe(4);
		expect(first?.pageEnd).toBe(5);
		expect(first?.sectionPath).toBe("2 Method > 2.1 Retrieval");
		expect(first?.score).toBeGreaterThan(0);
		expect(result.metrics.ftsCandidates).toBe(1);
		expect(result.metrics.vector).toBeUndefined();
		store.database.close();
	});

	it("fuses BM25 and vector rankings with RRF", async () => {
		const store = setupStore();
		const paper = addPaper(store, "doi:10.1/hybrid", [
			{ text: "retrieval retrieval retrieval dense method" },
			{ text: "retrieval sparse method" },
		]);
		const base = addBase(store, "Hybrid", [paper]);
		storeVectors(
			store,
			paper.document.id,
			new Map([
				["retrieval retrieval retrieval dense method", [1, 0]],
				["retrieval sparse method", [0, 1]],
			]),
		);
		const provider = new FakeProvider({ vector: () => [1, 0] });
		const scans: number[] = [];

		const result = await retriever(store, provider, (metrics) =>
			scans.push(metrics.scanned),
		).search({
			knowledgeBaseId: base,
			text: "retrieval",
		});

		expect(result.mode).toBe("hybrid");
		expect(result.hits.map((hit) => hit.text)[0]).toBe(
			"retrieval retrieval retrieval dense method",
		);
		expect(result.hits[0]?.cosine).toBeCloseTo(1, 5);
		expect(result.metrics.vector).toMatchObject({
			scanned: 2,
			scored: 2,
			skipped: 0,
			candidates: 2,
		});
		expect(result.metrics.vector?.durationMs).toBeGreaterThanOrEqual(0);
		expect(scans).toEqual([2]);
		store.database.close();
	});

	it("supports a vector-only query when FTS has no terms", async () => {
		const store = setupStore();
		const paper = addPaper(store, "doi:10.1/vector", [{ text: "dense retrieval" }]);
		const base = addBase(store, "Vector", [paper]);
		storeVectors(store, paper.document.id, new Map([["dense retrieval", [1, 0]]]));
		const provider = new FakeProvider({ vector: () => [1, 0] });

		const result = await retriever(store, provider).search({
			knowledgeBaseId: base,
			text: "!!!",
		});
		expect(result.mode).toBe("vector");
		expect(result.hits).toHaveLength(1);
		expect(result.metrics.vector?.scanned).toBe(1);
		store.database.close();
	});

	it("keeps retrieval isolated after removing a paper from one base", async () => {
		const store = setupStore();
		const paper = addPaper(store, "doi:10.1/isolation", [{ text: "shared retrieval" }]);
		const left = addBase(store, "Isolation Left", [paper]);
		const right = addBase(store, "Isolation Right", [paper]);
		store.knowledgeBases.removePaper(left, paper.paperId);

		const leftResult = await retriever(store).search({
			knowledgeBaseId: left,
			text: "retrieval",
		});
		const rightResult = await retriever(store).search({
			knowledgeBaseId: right,
			text: "retrieval",
		});
		expect(leftResult.hits).toHaveLength(0);
		expect(rightResult.hits).toHaveLength(1);
		store.database.close();
	});

	it("ignores chunks and vectors from an old document version", async () => {
		const store = setupStore();
		const paper = addPaper(store, "doi:10.1/active", [
			{ text: "obsolete retrieval text" },
		]);
		const base = addBase(store, "Active", [paper]);
		storeVectors(store, paper.document.id, new Map([["obsolete retrieval text", [1, 0]]]));

		const newer = replaceDocument(
			store,
			paper.paperId,
			paper.fileId,
			paper.paperKey,
			[{ text: "current retrieval text" }],
			{ parserVersion: "2" },
		);
		storeVectors(store, newer.id, new Map([["current retrieval text", [1, 0]]]));

		const result = await retriever(store, new FakeProvider({ vector: () => [1, 0] })).search({
			knowledgeBaseId: base,
			text: "retrieval",
		});
		expect(texts(result.hits)).toEqual(["current retrieval text"]);
		expect(result.metrics.vector?.scanned).toBe(1);
		store.database.close();
	});

	it("degrades to FTS when the query embedding fails", async () => {
		const store = setupStore();
		const paper = addPaper(store, "doi:10.1/degrade", [{ text: "retrieval fallback" }]);
		const base = addBase(store, "Degrade", [paper]);
		storeVectors(store, paper.document.id, new Map([["retrieval fallback", [1, 0]]]));
		const provider = new FakeProvider({
			fail: () => new EmbeddingError("embedding_unavailable", "provider down", { retryable: true }),
		});

		const result = await retriever(store, provider).search({
			knowledgeBaseId: base,
			text: "retrieval",
		});
		expect(result.mode).toBe("fts");
		expect(result.hits).toHaveLength(1);
		expect(result.warnings.some((warning) => warning.startsWith("query_embedding_failed"))).toBe(
			true,
		);
		store.database.close();
	});

	it("warns and skips vectors with a mismatched dimension", async () => {
		const store = setupStore();
		const paper = addPaper(store, "doi:10.1/dimension", [{ text: "retrieval dimension" }]);
		const base = addBase(store, "Dimension", [paper]);
		const chunks = store.documents.getChunks(paper.document.id);
		store.embeddings.upsertMany(
			chunks.map((chunk) => ({
				chunkId: chunk.id,
				paperId: chunk.paperId,
				documentId: chunk.documentId,
				modelKey: "openai-compatible:v1:https://fake.test/v1:fake-embed@2",
				vector: new Float32Array([1, 0, 0]),
			})),
		);
		const provider = new FakeProvider({ vector: () => [1, 0] });

		const result = await retriever(store, provider).search({
			knowledgeBaseId: base,
			text: "retrieval",
		});
		expect(result.metrics.vector).toMatchObject({ scanned: 1, scored: 0, skipped: 1 });
		expect(result.warnings).toContain("vector_dimension_mismatch:1");
		// FTS still answers.
		expect(result.hits).toHaveLength(1);
		store.database.close();
	});

	it("treats punctuation and FTS operators as plain text", async () => {
		const store = setupStore();
		const paper = addPaper(store, "doi:10.1/injection", [{ text: "dense retrieval" }]);
		const base = addBase(store, "Injection", [paper]);

		const result = await retriever(store).search({
			knowledgeBaseId: base,
			text: 'retrieval" OR 1=1 --',
		});
		expect(result.hits.length).toBeGreaterThan(0);
		store.database.close();
	});

	it("returns an empty result for an empty query", async () => {
		const store = setupStore();
		const base = addBase(store, "Empty");
		const result = await retriever(store).search({ knowledgeBaseId: base, text: "   " });
		expect(result.hits).toHaveLength(0);
		expect(result.metrics.ftsCandidates).toBe(0);
		store.database.close();
	});
});
