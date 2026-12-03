import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DownloadManifest, MANIFEST_FILENAME, type ManifestEntry } from "../src/download/manifest.ts";

const directories: string[] = [];

afterEach(async () => {
	for (const directory of directories.splice(0)) {
		await rm(directory, { recursive: true, force: true });
	}
});

async function tempDirectory(): Promise<string> {
	const directory = await mkdtemp(path.join(os.tmpdir(), "ara-manifest-"));
	directories.push(directory);
	return directory;
}

function entry(overrides: Partial<ManifestEntry> = {}): ManifestEntry {
	return {
		paperKey: "doi:10.1000/test",
		title: "A Paper",
		url: "https://example.org/a.pdf",
		finalUrl: "https://example.org/a.pdf",
		sha256: "abc123",
		bytes: 10,
		path: "2024/a.pdf",
		downloadedAt: "2026-12-03T00:00:00.000Z",
		...overrides,
	};
}

describe("DownloadManifest", () => {
	it("starts empty when no manifest exists", async () => {
		const root = await tempDirectory();
		const manifest = new DownloadManifest(root);
		await manifest.load();
		expect(manifest.entries()).toEqual([]);
		expect(manifest.invalidLines).toBe(0);
	});

	it("appends and reloads entries", async () => {
		const root = await tempDirectory();
		const manifest = new DownloadManifest(root);
		await manifest.load();
		await manifest.append(entry());
		await manifest.append(entry({ path: "2024/b.pdf", url: "https://example.org/b.pdf" }));

		const reloaded = new DownloadManifest(root);
		await reloaded.load();
		expect(reloaded.entries()).toHaveLength(2);
		expect(reloaded.entries()[1]?.path).toBe("2024/b.pdf");

		const text = await readFile(path.join(root, MANIFEST_FILENAME), "utf8");
		expect(text.trim().split("\n")).toHaveLength(2);
	});

	it("serializes concurrent appends", async () => {
		const root = await tempDirectory();
		const manifest = new DownloadManifest(root);
		await manifest.load();
		await Promise.all(
			Array.from({ length: 20 }, (_, index) =>
				manifest.append(entry({ path: `2024/${index}.pdf` })),
			),
		);
		const reloaded = new DownloadManifest(root);
		await reloaded.load();
		expect(reloaded.entries()).toHaveLength(20);
	});

	it("skips corrupt lines and reports their count", async () => {
		const root = await tempDirectory();
		await writeFile(
			path.join(root, MANIFEST_FILENAME),
			`${JSON.stringify(entry())}\nnot json\n${JSON.stringify({ nope: true })}\n`,
			"utf8",
		);
		const manifest = new DownloadManifest(root);
		await manifest.load();
		expect(manifest.entries()).toHaveLength(1);
		expect(manifest.invalidLines).toBe(2);
	});

	it("normalizes backslashes in paths", async () => {
		const root = await tempDirectory();
		const manifest = new DownloadManifest(root);
		await manifest.load();
		await manifest.append(entry({ path: "2024\\sub\\a.pdf" }));
		expect(manifest.entries()[0]?.path).toBe("2024/sub/a.pdf");
	});
});
