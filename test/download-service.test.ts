import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { DownloadCandidate, DownloadEvent } from "../src/domain/download.ts";
import { buildPdfFilename, DownloadPathError } from "../src/domain/download-path.ts";
import { DownloadFailure } from "../src/download/errors.ts";
import type { DownloadedTempFile, PdfDownloadRequest, PdfFetcher } from "../src/download/fetcher.ts";
import { DownloadManifest } from "../src/download/manifest.ts";
import { DownloadService } from "../src/download/service.ts";

const PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n");
const OTHER_PDF = Buffer.from("%PDF-1.7\nother content\n%%EOF\n");

const roots: string[] = [];

afterEach(async () => {
	for (const root of roots.splice(0)) {
		await rm(root, { recursive: true, force: true });
	}
});

class FakeFetcher implements PdfFetcher {
	readonly calls: PdfDownloadRequest[] = [];
	readonly #responses = new Map<string, Buffer | Error>();

	set(url: string, response: Buffer | Error): void {
		this.#responses.set(url, response);
	}

	async download(request: PdfDownloadRequest): Promise<DownloadedTempFile> {
		this.calls.push(request);
		const response = this.#responses.get(request.url);
		if (response === undefined) {
			throw new DownloadFailure("not_found", `No fake response for ${request.url}`);
		}
		if (response instanceof Error) throw response;
		const tempPath = path.join(request.directory, `.fake-${randomUUID()}.part`);
		await writeFile(tempPath, response);
		request.onProgress?.(response.length, response.length);
		return {
			tempPath,
			bytes: response.length,
			sha256: sha256(response),
			finalUrl: request.url,
			contentType: "application/pdf",
		};
	}
}

async function setup(options: { maxAttempts?: number; concurrency?: number } = {}) {
	const root = await mkdtemp(path.join(os.tmpdir(), "ara-download-"));
	roots.push(root);
	const manifest = new DownloadManifest(root);
	const fetcher = new FakeFetcher();
	const service = new DownloadService({
		root,
		fetcher,
		manifest,
		concurrency: options.concurrency ?? 2,
		maxAttempts: options.maxAttempts ?? 1,
		maxBytes: 1024 * 1024,
		timeoutMs: 5000,
		idleTimeoutMs: 1000,
	});
	return { root, manifest, fetcher, service };
}

function candidate(
	id: string,
	url = `https://example.org/${id}.pdf`,
	overrides: Partial<DownloadCandidate> = {},
): DownloadCandidate {
	return {
		candidateId: id,
		paperKey: "doi:10.1000/test",
		title: "A Sufficiently Long Paper Title For Testing",
		authors: ["Ada Lovelace"],
		year: 2024,
		url,
		source: "openalex",
		version: "unknown",
		...overrides,
	};
}

function sha256(value: Buffer): string {
	return createHash("sha256").update(value).digest("hex");
}

function manifestEntry(url: string, relativePath: string, body: Buffer, paperKey = "doi:10.1000/test") {
	return {
		paperKey,
		title: "Existing",
		url,
		finalUrl: url,
		sha256: sha256(body),
		bytes: body.length,
		path: relativePath,
		downloadedAt: "2026-12-03T00:00:00.000Z",
	};
}

