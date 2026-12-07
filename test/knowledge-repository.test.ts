import { describe, expect, it } from "vitest";
import type { Document } from "../src/domain/document.ts";
import { openStore, type ResearchStore } from "../src/store/store.ts";
import { makePaper } from "./fake-provider.ts";

function setup(): ResearchStore {
	return openStore({ path: ":memory:" });
}

interface PaperFixture {
	readonly paperId: string;
	readonly fileId: string;
	readonly document: Document;
}

function addPaper(
	store: ResearchStore,
	key: string,
	chunks: readonly string[],
	version = "1",
): PaperFixture {
	const stored = store.papers.upsert(
		makePaper({
			key,
			title: `Paper ${key}`,
			identifiers: { doi: key.replace(/^doi:/, "") },
		}),
	);
	const file = store.files.record({
		paperId: stored.id,
		relativePath: `papers/${key.replace(/[^a-z0-9]+/gi, "-")}.pdf`,
		sha256: `sha-${key}`,
		bytes: 42,
		sourceUrl: "https://example.org/paper.pdf",
		finalUrl: "https://example.org/paper.pdf",
		downloadedAt: "2026-01-01T00:00:00.000Z",
	});
	store.library.add(stored.id);
	const document = store.documents.replaceParsed({
		paperId: stored.id,
		fileId: file.id,
		sha256: `sha-${key}`,
		parser: "fake",
		parserVersion: version,
		chunkerVersion: "1",
		pageCount: chunks.length,
		pages: chunks.map((text, index) => ({ pageNumber: index + 1, text })),
		sections: [],
		chunks: chunks.map((text, index) => ({
			ordinal: index,
			text,
			tokenCount: text.split(/\s+/).length,
			pageStart: index + 1,
			pageEnd: index + 1,
			charStart: index * 100,
			charEnd: index * 100 + text.length,
			contentHash: `hash-${version}-${index}`,
		})),
		warnings: [],
	});
	return { paperId: stored.id, fileId: file.id, document };
}

function embedAll(
	store: ResearchStore,
	fixture: PaperFixture,
	modelKey: string,
	vectors: readonly Float32Array[],
): void {
	const chunks = store.documents.getChunks(fixture.document.id);
	store.embeddings.upsertMany(
		chunks.map((chunk, index) => ({
			chunkId: chunk.id,
			paperId: fixture.paperId,
			documentId: fixture.document.id,
			modelKey,
			vector: vectors[index] ?? new Float32Array([1, 0]),
		})),
	);
}

describe("knowledge base storage", () => {
	it("migrates to version 4 with knowledge-base and conversation tables", () => {
		const store = setup();
		const version = store.database.prepare("SELECT MAX(version) AS version FROM schema_migrations").get();
		expect(Number(version?.version)).toBe(4);
		const view = store.database
			.prepare("SELECT name FROM sqlite_master WHERE type = 'view' AND name = 'active_documents'")
			.get();
		expect(view?.name).toBe("active_documents");
		const conversations = store.database
			.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'conversations'")
			.get();
		expect(conversations?.name).toBe("conversations");
		store.database.close();
	});

	it("creates, lists and removes knowledge bases and rejects duplicate names", () => {
		const store = setup();
		const first = store.knowledgeBases.create({ name: "RAG", description: "retrieval" });
		expect(store.knowledgeBases.list().map((base) => base.id)).toEqual([first.id]);
		expect(store.knowledgeBases.get(first.id)?.name).toBe("RAG");
		expect(() => store.knowledgeBases.create({ name: "rag" })).toThrow(/UNIQUE/i);
		expect(store.knowledgeBases.remove(first.id)).toBe(true);
		expect(store.knowledgeBases.get(first.id)).toBeUndefined();
		store.database.close();
	});

	it("shares a paper between knowledge bases and removes membership independently", () => {
		const store = setup();
		const paper = addPaper(store, "doi:10.1/shared", ["shared retrieval content"]);
		const left = store.knowledgeBases.create({ name: "Left" });
		const right = store.knowledgeBases.create({ name: "Right" });

		expect(store.knowledgeBases.addPaper(left.id, paper.paperId)).toBe(true);
		expect(store.knowledgeBases.addPaper(left.id, paper.paperId)).toBe(false);
		store.knowledgeBases.addPaper(right.id, paper.paperId);
		expect(store.knowledgeBases.contains(left.id, paper.paperId)).toBe(true);
		expect(store.knowledgeBases.contains(right.id, paper.paperId)).toBe(true);

		expect(store.knowledgeBases.removePaper(left.id, paper.paperId)).toBe(true);
		expect(store.knowledgeBases.contains(left.id, paper.paperId)).toBe(false);
		expect(store.knowledgeBases.contains(right.id, paper.paperId)).toBe(true);
		expect(store.documents.getChunks(paper.document.id)).toHaveLength(1);

		store.knowledgeBases.addPaper(left.id, paper.paperId);
		embedAll(store, paper, "model-a", [new Float32Array([1, 0])]);
		store.knowledgeBases.removePaper(left.id, paper.paperId);
		expect(store.embeddings.countForDocument("model-a", paper.document.id)).toBe(1);

		store.database.close();
	});

	it("reports per-paper chunk and embedding coverage for one model", () => {
		const store = setup();
		const paper = addPaper(store, "doi:10.1/coverage", ["first chunk", "second chunk"]);
		const base = store.knowledgeBases.create({ name: "Coverage" });
		store.knowledgeBases.addPaper(base.id, paper.paperId);
		embedAll(store, paper, "model-a", [new Float32Array([1, 0]), new Float32Array([0, 1])]);

		const records = store.knowledgeBases.listPapers(base.id, "model-a");
		expect(records).toHaveLength(1);
		expect(records[0]?.chunkCount).toBe(2);
		expect(records[0]?.embeddedChunkCount).toBe(2);
		expect(records[0]?.documentId).toBe(paper.document.id);

		expect(store.knowledgeBases.listPapers(base.id, "model-b")[0]?.embeddedChunkCount).toBe(0);
		store.database.close();
	});
});

