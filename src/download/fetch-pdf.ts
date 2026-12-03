// Streaming PDF download over node:http/https. Redirects are followed manually and revalidated,
// bodies are bounded and hashed, and the result is left in a temp file for the service to place.

import { createHash, randomUUID } from "node:crypto";
import { open, statfs, unlink } from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";
import http from "node:http";
import type { IncomingMessage } from "node:http";
import https from "node:https";
import path from "node:path";
import type { DownloadedTempFile, PdfDownloadRequest, PdfFetcher } from "./fetcher.ts";
import { DownloadFailure, asDownloadFailure, canceledFailure } from "./errors.ts";
import {
	createPinnedLookup,
	validateTargetUrl,
	type UrlGuardOptions,
} from "./url-guard.ts";

const MAX_REDIRECTS = 5;
const DEFAULT_IDLE_TIMEOUT_MS = 15_000;
const MAX_RETRY_AFTER_MS = 30_000;
const MIN_FREE_BYTES = 1024 * 1024;
const PDF_HEADER_WINDOW = 1024;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const DEFAULT_USER_AGENT = "academic-research-agent/0.1.0";

export class NodePdfFetcher implements PdfFetcher {
	readonly #userAgent: string;

	constructor(options: { readonly userAgent?: string } = {}) {
		this.#userAgent = options.userAgent ?? DEFAULT_USER_AGENT;
	}

	async download(request: PdfDownloadRequest): Promise<DownloadedTempFile> {
		if (isAborted(request.signal)) throw canceledFailure();
		const guard: UrlGuardOptions = { allowPrivateAddresses: request.allowPrivateAddresses === true };
		let current = validateTargetUrl(request.url, guard);
		const deadline = Date.now() + request.timeoutMs;

		for (let hop = 0; ; hop += 1) {
			if (isAborted(request.signal)) throw canceledFailure();
			if (Date.now() >= deadline) throw deadlineFailure(request.timeoutMs);
			const response = await openResponse(current, request, guard, deadline);
			const status = response.statusCode ?? 0;

			if (REDIRECT_STATUSES.has(status)) {
				const location = headerValue(response.headers.location);
				drain(response);
				if (location === undefined) {
					throw new DownloadFailure("redirect_invalid", `HTTP ${status} redirect has no Location`);
				}
				if (hop >= MAX_REDIRECTS) {
					throw new DownloadFailure("redirect_invalid", `More than ${MAX_REDIRECTS} redirects`);
				}
				let next: URL;
				try {
					next = new URL(location, current);
				} catch {
					throw new DownloadFailure("redirect_invalid", `Invalid redirect target: ${location}`);
				}
				if (current.protocol === "https:" && next.protocol === "http:") {
					throw new DownloadFailure("redirect_invalid", "Refusing an https-to-http redirect");
				}
				current = validateTargetUrl(next.toString(), guard);
				continue;
			}

			if (status === 206) {
				drain(response);
				throw new DownloadFailure(
					"http_error",
					"Unexpected partial response (HTTP 206) to a non-range request",
					{ status },
				);
			}

			if (status < 200 || status >= 300) {
				const retryAfterMs = parseRetryAfter(headerValue(response.headers["retry-after"]));
				drain(response);
				throw mapStatus(status, retryAfterMs);
			}

			return await streamToTemp(response, current.toString(), request, deadline);
		}
	}
}

/** Retry only failures marked retryable; honor Retry-After up to the cap. */
export interface RetryOptions {
	readonly maxAttempts?: number;
	readonly signal?: AbortSignal;
	readonly onRetry?: (info: {
		readonly attempt: number;
		readonly delayMs: number;
		readonly failure: DownloadFailure;
	}) => void;
	readonly random?: () => number;
}

