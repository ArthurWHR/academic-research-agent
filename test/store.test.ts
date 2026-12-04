import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DownloadManifest, MANIFEST_FILENAME } from "../src/download/manifest.ts";
import { paperKey, titleSlug } from "../src/domain/identifiers.ts";
import { withTransaction } from "../src/store/database.ts";
import { importManifest } from "../src/store/manifest-import.ts";
import { latestSchemaVersion, migrate } from "../src/store/migrations.ts";
import { openStore, type ResearchStore } from "../src/store/store.ts";
import { makePaper } from "./fake-provider.ts";

const stores: ResearchStore[] = [];
const directories: string[] = [];

afterEach(async () => {
	for (const store of stores.splice(0)) store.database.close();
	for (const directory of directories.splice(0)) {
		await rm(directory, { recursive: true, force: true });
	}
});

function setup(): ResearchStore {
	const store = openStore({ path: ":memory:" });
	stores.push(store);
	return store;
}

async function tempDirectory(): Promise<string> {
	const directory = await mkdtemp(path.join(os.tmpdir(), "ara-store-"));
	directories.push(directory);
	return directory;
}

describe("store migrations", () => {
	it("creates the schema and is idempotent", () => {
		const store = setup();
		const rows = store.database.prepare("SELECT version FROM schema_migrations").all();
		expect(rows).toHaveLength(latestSchemaVersion());
		migrate(store.database);
		expect(store.database.prepare("SELECT version FROM schema_migrations").all()).toHaveLength(
			latestSchemaVersion(),
		);
	});

	it("rolls back a nested transaction", () => {
		const store = setup();
		expect(() =>
			withTransaction(store.database, () => {
				store.papers.upsert(makePaper());
				throw new Error("rollback");
			}),
		).toThrow("rollback");
		expect(store.papers.count()).toBe(0);
	});
});

describe("PaperRepository", () => {
	it("inserts once and updates in place", () => {
		const store = setup();
		const paper = makePaper({
			key: "doi:10.1000/a",
			title: "Original Title",
			identifiers: { doi: "10.1000/a" },
		});
		const first = store.papers.upsert(paper);
		expect(first.created).toBe(true);
		expect(store.papers.findByKey("doi:10.1000/a")?.title).toBe("Original Title");

		const second = store.papers.upsert({ ...paper, title: "Updated Title" });
		expect(second.id).toBe(first.id);
		expect(second.created).toBe(false);
		expect(store.papers.count()).toBe(1);
		expect(store.papers.findByKey("doi:10.1000/a")?.title).toBe("Updated Title");
	});

	it("keeps a title alias when a DOI arrives later", () => {
		const store = setup();
		const title = "A Sufficiently Long Paper Title For Testing";
		const before = store.papers.upsert(
			makePaper({ key: paperKey({}, title, 2024), title, identifiers: {}, year: 2024 }),
		);
		const oldTitleKey = `title:${titleSlug(title)}:2024`;
		expect(store.papers.findByKey(oldTitleKey)?.title).toBe(title);

		const after = store.papers.upsert(
			makePaper({
				key: "doi:10.1000/later",
				title,
				identifiers: { doi: "10.1000/later" },
				year: 2024,
			}),
		);
		expect(after.id).toBe(before.id);
		expect(store.papers.count()).toBe(1);
		expect(store.papers.findByKey(oldTitleKey)?.key).toBe("doi:10.1000/later");
		expect(store.papers.findByKey("doi:10.1000/later")?.key).toBe("doi:10.1000/later");
	});

	it("merges richer fields instead of erasing them", () => {
		const store = setup();
		const rich = makePaper({
			abstract: "An abstract",
			authors: [{ name: "Ada Lovelace" }],
			citationCount: 10,
			pdfCandidates: [{ url: "https://a.example.org/a.pdf", source: "openalex" }],
		});
		const first = store.papers.upsert(rich);
		const sparse = makePaper({
			key: "s2:abc",
			title: rich.title,
			identifiers: { doi: "10.1000/test", semanticScholarId: "abc" },
			authors: [],
			pdfCandidates: [{ url: "https://b.example.org/b.pdf", source: "s2" }],
		});
		const second = store.papers.upsert(sparse);
		const merged = store.papers.getById(first.id);
		expect(second.id).toBe(first.id);
		expect(merged?.abstract).toBe("An abstract");
		expect(merged?.authors).toEqual([{ name: "Ada Lovelace" }]);
		expect(merged?.identifiers.semanticScholarId).toBe("abc");
		expect(merged?.pdfCandidates.map((candidate) => candidate.url)).toEqual([
			"https://a.example.org/a.pdf",
			"https://b.example.org/b.pdf",
		]);
	});

	it("does not merge different DOIs that share a title", () => {
		const store = setup();
		const title = "A Sufficiently Long Paper Title For Testing";
		store.papers.upsert(makePaper({ key: "doi:10.1/a", title, identifiers: { doi: "10.1/a" } }));
		store.papers.upsert(makePaper({ key: "doi:10.1/b", title, identifiers: { doi: "10.1/b" } }));
		expect(store.papers.count()).toBe(2);
	});
});