describe("DownloadService planning", () => {
	it("computes a readable filename and applies the subdirectory", async () => {
		const { service } = await setup();
		const plan = await service.plan({
			subdir: "rag",
			items: [candidate("a")],
		});
		const item = plan.items[0];
		expect(item?.action).toBe("download");
		expect(item?.relativePath).toMatch(
			/^rag\/2024-lovelace-a-sufficiently-long-paper-title-for-testing-[0-9a-f]{8}\.pdf$/,
		);
	});

	it("collapses the same URL selected twice", async () => {
		const { service } = await setup();
		const plan = await service.plan({
			items: [candidate("a"), candidate("b", "https://example.org/a.pdf")],
		});
		expect(plan.items.map((item) => item.action)).toEqual(["download", "skip_duplicate"]);
		expect(plan.items[1]?.relativePath).toBe(plan.items[0]?.relativePath);
	});

	it("skips URLs already present in the manifest", async () => {
		const { root, manifest, service } = await setup();
		await writeFile(path.join(root, "existing.pdf"), PDF);
		await manifest.load();
		await manifest.append(manifestEntry("https://example.org/a.pdf", "existing.pdf", PDF));

		const plan = await service.plan({ items: [candidate("a")] });

		expect(plan.items[0]?.action).toBe("skip_duplicate");
		expect(plan.items[0]?.relativePath).toBe("existing.pdf");
		expect(plan.items[0]?.note).toBe("already downloaded");
	});

	it("renames or skips when a destination exists", async () => {
		const { root, service } = await setup();
		const filename = buildPdfFilename({
			paperKey: "doi:10.1000/test",
			title: "A Sufficiently Long Paper Title For Testing",
			authors: ["Ada Lovelace"],
			year: 2024,
		});
		await writeFile(path.join(root, filename), PDF);

		const renamed = await service.plan({ items: [candidate("a")], conflict: "rename" });
		expect(renamed.items[0]?.action).toBe("download");
		expect(renamed.items[0]?.relativePath).toMatch(/ \(2\)\.pdf$/);

		const skipped = await service.plan({ items: [candidate("a")], conflict: "skip" });
		expect(skipped.items[0]?.action).toBe("skip_conflict");
	});

	it("blocks private URLs at plan time", async () => {
		const { service } = await setup();
		const plan = await service.plan({
			items: [candidate("a", "http://127.0.0.1/a.pdf")],
		});
		expect(plan.items[0]?.action).toBe("blocked");
		expect(plan.items[0]?.error?.code).toBe("blocked_url");
	});

	it("rejects escaping subdirectories", async () => {
		const { service } = await setup();
		await expect(
			service.plan({ subdir: "../escape", items: [candidate("a")] }),
		).rejects.toBeInstanceOf(DownloadPathError);
	});
});

