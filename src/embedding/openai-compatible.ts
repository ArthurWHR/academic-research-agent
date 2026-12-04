// OpenAI-compatible /embeddings adapter. Uses the global fetch (so the proxy configured for the
// CLI applies), retries transient failures and validates every returned vector.

import {
	EmbeddingError,
	embeddingModelKey,
	normalizeEmbeddingEndpoint,
	type EmbeddingOptions,
	type EmbeddingProvider,
} from "./provider.ts";

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_ATTEMPTS = 3;
const MAX_RETRY_DELAY_MS = 30_000;
const BASE_RETRY_DELAY_MS = 250;
const ERROR_BODY_LIMIT = 4_096;

export interface OpenAICompatibleEmbeddingOptions {
	readonly baseUrl: string;
	readonly model: string;
	readonly apiKey?: string;
	readonly dimensions?: number;
	readonly timeoutMs?: number;
	readonly maxAttempts?: number;
	/** Test seam. Defaults to the global fetch. */
	readonly fetch?: typeof fetch;
}

export class OpenAICompatibleEmbeddingProvider implements EmbeddingProvider {
	readonly id = "openai-compatible";
	readonly model: string;
	readonly modelKey: string;
	readonly dimensions: number | undefined;
	readonly #endpoint: string;
	readonly #apiKey: string | undefined;
	readonly #timeoutMs: number;
	readonly #maxAttempts: number;
	readonly #fetch: typeof fetch;

	constructor(options: OpenAICompatibleEmbeddingOptions) {
		const normalized = normalizeEmbeddingEndpoint(options.baseUrl);
		this.model = options.model.trim();
		if (this.model.length === 0) {
			throw new EmbeddingError("invalid_endpoint", "Embedding model must not be empty");
		}
		this.dimensions = options.dimensions;
		this.modelKey = embeddingModelKey({
			endpoint: options.baseUrl,
			model: this.model,
			...(options.dimensions === undefined ? {} : { dimensions: options.dimensions }),
		});
		this.#endpoint = `${normalized}/embeddings`;
		this.#apiKey =
			options.apiKey === undefined || options.apiKey.trim().length === 0
				? undefined
				: options.apiKey.trim();
		this.#timeoutMs = positiveInteger(options.timeoutMs, DEFAULT_TIMEOUT_MS);
		this.#maxAttempts = positiveInteger(options.maxAttempts, DEFAULT_MAX_ATTEMPTS);
		this.#fetch = options.fetch ?? globalThis.fetch;
	}

	async embed(
		texts: readonly string[],
		options: EmbeddingOptions = {},
	): Promise<Float32Array[]> {
		if (texts.length === 0) return [];
		for (const text of texts) {
			if (typeof text !== "string" || text.trim().length === 0) {
				throw new EmbeddingError(
					"embedding_invalid_response",
					"Embedding input must contain non-empty text",
				);
			}
		}
		for (let attempt = 1; ; attempt += 1) {
			if (options.signal?.aborted) throw canceledFailure();
			try {
				return await this.#request(texts, options.signal);
			} catch (error) {
				const failure = asEmbeddingError(error, options.signal);
				if (!failure.retryable || attempt >= this.#maxAttempts) throw failure;
				const delayMs =
					failure.retryAfterMs === undefined
						? backoffDelay(attempt)
						: Math.min(failure.retryAfterMs, MAX_RETRY_DELAY_MS);
				await sleepAbortable(delayMs, options.signal);
			}
		}
	}

	async #request(texts: readonly string[], signal: AbortSignal | undefined): Promise<Float32Array[]> {
		const controller = new AbortController();
		let timedOut = false;
		const onAbort = (): void => controller.abort();
		signal?.addEventListener("abort", onAbort, { once: true });
		const timer = setTimeout(() => {
			timedOut = true;
			controller.abort();
		}, this.#timeoutMs);
		try {
			const headers: Record<string, string> = {
				"content-type": "application/json",
				accept: "application/json",
			};
			if (this.#apiKey !== undefined) headers.authorization = `Bearer ${this.#apiKey}`;
			const response = await this.#fetch(this.#endpoint, {
				method: "POST",
				headers,
				body: JSON.stringify({ model: this.model, input: [...texts] }),
				signal: controller.signal,
			});
			const body = await response.text();
			if (!response.ok) {
				throw httpFailure(response.status, body, response.headers.get("retry-after"));
			}
			let payload: unknown;
			try {
				payload = body.length === 0 ? undefined : JSON.parse(body);
			} catch {
				throw new EmbeddingError(
					"embedding_invalid_response",
					"The embedding provider returned invalid JSON",
				);
			}
			return parseEmbeddings(payload, texts.length, this.dimensions);
		} catch (error) {
			if (timedOut) {
				throw new EmbeddingError(
					"embedding_unavailable",
					`Embedding request timed out after ${this.#timeoutMs} ms`,
					{ retryable: true, cause: error },
				);
			}
			if (signal?.aborted) throw canceledFailure();
			throw error;
		} finally {
			clearTimeout(timer);
			signal?.removeEventListener("abort", onAbort);
		}
	}
}

