// Append-only JSONL manifest. The files on disk are authoritative; this index lets later phases and
// duplicate detection find them without rescanning the directory.

import { appendFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";

export const MANIFEST_FILENAME = ".manifest.jsonl";

export interface ManifestEntry {
	readonly paperKey: string;
	readonly title: string;
	readonly url: string;
	readonly finalUrl: string;
	readonly sha256: string;
	readonly bytes: number;
	readonly license?: string;
	/** Path relative to the download root, using forward slashes. */
	readonly path: string;
	readonly downloadedAt: string;
}

export class DownloadManifest {
	readonly root: string;
	readonly filePath: string;
	#entries: ManifestEntry[] = [];
	#invalidLines = 0;
	#loaded = false;
	#queue: Promise<void> = Promise.resolve();

	constructor(root: string) {
		this.root = path.resolve(root);
		this.filePath = path.join(this.root, MANIFEST_FILENAME);
	}

	async load(): Promise<void> {
		await this.#queue.catch(() => {});
		if (this.#loaded) return;
		this.#entries = [];
		this.#invalidLines = 0;
		let text: string;
		try {
			text = await readFile(this.filePath, "utf8");
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === "ENOENT") {
				this.#loaded = true;
				return;
			}
			throw error;
		}
		for (const line of text.split(/\r?\n/)) {
			const trimmed = line.trim();
			if (trimmed.length === 0) continue;
			let parsed: unknown;
			try {
				parsed = JSON.parse(trimmed);
			} catch {
				this.#invalidLines += 1;
				continue;
			}
			const entry = parseManifestEntry(parsed);
			if (entry === undefined) {
				this.#invalidLines += 1;
				continue;
			}
			this.#entries.push(entry);
		}
		this.#loaded = true;
	}

	async append(entry: ManifestEntry): Promise<void> {
		const normalized = normalizeEntry(entry);
		const line = `${JSON.stringify(normalized)}\n`;
		const run = this.#queue
			.catch(() => {})
			.then(async () => {
				await mkdir(this.root, { recursive: true });
				await appendFile(this.filePath, line, { encoding: "utf8", mode: 0o600 });
				this.#entries.push(normalized);
			});
		this.#queue = run.catch(() => {});
		await run;
	}

	entries(): readonly ManifestEntry[] {
		return [...this.#entries];
	}

	get invalidLines(): number {
		return this.#invalidLines;
	}
}

function normalizeEntry(entry: ManifestEntry): ManifestEntry {
	return {
		...entry,
		path: entry.path.replace(/\\/g, "/"),
	};
}

function parseManifestEntry(value: unknown): ManifestEntry | undefined {
	if (typeof value !== "object" || value === null) return undefined;
	const record = value as Record<string, unknown>;
	if (
		typeof record.paperKey !== "string" ||
		typeof record.title !== "string" ||
		typeof record.url !== "string" ||
		typeof record.finalUrl !== "string" ||
		typeof record.sha256 !== "string" ||
		typeof record.bytes !== "number" ||
		!Number.isFinite(record.bytes) ||
		typeof record.path !== "string" ||
		record.path.length === 0 ||
		typeof record.downloadedAt !== "string"
	) {
		return undefined;
	}
	if (record.license !== undefined && typeof record.license !== "string") return undefined;
	return {
		paperKey: record.paperKey,
		title: record.title,
		url: record.url,
		finalUrl: record.finalUrl,
		sha256: record.sha256,
		bytes: record.bytes,
		...(record.license === undefined ? {} : { license: record.license }),
		path: record.path.replace(/\\/g, "/"),
		downloadedAt: record.downloadedAt,
	};
}
