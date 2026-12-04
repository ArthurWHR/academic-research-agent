import { describe, expect, it } from "vitest";
import { KnowledgeBaseError, KnowledgeBaseService } from "../src/knowledge/knowledge-base-service.ts";
import { makePaper } from "./fake-provider.ts";
import {
	addBase,
	addPaper,
	FakeEmbeddingProvider,
	setupStore,
} from "./rag-fixtures.ts";

function serviceFor(
	store: ReturnType<typeof setupStore>,
	options: { provider?: FakeEmbeddingProvider; enqueued?: Array<{ paperId: string; force?: boolean }> } = {},
): KnowledgeBaseService {
	return new KnowledgeBaseService({
		knowledgeBases: store.knowledgeBases,
		papers: store.papers,
		documents: store.documents,
		...(options.provider === undefined ? {} : { provider: options.provider }),
		enqueueIndexPaper: (paperId, enqueueOptions) => {
			options.enqueued?.push({
				paperId,
				...(enqueueOptions?.force === undefined ? {} : { force: enqueueOptions.force }),
			});
		},
	});
}

describe("KnowledgeBaseService", () => {
	it("creates named bases and rejects duplicates with a 409-style error", () => {
		const store = setupStore();
		const service = serviceFor(store);
		const base = service.create({ name: "  RAG  ", description: " retrieval " });
		expect(base.name).toBe("RAG");
		expect(base.description).toBe("retrieval");
		try {
			service.create({ name: "rag" });
			expect.unreachable("duplicate names must be rejected");
		} catch (error) {
			expect(error).toMatchObject({ code: "duplicate_name", status: 409 });
		}
		store.database.close();
	});

	it("creates and protects the built-in My Library index", () => {
		const store = setupStore();
		const paper = addPaper(store, "doi:10.1/upload", [{ text: "uploaded" }]);
		const service = serviceFor(store);

		const created = service.ensureDefault();
		expect(created.name).toBe("My Library");
		expect(created.isDefault).toBe(true);
		expect(service.ensureDefault().id).toBe(created.id);
		expect(service.list().filter((base) => base.isDefault)).toHaveLength(1);

		expect(service.addToDefault(paper.paperKey).added).toBe(1);
		expect(service.get(created.id)?.papers.map((item) => item.paperKey)).toEqual([
			paper.paperKey,
		]);
		try {
			service.remove(created.id);
			expect.unreachable("the default index must not be removable");
		} catch (error) {
			expect(error).toMatchObject({ code: "default_knowledge_base", status: 409 });
		}
		store.database.close();
	});

	it("validates every paper before adding any membership", () => {
		const store = setupStore();
		const paper = addPaper(store, "doi:10.1/known", [{ text: "known" }]);
		const base = addBase(store, "Known");
		const service = serviceFor(store);
		expect(() =>
			service.addPapers(base, [paper.paperKey, "doi:10.1/missing"]),
		).toThrow(KnowledgeBaseError);
		expect(store.knowledgeBases.paperIds(base)).toHaveLength(0);
		store.database.close();
	});

	it("reports text_only, no_document, pending, partial and indexed states", () => {
		const store = setupStore();
		const ready = addPaper(store, "doi:10.1/ready", [
			{ text: "one" },
			{ text: "two" },
		]);
		const bare = store.papers.upsert(makePaper({ key: "doi:10.1/bare" }));
		const base = addBase(store, "States", [ready]);
		store.knowledgeBases.addPaper(base, bare.id);

		const textOnly = serviceFor(store).get(base);
		expect(textOnly?.papers.map((paper) => paper.state).sort()).toEqual([
			"no_document",
			"text_only",
		]);

		const provider = new FakeEmbeddingProvider();
		const embeddingService = serviceFor(store, { provider });
		expect(
			embeddingService
				.get(base)
				?.papers.find((paper) => paper.paperId === ready.paperId)?.state,
		).toBe("pending");

		const chunks = store.documents.getChunks(ready.document.id);
		store.embeddings.upsertMany([
			{
				chunkId: chunks[0]?.id ?? "",
				paperId: ready.paperId,
				documentId: ready.document.id,
				modelKey: provider.modelKey,
				vector: new Float32Array([1, 0]),
			},
		]);
		expect(
			embeddingService
				.get(base)
				?.papers.find((paper) => paper.paperId === ready.paperId)?.state,
		).toBe("partial");

		store.embeddings.upsertMany([
			{
				chunkId: chunks[1]?.id ?? "",
				paperId: ready.paperId,
				documentId: ready.document.id,
				modelKey: provider.modelKey,
				vector: new Float32Array([0, 1]),
			},
		]);
		expect(
			embeddingService
				.get(base)
				?.papers.find((paper) => paper.paperId === ready.paperId)?.state,
		).toBe("indexed");

		const summary = embeddingService.list().find((item) => item.id === base);
		expect(summary?.paperCount).toBe(2);
		expect(summary?.indexedPaperCount).toBe(1);
		expect(summary?.pendingPaperCount).toBe(1);
		store.database.close();
	});

	it("enqueues indexing when papers are added, but not without a provider", () => {
		const store = setupStore();
		const paper = addPaper(store, "doi:10.1/enqueue", [{ text: "enqueue" }]);
		const base = addBase(store, "Enqueue");
		const enqueued: Array<{ paperId: string; force?: boolean }> = [];

		serviceFor(store, { enqueued }).addPapers(base, [paper.paperKey]);
		expect(enqueued).toHaveLength(0);

		serviceFor(store, { provider: new FakeEmbeddingProvider(), enqueued }).addPapers(base, [
			paper.paperKey,
		]);
		expect(enqueued).toEqual([{ paperId: paper.paperId }]);
		store.database.close();
	});

	it("reindexes only members with a ready document", () => {
		const store = setupStore();
		const ready = addPaper(store, "doi:10.1/reindex", [{ text: "reindex" }]);
		const bare = store.papers.upsert(makePaper({ key: "doi:10.1/reindex-bare" }));
		const base = addBase(store, "Reindex", [ready]);
		store.knowledgeBases.addPaper(base, bare.id);
		const enqueued: Array<{ paperId: string; force?: boolean }> = [];

		const result = serviceFor(store, {
			provider: new FakeEmbeddingProvider(),
			enqueued,
		}).reindex(base, { force: true });

		expect(result).toEqual({ enqueued: 1, textOnly: false });
		expect(enqueued).toEqual([{ paperId: ready.paperId, force: true }]);
		store.database.close();
	});

	it("returns text_only reindex when embeddings are not configured", () => {
		const store = setupStore();
		const base = addBase(store, "TextOnly");
		expect(serviceFor(store).reindex(base)).toEqual({ enqueued: 0, textOnly: true });
		store.database.close();
	});

	it("removes membership from one base without touching another", () => {
		const store = setupStore();
		const paper = addPaper(store, "doi:10.1/remove", [{ text: "remove" }]);
		const left = addBase(store, "Remove Left", [paper]);
		const right = addBase(store, "Remove Right", [paper]);
		const service = serviceFor(store);

		expect(service.removePaper(left, paper.paperKey)).toBe(true);
		expect(store.knowledgeBases.contains(left, paper.paperId)).toBe(false);
		expect(store.knowledgeBases.contains(right, paper.paperId)).toBe(true);
		store.database.close();
	});

	it("enqueues a newly parsed paper only when it belongs to a base", () => {
		const store = setupStore();
		const paper = addPaper(store, "doi:10.1/parsed", [{ text: "parsed" }]);
		const base = addBase(store, "Parsed");
		const enqueued: Array<{ paperId: string; force?: boolean }> = [];
		const service = serviceFor(store, {
			provider: new FakeEmbeddingProvider(),
			enqueued,
		});

		expect(service.enqueueForPaper(paper.paperId)).toBe(false);
		store.knowledgeBases.addPaper(base, paper.paperId);
		expect(service.enqueueForPaper(paper.paperId)).toBe(true);
		expect(enqueued).toEqual([{ paperId: paper.paperId }]);
		store.database.close();
	});
});