export async function downloadWithRetry(
	fetcher: PdfFetcher,
	request: PdfDownloadRequest,
	options: RetryOptions = {},
): Promise<DownloadedTempFile> {
	const maxAttempts = Math.max(1, options.maxAttempts ?? 2);
	for (let attempt = 1; ; attempt += 1) {
		if (isAborted(options.signal) || isAborted(request.signal)) {
			throw canceledFailure();
		}
		try {
			return await fetcher.download(request);
		} catch (error) {
			const failure = asDownloadFailure(error);
			if (isAborted(options.signal) || isAborted(request.signal)) {
				throw canceledFailure();
			}
			if (!failure.retryable || attempt >= maxAttempts) throw failure;
			if (failure.retryAfterMs !== undefined && failure.retryAfterMs > MAX_RETRY_AFTER_MS) {
				throw failure;
			}
			const delayMs =
				failure.retryAfterMs === undefined
					? backoffDelay(attempt, options.random)
					: Math.min(failure.retryAfterMs, MAX_RETRY_AFTER_MS);
			options.onRetry?.({ attempt, delayMs, failure });
			await sleepAbortable(delayMs, options.signal ?? request.signal);
		}
	}
}

function openResponse(
	url: URL,
	request: PdfDownloadRequest,
	guard: UrlGuardOptions,
	deadline: number,
): Promise<IncomingMessage> {
	const remaining = Math.max(1, deadline - Date.now());
	return new Promise((resolve, reject) => {
		if (isAborted(request.signal)) {
			reject(canceledFailure());
			return;
		}
		const transport = url.protocol === "https:" ? https : http;
		const lookup = createPinnedLookup(guard);
		const headers: Record<string, string> = {
			accept: "application/pdf,application/octet-stream;q=0.9,*/*;q=0.5",
			"accept-encoding": "identity",
			"user-agent": request.userAgent ?? DEFAULT_USER_AGENT,
		};
		let settled = false;
		let response: IncomingMessage | undefined;
		let timer: NodeJS.Timeout | undefined;
		let req: http.ClientRequest | undefined;

		function cleanup(): void {
			if (timer !== undefined) clearTimeout(timer);
			request.signal?.removeEventListener("abort", onAbort);
		}

		function finish(failure: DownloadFailure): void {
			if (settled) {
				response?.destroy();
				return;
			}
			settled = true;
			cleanup();
			req?.destroy();
			response?.destroy();
			reject(failure);
		}

		function onAbort(): void {
			finish(canceledFailure());
		}

		timer = setTimeout(
			() => finish(deadlineFailure(request.timeoutMs)),
			remaining,
		);
		request.signal?.addEventListener("abort", onAbort, { once: true });

		req = transport.request(url, {
			method: "GET",
			headers,
			lookup,
			...(request.signal === undefined ? {} : { signal: request.signal }),
		});
		req.setTimeout(request.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS, () => {
			finish(
				new DownloadFailure("network", "Download stalled while waiting for a response", {
					retryable: true,
				}),
			);
		});
		req.once("error", (error: unknown) => {
			if (settled) return;
			finish(isAborted(request.signal) ? canceledFailure() : mapRequestError(error));
		});
		req.once("response", (incoming) => {
			if (settled) {
				incoming.destroy();
				return;
			}
			settled = true;
			cleanup();
			response = incoming;
			resolve(incoming);
		});
		req.end();
	});
}

