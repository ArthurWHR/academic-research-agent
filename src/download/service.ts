// Download orchestration: plan first, then execute an approved plan. Planning resolves duplicates
// and conflicts without touching the network; execution is bounded, cancellable and reports events.

import { randomUUID } from "node:crypto";
import { mkdir, realpath, stat, unlink } from "node:fs/promises";
import path from "node:path";
import {
	type DownloadConflictPolicy,
	type DownloadEvent,
	type DownloadPlan,
	type DownloadPlanInput,
	type DownloadPlanItem,
	type DownloadResult,
	type DownloadSummary,
	summarizeResults,
} from "../domain/download.ts";
import {
	buildPdfFilename,
	fromPosixRelative,
	normalizeSubdirectory,
	resolveWithinRoot,
	withConflictSuffix,
} from "../domain/download-path.ts";
import { DownloadFailure, asDownloadFailure, toDownloadError } from "./errors.ts";
import type { PdfFetcher } from "./fetcher.ts";
import { downloadWithRetry } from "./fetch-pdf.ts";
import { finalizeDownload } from "./finalize.ts";
import { cleanupStaleParts } from "./maintenance.ts";
import type { ManifestEntry } from "./manifest.ts";
import { DownloadManifest } from "./manifest.ts";
import { normalizeUrlKey, validateTargetUrl } from "./url-guard.ts";

const MAX_PLAN_ITEMS = 100;
const MAX_CONFLICT_ATTEMPTS = 20;
const DEFAULT_CONCURRENCY = 2;
const DEFAULT_MAX_BYTES = 100 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 60_000;
const DEFAULT_IDLE_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_ATTEMPTS = 2;

export class DownloadRequestError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "DownloadRequestError";
	}
}

export interface DownloadServiceOptions {
	readonly root: string;
	readonly fetcher: PdfFetcher;
	readonly manifest: DownloadManifest;
	readonly concurrency?: number;
	readonly maxBytes?: number;
	readonly timeoutMs?: number;
	readonly idleTimeoutMs?: number;
	readonly maxAttempts?: number;
	/** Test-only. Never set by the CLI or UI. */
	readonly allowPrivateAddresses?: boolean;
	readonly userAgent?: string;
}

export interface ExecuteOptions {
	readonly signal?: AbortSignal;
	readonly onEvent?: (event: DownloadEvent) => void;
}

export interface DownloadExecution {
	readonly results: readonly DownloadResult[];
	readonly summary: DownloadSummary;
}

export class DownloadService {
	readonly #root: string;
	readonly #fetcher: PdfFetcher;
	readonly #manifest: DownloadManifest;
	readonly #concurrency: number;
	readonly #maxBytes: number;
	readonly #timeoutMs: number;
	readonly #idleTimeoutMs: number;
	readonly #maxAttempts: number;
	readonly #allowPrivateAddresses: boolean;
	readonly #userAgent: string | undefined;

	constructor(options: DownloadServiceOptions) {
		this.#root = path.resolve(options.root);
		this.#fetcher = options.fetcher;
		this.#manifest = options.manifest;
		this.#concurrency = clampInteger(options.concurrency ?? DEFAULT_CONCURRENCY, 1, 8);
		this.#maxBytes = clampInteger(options.maxBytes ?? DEFAULT_MAX_BYTES, 1024, 2_147_483_648);
		this.#timeoutMs = clampInteger(options.timeoutMs ?? DEFAULT_TIMEOUT_MS, 1000, 600_000);
		this.#idleTimeoutMs = clampInteger(options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS, 1000, 600_000);
		this.#maxAttempts = clampInteger(options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS, 1, 5);
		this.#allowPrivateAddresses = options.allowPrivateAddresses === true;
		this.#userAgent = options.userAgent;
	}

	get root(): string {
		return this.#root;
	}

