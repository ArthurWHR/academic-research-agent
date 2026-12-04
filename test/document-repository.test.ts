import { afterEach, describe, expect, it } from "vitest";
import { openStore, type ResearchStore } from "../src/store/store.ts";
import { makePaper } from "./fake-provider.ts";

const stores: ResearchStore[] = [];

afterEach(() => {
	for (const store of stores.splice(0)) store.database.close();
});

function setup(): ResearchStore {
	const store = openStore({ path: ":memory:" });
	stores.push(store);
	return store;
}

function setupPaper(store: ResearchStore, sha256 = "abc123") {
	const stored = store.papers.upsert(makePaper());
	const file = store.files.record({
		paperId: stored.id,
		relativePath: "2024/paper.pdf",
		sha256,
		bytes: 42,
		sourceUrl: "https://example.org/paper.pdf",
		finalUrl: "https://example.org/paper.pdf",
		downloadedAt: "2026-01-01T00:00:00.000Z",
	});
	store.library.add(stored.id);
	return { paperId: stored.id, file };
}

function chunkInput(fileId: string, paperId: string, sha256 = "abc123") {
	return {
		paperId,
		fileId,
		sha256,
		parser: "fake",
		parserVersion: "1",
		chunkerVersion: "1",
		pageCount: 2,
		pages: [
			{ pageNumber: 1, text: "retrieval augmented generation" },
			{ pageNumber: 2, text: "dense retrieval method" },
		],
		sections: [
			{ heading: "1 Introduction", level: 1, pageStart: 1, pageEnd: 2, ordinal: 0 },
		],
		chunks: [
			{
				ordinal: 0,
				text: "retrieval augmented generation",
				tokenCount: 4,
				pageStart: 1,
				pageEnd: 1,
				sectionPath: "1 Introduction",
				charStart: 0,
				charEnd: 30,
				contentHash: "h1",
			},
			{
				ordinal: 1,
				text: "dense retrieval method",
				tokenCount: 4,
				pageStart: 2,
				pageEnd: 2,
				sectionPath: "1 Introduction",
				charStart: 31,
				charEnd: 54,
				contentHash: "h2",
			},
		],
		warnings: ["no_sections_detected"],
	};
}