async function streamToTemp(
	response: IncomingMessage,
	finalUrl: string,
	request: PdfDownloadRequest,
	deadline: number,
): Promise<DownloadedTempFile> {
	const declared = parseContentLength(headerValue(response.headers["content-length"]));
	if (declared !== undefined && declared > request.maxBytes) {
		response.destroy();
		throw new DownloadFailure(
			"too_large",
			`Content-Length ${declared} exceeds the limit of ${request.maxBytes} bytes`,
		);
	}
	if (declared !== undefined) await ensureFreeSpace(request.directory, declared);

	const tempPath = path.join(request.directory, `.download-${randomUUID()}.part`);
	let handle: FileHandle | undefined;
	try {
		handle = await open(tempPath, "wx", 0o600);
	} catch (error) {
		throw mapFileError(error);
	}

	const hash = createHash("sha256");
	let bytes = 0;
	const headerChunks: Buffer[] = [];
	let headerBytes = 0;
	let bodyFailure: DownloadFailure | undefined;
	let totalTimer: NodeJS.Timeout | undefined;

	const failBody = (failure: DownloadFailure): void => {
		if (bodyFailure !== undefined) return;
		bodyFailure = failure;
		response.destroy(failure);
	};
	const onAbort = (): void => failBody(canceledFailure());

	try {
		totalTimer = setTimeout(
			() => failBody(deadlineFailure(request.timeoutMs)),
			Math.max(1, deadline - Date.now()),
		);
		request.signal?.addEventListener("abort", onAbort, { once: true });
		response.setTimeout(request.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS, () => {
			failBody(
				new DownloadFailure("network", "Download stalled while receiving data", {
					retryable: true,
				}),
			);
		});

		for await (const chunk of response) {
			if (bodyFailure !== undefined) throw bodyFailure;
			const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
			bytes += buffer.length;
			if (bytes > request.maxBytes) {
				throw new DownloadFailure(
					"too_large",
					`Download exceeded the limit of ${request.maxBytes} bytes`,
				);
			}
			if (headerBytes < PDF_HEADER_WINDOW) {
				const slice = buffer.subarray(0, PDF_HEADER_WINDOW - headerBytes);
				headerChunks.push(Buffer.from(slice));
				headerBytes += slice.length;
			}
			hash.update(buffer);
			await handle.write(buffer);
			request.onProgress?.(bytes, declared);
		}

		if (bodyFailure !== undefined) throw bodyFailure;
		if (isAborted(request.signal)) throw canceledFailure();
		if (response.complete === false) throw prematureClose();
		if (bytes === 0) {
			throw new DownloadFailure("content_incomplete", "The server returned an empty body", {
				retryable: true,
			});
		}
		if (declared !== undefined && bytes < declared) throw prematureClose();
		if (!containsPdfHeader(headerChunks)) {
			throw new DownloadFailure(
				"not_a_pdf",
				"The response does not look like a PDF (missing %PDF- header)",
			);
		}
		await handle.sync();
		await handle.close();
		handle = undefined;
		const contentType = headerValue(response.headers["content-type"]);
		return {
			tempPath,
			bytes,
			sha256: hash.digest("hex"),
			finalUrl,
			...(contentType === undefined ? {} : { contentType }),
		};
	} catch (error) {
		if (bodyFailure !== undefined) throw bodyFailure;
		if (isAborted(request.signal)) throw canceledFailure();
		if (error instanceof DownloadFailure) throw error;
		throw mapBodyError(error);
	} finally {
		if (totalTimer !== undefined) clearTimeout(totalTimer);
		request.signal?.removeEventListener("abort", onAbort);
		if (response.socket) response.setTimeout(0);
		if (handle !== undefined) {
			await handle.close().catch(() => {});
			await unlink(tempPath).catch(() => {});
		}
	}
}

async function ensureFreeSpace(directory: string, expectedBytes: number): Promise<void> {
	try {
		const stats = await statfs(directory);
		const free = Number(stats.bavail) * Number(stats.bsize);
		if (Number.isFinite(free) && free < expectedBytes + MIN_FREE_BYTES) {
			throw new DownloadFailure(
				"insufficient_space",
				`Not enough free space in ${directory} for ${expectedBytes} bytes`,
			);
		}
	} catch (error) {
		if (error instanceof DownloadFailure) throw error;
		// statfs is advisory; unsupported filesystems should not block a download.
	}
}

function containsPdfHeader(chunks: readonly Buffer[]): boolean {
	const header = Buffer.concat(chunks);
	return header.indexOf(Buffer.from("%PDF-")) >= 0;
}

function parseContentLength(value: string | undefined): number | undefined {
	if (value === undefined) return undefined;
	const parsed = Number(value);
	if (!Number.isInteger(parsed) || parsed < 0) return undefined;
	return parsed;
}

function parseRetryAfter(value: string | undefined): number | undefined {
	if (value === undefined) return undefined;
	const seconds = Number(value);
	if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
	const date = Date.parse(value);
	if (Number.isNaN(date)) return undefined;
	return Math.max(0, date - Date.now());
}

function headerValue(value: string | string[] | undefined): string | undefined {
	if (Array.isArray(value)) return value[0];
	return value;
}

function drain(response: IncomingMessage): void {
	response.resume();
}