describe("file and library repositories", () => {
	it("records a file, adds it to the library, and soft deletes", () => {
		const store = setup();
		const stored = store.papers.upsert(makePaper());
		const file = store.files.record({
			paperId: stored.id,
			relativePath: "2024/paper.pdf",
			sha256: "abc123",
			bytes: 42,
			sourceUrl: "https://example.org/paper.pdf",
			finalUrl: "https://example.org/paper.pdf",
			downloadedAt: "2026-01-01T00:00:00.000Z",
		});
		expect(store.files.findByPaperId(stored.id)).toHaveLength(1);

		const item = store.library.add(stored.id, { tags: ["rag"], notes: "keep" });
		expect(item.tags).toEqual(["rag"]);
		expect(item.file?.id).toBe(file.id);
		expect(store.library.list()).toHaveLength(1);

		expect(store.library.remove(stored.id)).toBe(true);
		expect(store.library.list()).toHaveLength(0);
		expect(store.library.list({ includeRemoved: true })).toHaveLength(1);

		const readded = store.library.add(stored.id);
		expect(readded.tags).toEqual(["rag"]);
		expect(readded.notes).toBe("keep");
		expect(store.library.list()).toHaveLength(1);
	});

	it("keeps one file row per path", () => {
		const store = setup();
		const stored = store.papers.upsert(makePaper());
		const input = {
			paperId: stored.id,
			relativePath: "2024/paper.pdf",
			sha256: "abc123",
			bytes: 42,
			sourceUrl: "https://example.org/paper.pdf",
			finalUrl: "https://example.org/paper.pdf",
			downloadedAt: "2026-01-01T00:00:00.000Z",
		};
		const first = store.files.record(input);
		const second = store.files.record({ ...input, bytes: 43 });
		expect(second.id).toBe(first.id);
		expect(store.files.listActive()).toHaveLength(1);
		expect(store.files.findByRelativePath("2024/paper.pdf")?.bytes).toBe(43);
	});
});

describe("SearchRepository", () => {
	it("persists papers and opaque candidates", () => {
		const store = setup();
		const first = makePaper({
			key: "doi:10.1/a",
			title: "Paper A",
			identifiers: { doi: "10.1/a" },
			pdfCandidates: [
				{ url: "https://a.example.org/a.pdf", source: "openalex" },
				{ url: "https://mirror.example.org/a.pdf", source: "openalex" },
			],
		});
		const second = makePaper({
			key: "doi:10.1/b",
			title: "Paper B",
			identifiers: { doi: "10.1/b" },
			pdfCandidates: [{ url: "https://b.example.org/b.pdf", source: "openalex" }],
		});
		const third = makePaper({
			key: "doi:10.1/c",
			title: "Paper C Without A PDF",
			identifiers: { doi: "10.1/c" },
			pdfCandidates: [],
		});
		const snapshot = store.searches.create({
			query: { text: "retrieval" },
			papers: [first, second, third],
			ttlMs: 60_000,
		});
		expect(snapshot.papers.map((paper) => paper.title)).toEqual([
			"Paper A",
			"Paper B",
			"Paper C Without A PDF",
		]);
		expect(snapshot.candidates).toHaveLength(3);
		expect(store.searches.get(snapshot.id)?.candidates).toHaveLength(3);
		const candidate = snapshot.candidates[0];
		expect(candidate).toBeDefined();
		expect(store.searches.candidate(candidate?.id ?? "")?.url).toBe(
			"https://a.example.org/a.pdf",
		);
	});

	it("hides and deletes expired snapshots", () => {
		const store = setup();
		const paper = makePaper({
			pdfCandidates: [{ url: "https://example.org/a.pdf", source: "openalex" }],
		});
		const expired = store.searches.create({
			query: { text: "old" },
			papers: [paper],
			ttlMs: -1_000,
		});
		expect(store.searches.get(expired.id)).toBeUndefined();
		expect(store.searches.candidate(expired.candidates[0]?.id ?? "")).toBeUndefined();
		expect(store.searches.deleteExpired()).toBeGreaterThanOrEqual(1);
	});
});