describe("embedding storage", () => {
	it("round-trips float32 vectors and isolates models", () => {
		const store = setup();
		const paper = addPaper(store, "doi:10.1/vectors", ["vector chunk"]);
		const [chunk] = store.documents.getChunks(paper.document.id);
		if (chunk === undefined) throw new Error("missing chunk");

		store.embeddings.upsertMany([
			{
				chunkId: chunk.id,
				paperId: paper.paperId,
				documentId: paper.document.id,
				modelKey: "model-a",
				vector: new Float32Array([0.6, 0.8]),
			},
		]);
		store.embeddings.upsertMany([
			{
				chunkId: chunk.id,
				paperId: paper.paperId,
				documentId: paper.document.id,
				modelKey: "model-b",
				vector: new Float32Array([1, 0, 0]),
			},
		]);

		expect(store.embeddings.countForDocument("model-a", paper.document.id)).toBe(1);
		expect(store.embeddings.countForDocument("model-b", paper.document.id)).toBe(1);
		store.database.close();
	});

	it("returns stored vectors for a knowledge base and drops them on reparse", () => {
		const store = setup();
		const paper = addPaper(store, "doi:10.1/reparse", ["old retrieval text"]);
		const base = store.knowledgeBases.create({ name: "Reparse" });
		store.knowledgeBases.addPaper(base.id, paper.paperId);
		embedAll(store, paper, "model-a", [new Float32Array([0.6, 0.8])]);

		const before = [...store.embeddings.iterateForKnowledgeBase("model-a", base.id)];
		expect(before).toHaveLength(1);
		const stored = before[0]?.vector ?? new Float32Array();
		expect(stored[0]).toBeCloseTo(0.6, 5);
		expect(stored[1]).toBeCloseTo(0.8, 5);

		store.documents.replaceParsed({
			paperId: paper.paperId,
			fileId: paper.fileId,
			sha256: `sha-doi:10.1/reparse`,
			parser: "fake",
			parserVersion: "2",
			chunkerVersion: "1",
			pageCount: 1,
			pages: [{ pageNumber: 1, text: "new text" }],
			sections: [],
			chunks: [
				{
					ordinal: 0,
					text: "new text",
					tokenCount: 2,
					pageStart: 1,
					pageEnd: 1,
					charStart: 0,
					charEnd: 8,
					contentHash: "new",
				},
			],
			warnings: [],
		});
		expect([...store.embeddings.iterateForKnowledgeBase("model-a", base.id)]).toHaveLength(0);
		store.database.close();
	});
});

describe("FTS retrieval scope", () => {
	it("restricts matches to knowledge base members", () => {
		const store = setup();
		const included = addPaper(store, "doi:10.1/included", ["dense retrieval method"]);
		addPaper(store, "doi:10.1/excluded", ["dense retrieval method"]);
		const base = store.knowledgeBases.create({ name: "Scope" });
		store.knowledgeBases.addPaper(base.id, included.paperId);

		const hits = store.retrieval.searchFts(base.id, '"retrieval"', 10);
		expect(hits).toHaveLength(1);
		expect(hits[0]?.paperId).toBe(included.paperId);
		store.database.close();
	});

	it("only sees the active document when two parse versions exist", () => {
		const store = setup();
		const paper = addPaper(store, "doi:10.1/versions", ["obsolete alpha"], "1");
		const base = store.knowledgeBases.create({ name: "Versions" });
		store.knowledgeBases.addPaper(base.id, paper.paperId);

		store.documents.replaceParsed({
			paperId: paper.paperId,
			fileId: paper.fileId,
			sha256: `sha-doi:10.1/versions`,
			parser: "fake",
			parserVersion: "2",
			chunkerVersion: "1",
			pageCount: 1,
			pages: [{ pageNumber: 1, text: "current beta" }],
			sections: [],
			chunks: [
				{
					ordinal: 0,
					text: "current beta",
					tokenCount: 2,
					pageStart: 1,
					pageEnd: 1,
					charStart: 0,
					charEnd: 12,
					contentHash: "current",
				},
			],
			warnings: [],
		});

		expect(store.retrieval.searchFts(base.id, '"alpha"', 10)).toHaveLength(0);
		expect(store.retrieval.searchFts(base.id, '"beta"', 10)).toHaveLength(1);
		store.database.close();
	});
});