function mapStatus(status: number, retryAfterMs: number | undefined): DownloadFailure {
	if (status === 429) {
		return new DownloadFailure("rate_limited", "The server rate limited the download (HTTP 429)", {
			retryable: true,
			status,
			...(retryAfterMs === undefined ? {} : { retryAfterMs }),
		});
	}
	if (status === 401 || status === 403) {
		return new DownloadFailure(
			"unauthorized",
			`The server refused the download (HTTP ${status})`,
			{ status },
		);
	}
	if (status === 404 || status === 410) {
		return new DownloadFailure("not_found", `The PDF was not found (HTTP ${status})`, { status });
	}
	if (status === 408 || status === 425 || status >= 500) {
		return new DownloadFailure("network", `The server is unavailable (HTTP ${status})`, {
			retryable: true,
			status,
		});
	}
	return new DownloadFailure("http_error", `Unexpected HTTP ${status}`, { status });
}

function mapRequestError(error: unknown): DownloadFailure {
	if (error instanceof DownloadFailure) return error;
	const record = error as NodeJS.ErrnoException & { cause?: unknown };
	if (record.code === "EBLOCKEDADDRESS") {
		return record.cause instanceof DownloadFailure
			? record.cause
			: new DownloadFailure("blocked_url", record.message);
	}
	const code = record.code;
	if (
		code === "ENOTFOUND" ||
		code === "EAI_AGAIN" ||
		code === "ECONNREFUSED" ||
		code === "ECONNRESET" ||
		code === "ETIMEDOUT" ||
		code === "EPIPE" ||
		code === "ENETUNREACH" ||
		code === "EHOSTUNREACH"
	) {
		return new DownloadFailure("network", record.message, { retryable: true });
	}
	return asDownloadFailure(error);
}

function mapBodyError(error: unknown): DownloadFailure {
	const record = error as NodeJS.ErrnoException;
	const code = record.code;
	if (code === "ENOSPC") {
		return new DownloadFailure("insufficient_space", "The disk is full");
	}
	if (code === "EACCES" || code === "EPERM") {
		return new DownloadFailure("permission", "The download directory is not writable");
	}
	if (code === "ERR_STREAM_PREMATURE_CLOSE" || code === "ECONNRESET") {
		return prematureClose();
	}
	return asDownloadFailure(error);
}

function mapFileError(error: unknown): DownloadFailure {
	const code = (error as NodeJS.ErrnoException).code;
	if (code === "ENOSPC") return new DownloadFailure("insufficient_space", "The disk is full");
	if (code === "EACCES" || code === "EPERM" || code === "EROFS") {
		return new DownloadFailure("permission", "The download directory is not writable");
	}
	if (code === "ENOENT") {
		return new DownloadFailure("invalid_destination", "The download directory does not exist");
	}
	if (code === "EBUSY") {
		return new DownloadFailure("file_locked", "The destination file is locked");
	}
	return asDownloadFailure(error);
}

function prematureClose(): DownloadFailure {
	return new DownloadFailure(
		"content_incomplete",
		"The connection closed before the whole PDF was received",
		{ retryable: true },
	);
}

function deadlineFailure(timeoutMs: number): DownloadFailure {
	return new DownloadFailure("network", `Download timed out after ${timeoutMs} ms`, {
		retryable: true,
	});
}

function backoffDelay(attempt: number, random: (() => number) | undefined): number {
	const base = Math.min(250 * 2 ** (attempt - 1), MAX_RETRY_AFTER_MS);
	const jitter = 0.75 + (random ?? Math.random)() * 0.5;
	return Math.round(base * jitter);
}

function isAborted(signal: AbortSignal | undefined): boolean {
	return signal?.aborted === true;
}

function sleepAbortable(ms: number, signal: AbortSignal | undefined): Promise<void> {
	return new Promise((resolve, reject) => {
		if (isAborted(signal)) {
			reject(canceledFailure());
			return;
		}
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		function onAbort(): void {
			clearTimeout(timer);
			reject(canceledFailure());
		}
		signal?.addEventListener("abort", onAbort, { once: true });
	});
}