describe("TaskRepository", () => {
	it("tracks status, progress and idempotency", () => {
		const store = setup();
		const task = store.tasks.create({
			kind: "parse",
			title: "Parse paper",
			payload: { paperId: "p1" },
		});
		expect(task.status).toBe("queued");

		const first = store.tasks.create({
			kind: "parse",
			title: "Parse paper again",
			idempotencyKey: "parse:p1",
		});
		const second = store.tasks.create({
			kind: "parse",
			title: "Parse paper again",
			idempotencyKey: "parse:p1",
		});
		expect(second.id).toBe(first.id);

		const running = store.tasks.markRunning(task.id);
		expect(running?.status).toBe("running");
		expect(running?.attempts).toBe(1);
		store.tasks.updateProgress(task.id, { current: 1, total: 2 });
		expect(store.tasks.get(task.id)?.progress).toEqual({ current: 1, total: 2 });

		const succeeded = store.tasks.succeed(task.id, { chunks: 10 });
		expect(succeeded?.status).toBe("succeeded");
		expect(succeeded?.result).toEqual({ chunks: 10 });
		expect(succeeded?.progress).toBeUndefined();
	});

	it("cancels queued work and asks running work to stop", () => {
		const store = setup();
		const queued = store.tasks.create({ kind: "index", title: "Index KB" });
		expect(store.tasks.requestCancel(queued.id)?.status).toBe("canceled");

		const running = store.tasks.create({ kind: "download", title: "Download" });
		store.tasks.markRunning(running.id);
		const requested = store.tasks.requestCancel(running.id);
		expect(requested?.status).toBe("running");
		expect(requested?.cancelRequested).toBe(true);
		expect(store.tasks.isCancelRequested(running.id)).toBe(true);
		expect(store.tasks.markCanceled(running.id)?.status).toBe("canceled");
	});

	it("marks running work as interrupted after a restart", () => {
		const store = setup();
		const running = store.tasks.create({ kind: "parse", title: "Parse" });
		store.tasks.markRunning(running.id);
		expect(store.tasks.recoverInterrupted()).toBe(1);
		expect(store.tasks.get(running.id)?.status).toBe("interrupted");
	});
});

describe("importManifest", () => {
	it("imports entries idempotently", async () => {
		const directory = await tempDirectory();
		const entry = {
			paperKey: "doi:10.1000/manifest",
			title: "A Manifest Paper",
			url: "https://example.org/a.pdf",
			finalUrl: "https://example.org/final.pdf",
			sha256: "abc123",
			bytes: 123,
			license: "cc-by",
			path: "2024/a.pdf",
			downloadedAt: "2026-01-01T00:00:00.000Z",
		};
		await writeFile(
			path.join(directory, MANIFEST_FILENAME),
			`${JSON.stringify(entry)}\n`,
			"utf8",
		);
		const manifest = new DownloadManifest(directory);
		const store = setup();
		const first = await importManifest({
			database: store.database,
			manifest,
			papers: store.papers,
			files: store.files,
			library: store.library,
		});
		expect(first).toEqual({ entries: 1, papersCreated: 1 });
		expect(store.papers.findByKey("doi:10.1000/manifest")?.identifiers.doi).toBe(
			"10.1000/manifest",
		);
		expect(store.files.findByRelativePath("2024/a.pdf")?.finalUrl).toBe(
			"https://example.org/final.pdf",
		);
		expect(store.library.list()[0]?.file?.relativePath).toBe("2024/a.pdf");

		const second = await importManifest({
			database: store.database,
			manifest,
			papers: store.papers,
			files: store.files,
			library: store.library,
		});
		expect(second).toEqual({ entries: 1, papersCreated: 0 });
		expect(store.papers.count()).toBe(1);
		expect(store.files.listActive()).toHaveLength(1);
		expect(store.library.list()).toHaveLength(1);
	});
});