describe("DocumentRepository", () => {
	it("stores pages, sections and chunks and exposes them through the library", () => {
		const store = setup();
		const { paperId, file } = setupPaper(store);
		const document = store.documents.replaceParsed(chunkInput(file.id, paperId));

		expect(document.status).toBe("ready");
		expect(document.pageCount).toBe(2);
		expect(document.chunkCount).toBe(2);
		expect(document.warnings).toEqual(["no_sections_detected"]);
		expect(store.documents.findByKey(paperId, "abc123", "1", "1")?.id).toBe(document.id);
		expect(store.documents.findByPaperId(paperId)?.id).toBe(document.id);
		expect(store.documents.getChunks(document.id)).toHaveLength(2);
		expect(store.documents.countChunks(document.id)).toBe(2);

		const item = store.library.list()[0];
		expect(item?.document?.status).toBe("ready");
		expect(item?.document?.pageCount).toBe(2);
		expect(item?.document?.chunkCount).toBe(2);

		const hits = store.database
			.prepare("SELECT text FROM chunks_fts WHERE chunks_fts MATCH ?")
			.all("retrieval");
		expect(hits).toHaveLength(2);
	});

	it("replaces an existing version without duplicating chunks", () => {
		const store = setup();
		const { paperId, file } = setupPaper(store);
		const first = store.documents.replaceParsed(chunkInput(file.id, paperId));
		const second = store.documents.replaceParsed({
			...chunkInput(file.id, paperId),
			pages: [{ pageNumber: 1, text: "new content" }],
			sections: [],
			chunks: [
				{
					ordinal: 0,
					text: "new content",
					tokenCount: 2,
					pageStart: 1,
					pageEnd: 1,
					charStart: 0,
					charEnd: 11,
					contentHash: "h3",
				},
			],
			warnings: [],
		});

		expect(second.id).toBe(first.id);
		expect(store.documents.getChunks(first.id)).toHaveLength(1);
		expect(store.documents.countChunks(first.id)).toBe(1);
		const oldHits = store.database
			.prepare("SELECT text FROM chunks_fts WHERE chunks_fts MATCH ?")
			.all("retrieval");
		expect(oldHits).toHaveLength(0);
	});

	it("exposes a running status while parsing", () => {
		const store = setup();
		const { paperId, file } = setupPaper(store);
		const running = store.documents.markRunning({
			paperId,
			fileId: file.id,
			sha256: "abc123",
			parser: "fake",
			parserVersion: "1",
			chunkerVersion: "1",
		});
		expect(running.status).toBe("running");
		expect(store.library.list()[0]?.document?.status).toBe("running");
	});

	it("does not share a document between two papers with identical bytes", () => {
		const store = setup();
		const first = setupPaper(store, "same-bytes");
		const secondPaper = store.papers.upsert(
			makePaper({
				key: "doi:10.1/other",
				title: "A Different Paper",
				identifiers: { doi: "10.1/other" },
			}),
		);
		const secondFile = store.files.record({
			paperId: secondPaper.id,
			relativePath: "2024/other.pdf",
			sha256: "same-bytes",
			bytes: 42,
			sourceUrl: "https://example.org/other.pdf",
			finalUrl: "https://example.org/other.pdf",
			downloadedAt: "2026-01-01T00:00:00.000Z",
		});
		const firstDocument = store.documents.replaceParsed(
			chunkInput(first.file.id, first.paperId, "same-bytes"),
		);
		const secondDocument = store.documents.replaceParsed(
			chunkInput(secondFile.id, secondPaper.id, "same-bytes"),
		);
		expect(secondDocument.id).not.toBe(firstDocument.id);
		expect(store.documents.findByPaperId(first.paperId)?.id).toBe(firstDocument.id);
		expect(store.documents.findByPaperId(secondPaper.id)?.id).toBe(secondDocument.id);
	});

	it("records a failure without destroying a previous successful parse", () => {		const store = setup();
		const { paperId, file } = setupPaper(store);
		const ready = store.documents.replaceParsed(chunkInput(file.id, paperId));

		const kept = store.documents.markFailed({
			paperId,
			fileId: file.id,
			sha256: "abc123",
			parser: "fake",
			parserVersion: "1",
			chunkerVersion: "1",
			error: { code: "no_text", message: "no text", retryable: false },
		});
		expect(kept.id).toBe(ready.id);
		expect(kept.status).toBe("ready");

		const otherPaper = store.papers.upsert(
			makePaper({
				key: "doi:10.1/failed",
				title: "A Paper That Fails",
				identifiers: { doi: "10.1/failed" },
			}),
		);
		const otherFile = store.files.record({
			paperId: otherPaper.id,
			relativePath: "2024/failed.pdf",
			sha256: "def456",
			bytes: 42,
			sourceUrl: "https://example.org/failed.pdf",
			finalUrl: "https://example.org/failed.pdf",
			downloadedAt: "2026-01-01T00:00:00.000Z",
		});
		store.library.add(otherPaper.id);
		const failed = store.documents.markFailed({
			paperId: otherPaper.id,
			fileId: otherFile.id,
			sha256: "def456",
			parser: "fake",
			parserVersion: "1",
			chunkerVersion: "1",
			error: { code: "no_text", message: "no text", retryable: false },
		});
		expect(failed.status).toBe("failed");
		expect(failed.error).toEqual({
			code: "no_text",
			message: "no text",
			retryable: false,
		});
		expect(store.library.list().find((item) => item.paperId === otherPaper.id)?.document?.status).toBe(
			"failed",
		);
	});
});