function parseEmbeddings(
	payload: unknown,
	expected: number,
	dimensions: number | undefined,
): Float32Array[] {
	if (typeof payload !== "object" || payload === null) {
		throw invalidResponse("The embedding response is not an object");
	}
	const data = (payload as { data?: unknown }).data;
	if (!Array.isArray(data) || data.length !== expected) {
		throw invalidResponse(
			`The embedding response has ${Array.isArray(data) ? data.length : 0} vectors, expected ${expected}`,
		);
	}
	const entries: Array<{ readonly index: number; readonly vector: Float32Array }> = [];
	for (let position = 0; position < data.length; position += 1) {
		const entry = data[position] as { index?: unknown; embedding?: unknown } | undefined;
		if (typeof entry !== "object" || entry === null) {
			throw invalidResponse("The embedding response contains a non-object entry");
		}
		const index = typeof entry.index === "number" ? entry.index : position;
		const embedding = entry.embedding;
		if (!Array.isArray(embedding) || embedding.length === 0) {
			throw invalidResponse("An embedding entry has no vector");
		}
		if (dimensions !== undefined && embedding.length !== dimensions) {
			throw new EmbeddingError(
				"embedding_dimension_mismatch",
				`Expected ${dimensions} dimensions but the provider returned ${embedding.length}`,
			);
		}
		const vector = new Float32Array(embedding.length);
		for (let index = 0; index < embedding.length; index += 1) {
			const value = embedding[index];
			if (typeof value !== "number" || !Number.isFinite(value)) {
				throw invalidResponse("An embedding contains a non-numeric value");
			}
			vector[index] = value;
		}
		entries.push({ index, vector });
	}
	entries.sort((left, right) => left.index - right.index);
	for (let index = 0; index < entries.length; index += 1) {
		if (entries[index]?.index !== index) {
			throw invalidResponse("The embedding response has duplicate or missing indexes");
		}
	}
	return entries.map((entry) => entry.vector);
}

function httpFailure(status: number, body: string, retryAfter: string | null): EmbeddingError {
	const detail = errorDetail(body);
	if (status === 401 || status === 403) {
		return new EmbeddingError(
			"embedding_unauthorized",
			`The embedding provider rejected the credentials (HTTP ${status})${detail}`,
			{ status },
		);
	}
	if (status === 429) {
		return new EmbeddingError(
			"embedding_rate_limited",
			`The embedding provider rate limited the request (HTTP 429)${detail}`,
			{
				retryable: true,
				status,
				...(parseRetryAfter(retryAfter) === undefined
					? {}
					: { retryAfterMs: parseRetryAfter(retryAfter) }),
			},
		);
	}
	if (status >= 500) {
		return new EmbeddingError(
			"embedding_unavailable",
			`The embedding provider is unavailable (HTTP ${status})${detail}`,
			{ retryable: true, status },
		);
	}
	return new EmbeddingError(
		"embedding_invalid_response",
		`The embedding provider returned HTTP ${status}${detail}`,
		{ status },
	);
}

function errorDetail(body: string): string {
	const trimmed = body.trim();
	if (trimmed.length === 0) return "";
	try {
		const parsed = JSON.parse(trimmed) as { error?: { message?: unknown } | string };
		const message =
			typeof parsed.error === "string"
				? parsed.error
				: typeof parsed.error?.message === "string"
					? parsed.error.message
					: undefined;
		if (message !== undefined && message.length > 0) {
			return `: ${message.slice(0, 300)}`;
		}
	} catch {
		// Fall through to the raw body.
	}
	return `: ${trimmed.slice(0, Math.min(ERROR_BODY_LIMIT, 300))}`;
}

function parseRetryAfter(value: string | null): number | undefined {
	if (value === null) return undefined;
	const seconds = Number(value);
	if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
	const date = Date.parse(value);
	if (Number.isNaN(date)) return undefined;
	return Math.max(0, date - Date.now());
}

function asEmbeddingError(error: unknown, signal: AbortSignal | undefined): EmbeddingError {
	if (error instanceof EmbeddingError) return error;
	if (signal?.aborted) return canceledFailure();
	return new EmbeddingError(
		"embedding_unavailable",
		error instanceof Error ? error.message : String(error),
		{ retryable: true, cause: error },
	);
}

function invalidResponse(message: string): EmbeddingError {
	return new EmbeddingError("embedding_invalid_response", message);
}

function canceledFailure(): EmbeddingError {
	return new EmbeddingError("canceled", "The embedding request was canceled");
}

function backoffDelay(attempt: number): number {
	return Math.min(BASE_RETRY_DELAY_MS * 2 ** (attempt - 1), MAX_RETRY_DELAY_MS);
}

function sleepAbortable(ms: number, signal: AbortSignal | undefined): Promise<void> {
	return new Promise((resolve, reject) => {
		if (signal?.aborted) {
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

function positiveInteger(value: number | undefined, fallback: number): number {
	if (value === undefined || !Number.isFinite(value) || value <= 0) return fallback;
	return Math.trunc(value);
}
