import { describe, expect, it } from "vitest";
import { makePaper } from "./fake-provider.ts";
import { IndexService } from "../src/rag/index-service.ts";
import {
	addBase,
	addPaper,
	FakeEmbeddingProvider,
	replaceDocument,
	setupStore,
} from "./rag-fixtures.ts";

function serviceFor(
	store: ReturnType<typeof setupStore>,
	provider: FakeEmbeddingProvider,
	batchSize = 16,
): IndexService {
	return new IndexService({
		documents: store.documents,
		embeddings: store.embeddings,
		knowledgeBases: store.knowledgeBases,
		provider,
		batchSize,
	});
}

describe("IndexService", () => {
	it("embeds every chunk, reports progress and stores normalized vectors", async () => {
		const store = setupStore();
		const paper = addPaper(store, "doi:10.1/index", [
			{ text: "alpha retrieval" },
			{ text: "beta retrieval" },
		]);
		const base = addBase(store, "Index", [paper]);
		const provider = new FakeEmbeddingProvider();
		const progress: number[] = [];

		const result = await serviceFor(store, provider, 1).indexPaper({
			paperId: paper.paperId,
			onProgress: (value) => progress.push(value.embedded),
		});

		expect(result.embedded).toBe(2);
		expect(result.chunks).toBe(2);
		expect(result.superseded).toBe(false);
		expect(progress).toEqual([1, 2]);
		const stored = [...store.embeddings.iterateForKnowledgeBase(provider.modelKey, base)];
		expect(stored).toHaveLength(2);
		for (const row of stored) {
			const norm = Math.hypot(...row.vector);
			expect(norm).toBeCloseTo(1, 5);
		}
		store.database.close();
	});

	it("skips existing vectors and re-embeds only on force", async () => {
		const store = setupStore();
		const paper = addPaper(store, "doi:10.1/incremental", [
			{ text: "alpha" },
			{ text: "beta" },
		]);
		addBase(store, "Incremental", [paper]);
		const provider = new FakeEmbeddingProvider();
		const service = serviceFor(store, provider);

		const first = await service.indexPaper({ paperId: paper.paperId });
		expect(first.embedded).toBe(2);
		const second = await service.indexPaper({ paperId: paper.paperId });
		expect(second.embedded).toBe(0);
		expect(second.skipped).toBe(2);
		const forced = await service.indexPaper({ paperId: paper.paperId, force: true });
		expect(forced.embedded).toBe(2);
		expect(provider.calls).toHaveLength(2);
		store.database.close();
	});

	it("does nothing when the paper is not in any knowledge base", async () => {
		const store = setupStore();
		const paper = addPaper(store, "doi:10.1/unused", [{ text: "unused" }]);
		const provider = new FakeEmbeddingProvider();
		const result = await serviceFor(store, provider).indexPaper({
			paperId: paper.paperId,
		});
		expect(result.reason).toBe("not_in_knowledge_base");
		expect(provider.calls).toHaveLength(0);
		store.database.close();
	});

	it("fails with a typed error when a ready document is missing", async () => {
		const store = setupStore();
		const stored = store.papers.upsert(makePaper({ key: "doi:10.1/no-pdf" }));
		const base = store.knowledgeBases.create({ name: "No PDF" });
		store.knowledgeBases.addPaper(base.id, stored.id);
		const provider = new FakeEmbeddingProvider();

		await expect(
			serviceFor(store, provider).indexPaper({ paperId: stored.id }),
		).rejects.toMatchObject({ code: "no_parsed_document", retryable: false });
		store.database.close();
	});

	it("keeps completed batches when canceled between batches", async () => {
		const store = setupStore();
		const paper = addPaper(store, "doi:10.1/cancel", [
			{ text: "first" },
			{ text: "second" },
		]);
		addBase(store, "Cancel", [paper]);
		const controller = new AbortController();
		const provider = new FakeEmbeddingProvider({
			onCall: (_texts, index) => {
				if (index === 0) controller.abort();
			},
		});

		await expect(
			serviceFor(store, provider, 1).indexPaper({
				paperId: paper.paperId,
				signal: controller.signal,
			}),
		).rejects.toMatchObject({ code: "canceled" });
		expect(store.embeddings.countForDocument(provider.modelKey, paper.document.id)).toBe(1);
		store.database.close();
	});

	it("never writes vectors after the document was reparsed mid-run", async () => {
		const store = setupStore();
		const paper = addPaper(store, "doi:10.1/superseded", [
			{ text: "old one" },
			{ text: "old two" },
		]);
		addBase(store, "Superseded", [paper]);
		const provider = new FakeEmbeddingProvider({
			onCall: () => {
				replaceDocument(
					store,
					paper.paperId,
					paper.fileId,
					paper.paperKey,
					[{ text: "brand new content" }],
					{ parserVersion: "1" },
				);
			},
		});

		const result = await serviceFor(store, provider, 1).indexPaper({
			paperId: paper.paperId,
		});

		expect(result.superseded).toBe(true);
		expect(result.embedded).toBe(0);
		expect(store.embeddings.countForDocument(provider.modelKey, paper.document.id)).toBe(0);
		store.database.close();
	});

	it("continues an in-flight task when the paper leaves only one base", async () => {
		const store = setupStore();
		const paper = addPaper(store, "doi:10.1/in-flight", [
			{ text: "first shared chunk" },
			{ text: "second shared chunk" },
		]);
		const left = addBase(store, "In-flight Left", [paper]);
		const right = addBase(store, "In-flight Right", [paper]);
		const provider = new FakeEmbeddingProvider({
			onCall: () => {
				store.knowledgeBases.removePaper(left, paper.paperId);
			},
		});

		const result = await serviceFor(store, provider, 1).indexPaper({
			paperId: paper.paperId,
		});

		expect(result.embedded).toBe(2);
		expect([...store.embeddings.iterateForKnowledgeBase(provider.modelKey, right)]).toHaveLength(2);
		expect([...store.embeddings.iterateForKnowledgeBase(provider.modelKey, left)]).toHaveLength(0);
		store.database.close();
	});

	it("keeps indexing when the paper is removed from only one of two bases", async () => {
		const store = setupStore();
		const paper = addPaper(store, "doi:10.1/two-bases", [
			{ text: "shared one" },
			{ text: "shared two" },
		]);
		const left = addBase(store, "Left", [paper]);
		const right = addBase(store, "Right", [paper]);
		store.knowledgeBases.removePaper(left, paper.paperId);
		const provider = new FakeEmbeddingProvider();

		const result = await serviceFor(store, provider).indexPaper({
			paperId: paper.paperId,
		});

		expect(result.embedded).toBe(2);
		expect([...store.embeddings.iterateForKnowledgeBase(provider.modelKey, right)].length).toBe(2);
		expect([...store.embeddings.iterateForKnowledgeBase(provider.modelKey, left)]).toHaveLength(0);
		store.database.close();
	});
});
