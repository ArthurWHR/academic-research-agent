import { afterEach, describe, expect, it } from "vitest";
import { LibraryService } from "../src/library/library-service.ts";
import { openStore, type ResearchStore } from "../src/store/store.ts";
import { makePaper } from "./fake-provider.ts";

const stores: ResearchStore[] = [];

afterEach(() => {
	for (const store of stores.splice(0)) store.database.close();
});

function setup(): { store: ResearchStore; library: LibraryService } {
	const store = openStore({ path: ":memory:" });
	stores.push(store);
	const library = new LibraryService({
		papers: store.papers,
		files: store.files,
		library: store.library,
	});
	return { store, library };
}

describe("LibraryService", () => {
	it("keeps richer paper metadata when a download is registered", () => {
		const { store, library } = setup();
		const paper = makePaper({
			authors: [{ name: "Ada Lovelace" }],
			year: 2024,
			abstract: "An abstract",
		});
		store.papers.upsert(paper);

		const item = library.registerDownloaded({
			paperKey: paper.key,
			title: paper.title,
			relativePath: "2024/paper.pdf",
			sha256: "abc123",
			bytes: 42,
			sourceUrl: "https://example.org/paper.pdf",
			finalUrl: "https://example.org/paper.pdf",
			downloadedAt: "2026-01-01T00:00:00.000Z",
		});

		expect(item.authors).toEqual([{ name: "Ada Lovelace" }]);
		expect(item.year).toBe(2024);
		expect(item.file?.relativePath).toBe("2024/paper.pdf");
		expect(library.get(paper.key)?.paperKey).toBe(paper.key);
		expect(store.files.findByRelativePath("2024/paper.pdf")?.sha256).toBe("abc123");
	});

	it("registers a paper before it has a file, then soft removes it", () => {
		const { library } = setup();
		const item = library.registerPaper({
			paperKey: "doi:10.1000/not-downloaded",
			title: "A Paper Without A PDF",
		});
		expect(item.file).toBeUndefined();
		expect(library.list()).toHaveLength(1);
		expect(library.remove("doi:10.1000/not-downloaded")).toBe(true);
		expect(library.list()).toHaveLength(0);
		expect(library.remove("doi:10.1000/not-downloaded")).toBe(false);
	});

	it("creates a minimal paper from a download when search never stored it", () => {
		const { library } = setup();
		const item = library.registerDownloaded({
			paperKey: "arxiv:2401.00001",
			title: "A Downloaded Paper",
			relativePath: "2024/downloaded.pdf",
			sha256: "def456",
			bytes: 7,
			sourceUrl: "https://example.org/downloaded.pdf",
			finalUrl: "https://example.org/downloaded.pdf",
		});
		expect(item.paperKey).toBe("arxiv:2401.00001");
		expect(item.file?.bytes).toBe(7);
	});
});