	async plan(input: DownloadPlanInput): Promise<DownloadPlan> {
		if (input.items.length === 0) {
			throw new DownloadRequestError("Select at least one PDF candidate");
		}
		if (input.items.length > MAX_PLAN_ITEMS) {
			throw new DownloadRequestError(`Select at most ${MAX_PLAN_ITEMS} candidates`);
		}
		const subdir = normalizeSubdirectory(input.subdir);
		const conflict: DownloadConflictPolicy = input.conflict ?? "rename";
		const force = input.force === true;

		await mkdir(this.#root, { recursive: true });
		await this.#manifest.load();
		const byUrl = new Map<string, ManifestEntry>();
		for (const entry of this.#manifest.entries()) {
			byUrl.set(normalizeUrlKey(entry.url), entry);
			byUrl.set(normalizeUrlKey(entry.finalUrl), entry);
		}

		const usedPaths = new Set<string>();
		const firstPathByUrl = new Map<string, string>();
		const items: DownloadPlanItem[] = [];

		for (const candidate of input.items) {
			const urlKey = normalizeUrlKey(candidate.url);
			const folder = subdir;
			const filename = buildPdfFilename({
				paperKey: candidate.paperKey,
				title: candidate.title,
				authors: candidate.authors,
				...(candidate.year === undefined ? {} : { year: candidate.year }),
			});
			const initialRelative = folder.length === 0 ? filename : `${folder}/${filename}`;
			const common = {
				candidateId: candidate.candidateId,
				paperKey: candidate.paperKey,
				title: candidate.title,
				url: candidate.url,
				source: candidate.source,
				...(candidate.license === undefined ? {} : { license: candidate.license }),
				...(candidate.version === undefined ? {} : { version: candidate.version }),
			};

			const alreadySelected = firstPathByUrl.get(urlKey);
			if (alreadySelected !== undefined) {
				items.push({
					...common,
					relativePath: alreadySelected,
					action: "skip_duplicate",
					note: "the same candidate was selected more than once",
				});
				continue;
			}

			let blockedError: ReturnType<typeof toDownloadError> | undefined;
			try {
				validateTargetUrl(candidate.url, {
					allowPrivateAddresses: this.#allowPrivateAddresses,
				});
			} catch (error) {
				blockedError = toDownloadError(error);
			}
			if (blockedError !== undefined) {
				items.push({
					...common,
					relativePath: initialRelative,
					action: "blocked",
					error: blockedError,
				});
				continue;
			}

			if (!force) {
				const existing = byUrl.get(urlKey);
				if (existing !== undefined && (await this.#entryFileExists(existing))) {
					firstPathByUrl.set(urlKey, existing.path);
					items.push({
						...common,
						relativePath: existing.path,
						action: "skip_duplicate",
						note: "already downloaded",
					});
					continue;
				}
			}

			const destinationExists = await this.#pathExists(
				resolveWithinRoot(this.#root, initialRelative),
			);
			if (destinationExists && !force && conflict === "skip") {
				usedPaths.add(initialRelative.toLowerCase());
				firstPathByUrl.set(urlKey, initialRelative);
				items.push({
					...common,
					relativePath: initialRelative,
					action: "skip_conflict",
					note: "a file with this name already exists",
				});
				continue;
			}

			const relativePath = await this.#reservePath(initialRelative, usedPaths);
			firstPathByUrl.set(urlKey, relativePath);
			items.push({
				...common,
				relativePath,
				action: "download",
				...(relativePath === initialRelative
					? {}
					: { note: "renamed to avoid an existing file or another selection" }),
			});
		}

		return {
			id: randomUUID(),
			root: this.#root,
			subdir,
			conflict,
			force,
			items,
			createdAt: Date.now(),
		};
	}

	async execute(plan: DownloadPlan, options: ExecuteOptions = {}): Promise<DownloadExecution> {
		if (path.resolve(plan.root) !== this.#root) {
			throw new DownloadRequestError("The plan belongs to another download root");
		}
		await mkdir(this.#root, { recursive: true });
		await cleanupStaleParts(this.#root);
		await this.#manifest.load();

		const results: DownloadResult[] = new Array(plan.items.length);
		const lock = new KeyedLock();
		let nextIndex = 0;
		const worker = async (): Promise<void> => {
			for (;;) {
				const index = nextIndex;
				nextIndex += 1;
				const item = plan.items[index];
				if (item === undefined) return;
				results[index] = await this.#executeItem(plan, item, options, lock);
			}
		};
		const workerCount = Math.max(1, Math.min(this.#concurrency, plan.items.length));
		await Promise.all(Array.from({ length: workerCount }, worker));

		const summary = summarizeResults(results);
		options.onEvent?.({ type: "summary", summary });
		return { results, summary };
	}

	async #executeItem(
		plan: DownloadPlan,
		item: DownloadPlanItem,
		options: ExecuteOptions,
		lock: KeyedLock,
	): Promise<DownloadResult> {
		const emit = options.onEvent;
		const base = {
			candidateId: item.candidateId,
			paperKey: item.paperKey,
			title: item.title,
		};
		const done = (result: DownloadResult): DownloadResult => {
			emit?.({ type: "item_done", result });
			return result;
		};

		if (isAborted(options.signal)) {
			return done({ ...base, status: "canceled", warnings: [] });
		}
		if (item.action === "blocked") {
			return done({
				...base,
				status: "failed",
				error: item.error ?? {
					code: "blocked_url",
					message: "This candidate cannot be downloaded",
					retryable: false,
				},
				warnings: [],
			});
		}
		if (item.action === "skip_duplicate" || item.action === "skip_conflict") {
			const stillExists = await this.#fileExists(
				resolveWithinRoot(this.#root, item.relativePath),
			);
			if (stillExists) {
				emit?.({
					type: "item_start",
					candidateId: item.candidateId,
					title: item.title,
					relativePath: item.relativePath,
				});
				return done({
					...base,
					status: item.action === "skip_duplicate" ? "skipped_duplicate" : "skipped_conflict",
					relativePath: item.relativePath,
					warnings: [],
				});
			}
			// The file vanished after planning. Fall through and download it.
		}

		emit?.({
			type: "item_start",
			candidateId: item.candidateId,
			title: item.title,
			relativePath: item.relativePath,
		});

		let tempPath: string | undefined;
		try {
			if (!plan.force) {
				const existing = await this.#findExistingByUrl(item.url);
				if (existing !== undefined) {
					return done({
						...base,
						status: "skipped_duplicate",
						relativePath: existing.path,
						duplicateOf: existing.path,
						warnings: [],
					});
				}
			}

			const host = new URL(item.url).hostname;
			let lastProgress = 0;
			const downloaded = await lock.run(host, () =>
				downloadWithRetry(
					this.#fetcher,
					{
						url: item.url,
						directory: this.#root,
						maxBytes: this.#maxBytes,
						timeoutMs: this.#timeoutMs,
						idleTimeoutMs: this.#idleTimeoutMs,
						...(options.signal === undefined ? {} : { signal: options.signal }),
						...(this.#allowPrivateAddresses ? { allowPrivateAddresses: true } : {}),
						...(this.#userAgent === undefined ? {} : { userAgent: this.#userAgent }),
						onProgress: (bytes, total) => {
							const now = Date.now();
							if (now - lastProgress < 100 && bytes !== total) return;
							lastProgress = now;
							emit?.({
								type: "item_progress",
								candidateId: item.candidateId,
								bytes,
								...(total === undefined ? {} : { total }),
							});
						},
					},
					{
						maxAttempts: this.#maxAttempts,
						...(options.signal === undefined ? {} : { signal: options.signal }),
					},
				),
			);
			tempPath = downloaded.tempPath;

			const warnings: string[] = [];
			if (!plan.force) {
				const sameHash = await this.#findExistingByHash(downloaded.sha256);
				if (sameHash !== undefined) {
					if (sameHash.paperKey === item.paperKey) {
						await unlink(downloaded.tempPath).catch(() => {});
						tempPath = undefined;
						return done({
							...base,
							status: "skipped_duplicate",
							relativePath: sameHash.path,
							duplicateOf: sameHash.path,
							bytes: downloaded.bytes,
							sha256: downloaded.sha256,
							warnings,
						});
					}
					warnings.push("duplicate_content_other_paper");
				}
			}

			const placed = await this.#place(plan, item, downloaded.tempPath);
			if (placed.status === "skipped_conflict") {
				await unlink(downloaded.tempPath).catch(() => {});
				tempPath = undefined;
				return done({
					...base,
					status: "skipped_conflict",
					relativePath: placed.relativePath,
					warnings,
				});
			}

			// finalizeDownload removed the temp file on success.
			tempPath = undefined;

			try {
				await this.#manifest.append({
					paperKey: item.paperKey,
					title: item.title,
					url: item.url,
					finalUrl: downloaded.finalUrl,
					sha256: downloaded.sha256,
					bytes: downloaded.bytes,
					...(item.license === undefined ? {} : { license: item.license }),
					path: placed.relativePath,
					downloadedAt: new Date().toISOString(),
				});
			} catch (error) {
				warnings.push(
					`manifest_write_failed: ${error instanceof Error ? error.message : String(error)}`,
				);
			}

			return done({
				...base,
				status: "downloaded",
				relativePath: placed.relativePath,
				bytes: downloaded.bytes,
				sha256: downloaded.sha256,
				warnings,
			});
		} catch (error) {
			if (tempPath !== undefined) await unlink(tempPath).catch(() => {});
			const failure = asDownloadFailure(error);
			if (failure.code === "canceled" || isAborted(options.signal)) {
				return done({ ...base, status: "canceled", warnings: [] });
			}
			return done({
				...base,
				status: "failed",
				error: toDownloadError(failure),
				warnings: [],
			});
		}
	}

	async #place(
		plan: DownloadPlan,
		item: DownloadPlanItem,
		tempPath: string,
	): Promise<{ readonly status: "downloaded" | "skipped_conflict"; readonly relativePath: string }> {
		const policy: DownloadConflictPolicy = plan.force ? "rename" : plan.conflict;
		const initialDestination = resolveWithinRoot(this.#root, item.relativePath);
		const directory = path.dirname(initialDestination);
		await mkdir(directory, { recursive: true });
		// Lexical containment is not enough: a subdirectory can be a symlink or junction that
		// points outside the root. Resolve the real directory before writing.
		await this.#assertInsideRoot(initialDestination);
		for (let attempt = 0; attempt < MAX_CONFLICT_ATTEMPTS; attempt += 1) {
			const relativePath =
				attempt === 0 ? item.relativePath : withPathSuffix(item.relativePath, attempt + 1);
			const destination = resolveWithinRoot(this.#root, relativePath);
			if (await this.#pathExists(destination)) {
				if (policy === "skip") return { status: "skipped_conflict", relativePath };
				continue;
			}
			try {
				await finalizeDownload(tempPath, destination);
				return { status: "downloaded", relativePath };
			} catch (error) {
				const failure = asDownloadFailure(error);
				if (failure.code === "file_exists") {
					if (policy === "skip") return { status: "skipped_conflict", relativePath };
					continue;
				}
				throw failure;
			}
		}
		throw new DownloadFailure("file_exists", "Could not find an available destination filename");
	}

	async #assertInsideRoot(destination: string): Promise<void> {
		let realRoot: string;
		let realDirectory: string;
		try {
			realRoot = await realpath(this.#root);
			realDirectory = await realpath(path.dirname(destination));
		} catch {
			throw new DownloadFailure(
				"invalid_destination",
				"The destination directory is not accessible",
			);
		}
		const relative = path.relative(realRoot, realDirectory);
		if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
			throw new DownloadFailure(
				"invalid_destination",
				"The destination escapes the download root through a link",
			);
		}
	}

	async #reservePath(initialRelative: string, usedPaths: Set<string>): Promise<string> {
		for (let attempt = 0; attempt < MAX_CONFLICT_ATTEMPTS; attempt += 1) {
			const relativePath =
				attempt === 0 ? initialRelative : withPathSuffix(initialRelative, attempt + 1);
			const key = relativePath.toLowerCase();
			if (usedPaths.has(key)) continue;
			if (await this.#pathExists(resolveWithinRoot(this.#root, relativePath))) continue;
			usedPaths.add(key);
			return relativePath;
		}
		throw new DownloadFailure("file_exists", "Could not find an available destination filename");
	}

	async #findExistingByUrl(url: string): Promise<ManifestEntry | undefined> {
		const key = normalizeUrlKey(url);
		for (const entry of this.#manifest.entries()) {
			if (
				(normalizeUrlKey(entry.url) === key || normalizeUrlKey(entry.finalUrl) === key) &&
				(await this.#entryFileExists(entry))
			) {
				return entry;
			}
		}
		return undefined;
	}

	async #findExistingByHash(sha256: string): Promise<ManifestEntry | undefined> {
		for (const entry of this.#manifest.entries()) {
			if (entry.sha256 === sha256 && (await this.#entryFileExists(entry))) {
				return entry;
			}
		}
		return undefined;
	}

	async #entryFileExists(entry: ManifestEntry): Promise<boolean> {
		try {
			return await this.#fileExists(fromPosixRelative(this.#root, entry.path));
		} catch {
			return false;
		}
	}

	async #fileExists(absolutePath: string): Promise<boolean> {
		try {
			const stats = await stat(absolutePath);
			return stats.isFile();
		} catch {
			return false;
		}
	}

	async #pathExists(absolutePath: string): Promise<boolean> {
		try {
			await stat(absolutePath);
			return true;
		} catch {
			return false;
		}
	}
}

class KeyedLock {
	readonly #tails = new Map<string, Promise<void>>();

	async run<T>(key: string, task: () => Promise<T>): Promise<T> {
		const previous = this.#tails.get(key) ?? Promise.resolve();
		let release: () => void = () => {};
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const tail = previous.then(() => gate);
		this.#tails.set(key, tail);
		await previous;
		try {
			return await task();
		} finally {
			release();
			if (this.#tails.get(key) === tail) this.#tails.delete(key);
		}
	}
}

function withPathSuffix(relativePath: string, attempt: number): string {
	const folder = path.posix.dirname(relativePath);
	const filename = path.posix.basename(relativePath);
	const suffixed = withConflictSuffix(filename, attempt);
	return folder === "." ? suffixed : `${folder}/${suffixed}`;
}

function isAborted(signal: AbortSignal | undefined): boolean {
	return signal?.aborted === true;
}

function clampInteger(value: number, min: number, max: number): number {
	if (!Number.isFinite(value)) return min;
	return Math.min(max, Math.max(min, Math.trunc(value)));
}