describe("DownloadService execution", () => {
	it("downloads, places, records and reports", async () => {
		const { root, fetcher, manifest, service } = await setup();
		fetcher.set("https://example.org/a.pdf", PDF);
		const plan = await service.plan({ items: [candidate("a")] });
		const events: DownloadEvent[] = [];

		const execution = await service.execute(plan, {
			onEvent: (event) => events.push(event),
		});

		expect(execution.summary).toMatchObject({ total: 1, downloaded: 1, failed: 0 });
		const result = execution.results[0];
		expect(result?.status).toBe("downloaded");
		const relativePath = result?.relativePath;
		expect(relativePath).toBeDefined();
		const written = await readFile(path.join(root, relativePath ?? ""));
		expect(written).toEqual(PDF);
		await manifest.load();
		expect(manifest.entries()).toHaveLength(1);
		expect(manifest.entries()[0]?.path).toBe(relativePath);
		expect(manifest.entries()[0]?.sha256).toBe(sha256(PDF));
		expect(events.map((event) => event.type)).toContain("item_start");
		expect(events.at(-1)?.type).toBe("summary");
	});

	it("skips identical bytes for the same paper", async () => {
		const { root, fetcher, manifest, service } = await setup();
		await writeFile(path.join(root, "dup.pdf"), PDF);
		await manifest.load();
		await manifest.append(
			manifestEntry("https://other.example/x.pdf", "dup.pdf", PDF, "doi:10.1000/test"),
		);
		fetcher.set("https://example.org/a.pdf", PDF);

		const plan = await service.plan({ items: [candidate("a")] });
		const execution = await service.execute(plan);

		expect(execution.results[0]?.status).toBe("skipped_duplicate");
		expect(execution.results[0]?.duplicateOf).toBe("dup.pdf");
		expect(manifest.entries()).toHaveLength(1);
		expect(fetcher.calls).toHaveLength(1);
	});

	it("keeps identical bytes that belong to another paper, with a warning", async () => {
		const { root, fetcher, manifest, service } = await setup();
		await writeFile(path.join(root, "other.pdf"), OTHER_PDF);
		await manifest.load();
		await manifest.append(
			manifestEntry("https://other.example/x.pdf", "other.pdf", OTHER_PDF, "doi:10.1000/other"),
		);
		fetcher.set("https://example.org/a.pdf", OTHER_PDF);

		const plan = await service.plan({ items: [candidate("a")] });
		const execution = await service.execute(plan);

		expect(execution.results[0]?.status).toBe("downloaded");
		expect(execution.results[0]?.warnings).toContain("duplicate_content_other_paper");
		expect(manifest.entries()).toHaveLength(2);
	});

	it("keeps partial success and reports a typed failure", async () => {
		const { fetcher, service } = await setup();
		fetcher.set("https://example.org/a.pdf", PDF);
		fetcher.set(
			"https://example.org/b.pdf",
			new DownloadFailure("network", "connection reset", { retryable: true }),
		);

		const plan = await service.plan({
			items: [
				candidate("a", "https://example.org/a.pdf"),
				candidate("b", "https://example.org/b.pdf", { paperKey: "doi:10.1000/b" }),
			],
		});
		const execution = await service.execute(plan);

		expect(execution.summary).toMatchObject({ downloaded: 1, failed: 1 });
		const failed = execution.results.find((result) => result.candidateId === "b");
		expect(failed?.status).toBe("failed");
		expect(failed?.error?.code).toBe("network");
	});

	it("marks pending items canceled when the caller aborts", async () => {
		const { service } = await setup();
		const plan = await service.plan({
			items: [candidate("a"), candidate("b", "https://example.org/b.pdf")],
		});
		const controller = new AbortController();
		controller.abort();

		const execution = await service.execute(plan, { signal: controller.signal });

		expect(execution.summary.canceled).toBe(2);
		expect(execution.results.every((result) => result.status === "canceled")).toBe(true);
	});

	it("forces a new name instead of overwriting", async () => {
		const { root, fetcher, service } = await setup();
		const filename = buildPdfFilename({
			paperKey: "doi:10.1000/test",
			title: "A Sufficiently Long Paper Title For Testing",
			authors: ["Ada Lovelace"],
			year: 2024,
		});
		await writeFile(path.join(root, filename), OTHER_PDF);
		fetcher.set("https://example.org/a.pdf", PDF);

		const plan = await service.plan({ items: [candidate("a")], force: true });
		expect(plan.items[0]?.relativePath).toMatch(/ \(2\)\.pdf$/);
		const execution = await service.execute(plan);

		expect(execution.results[0]?.status).toBe("downloaded");
		expect((await stat(path.join(root, filename))).size).toBe(OTHER_PDF.length);
	});

	it("removes its temp file when placement fails", async () => {
		const { root, fetcher, service } = await setup();
		fetcher.set("https://example.org/a.pdf", PDF);
		const plan = await service.plan({ subdir: "blocked", items: [candidate("a")] });
		// A file where the subdirectory should be makes mkdir/finalize fail.
		await writeFile(path.join(root, "blocked"), "not a directory");

		const execution = await service.execute(plan);

		expect(execution.results[0]?.status).toBe("failed");
		const entries = await readdir(root);
		expect(entries.some((name) => name.startsWith(".fake-"))).toBe(false);
	});

	it("refuses a subdirectory that links outside the root", async () => {
		const { root, fetcher, service } = await setup();
		const outside = await mkdtemp(path.join(os.tmpdir(), "ara-outside-"));
		roots.push(outside);
		fetcher.set("https://example.org/a.pdf", PDF);
		const plan = await service.plan({ subdir: "linked", items: [candidate("a")] });
		try {
			await symlink(outside, path.join(root, "linked"), "junction");
		} catch {
			return; // Symlink creation is not permitted on this machine.
		}

		const execution = await service.execute(plan);

		expect(execution.results[0]?.status).toBe("failed");
		expect(execution.results[0]?.error?.code).toBe("invalid_destination");
		expect(await readdir(outside)).toEqual([]);
	});
});
