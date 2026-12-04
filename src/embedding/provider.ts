// Embedding port. The model key is canonical so the same logical configuration always maps to the
// same stored vectors, regardless of URL spelling.

export type EmbeddingErrorCode =
	| "invalid_endpoint"
	| "embedding_unauthorized"
	| "embedding_rate_limited"
	| "embedding_unavailable"
	| "embedding_invalid_response"
	| "embedding_dimension_mismatch"
	| "embedding_not_configured"
	| "canceled";

export interface EmbeddingErrorOptions {
	readonly retryable?: boolean;
	readonly status?: number;
	readonly retryAfterMs?: number;
	readonly cause?: unknown;
}

export class EmbeddingError extends Error {
	readonly code: EmbeddingErrorCode;
	readonly retryable: boolean;
	readonly status: number | undefined;
	readonly retryAfterMs: number | undefined;

	constructor(code: EmbeddingErrorCode, message: string, options: EmbeddingErrorOptions = {}) {
		super(message, options.cause === undefined ? undefined : { cause: options.cause });
		this.name = "EmbeddingError";
		this.code = code;
		this.retryable = options.retryable === true;
		this.status = options.status;
		this.retryAfterMs = options.retryAfterMs;
	}
}

export interface EmbeddingOptions {
	readonly signal?: AbortSignal;
}

export interface EmbeddingProvider {
	readonly id: string;
	readonly model: string;
	/** Canonical identity stored on every vector row. */
	readonly modelKey: string;
	readonly dimensions?: number;
	embed(texts: readonly string[], options?: EmbeddingOptions): Promise<Float32Array[]>;
}

export const EMBEDDING_MODEL_KEY_VERSION = "v1";

/**
 * Normalize an OpenAI-compatible base URL: lower-case host, drop default ports, query, fragment
 * and trailing slashes. `https://API.OpenAI.com:443/v1/` and `https://api.openai.com/v1` collapse
 * to the same key.
 */
export function normalizeEmbeddingEndpoint(raw: string): string {
	const trimmed = raw.trim();
	let url: URL;
	try {
		url = new URL(trimmed);
	} catch {
		throw new EmbeddingError("invalid_endpoint", `Not a valid embedding endpoint: ${trimmed}`);
	}
	if (url.protocol !== "http:" && url.protocol !== "https:") {
		throw new EmbeddingError(
			"invalid_endpoint",
			`Embedding endpoint must use http or https: ${trimmed}`,
		);
	}
	if (url.username.length > 0 || url.password.length > 0) {
		throw new EmbeddingError("invalid_endpoint", "Embedding endpoint must not contain credentials");
	}
	const pathname = url.pathname.replace(/\/+$/, "");
	return `${url.protocol}//${url.host}${pathname}`;
}

export interface EmbeddingModelKeyInput {
	readonly endpoint: string;
	readonly model: string;
	readonly dimensions?: number;
}

export function embeddingModelKey(input: EmbeddingModelKeyInput): string {
	const endpoint = normalizeEmbeddingEndpoint(input.endpoint);
	const model = input.model.trim();
	if (model.length === 0) {
		throw new EmbeddingError("invalid_endpoint", "Embedding model must not be empty");
	}
	const dimensions = input.dimensions === undefined ? "auto" : String(input.dimensions);
	return `openai-compatible:${EMBEDDING_MODEL_KEY_VERSION}:${endpoint}:${model}@${dimensions}`;
}

/** Unit-length copy of a vector; callers store normalized vectors so cosine is a dot product. */
export function normalizeVector(vector: Float32Array): Float32Array {
	let sum = 0;
	for (const value of vector) sum += value * value;
	const norm = Math.sqrt(sum);
	if (!Number.isFinite(norm) || norm === 0) {
		throw new EmbeddingError(
			"embedding_invalid_response",
			"The embedding provider returned a zero-length vector",
		);
	}
	const result = new Float32Array(vector.length);
	for (let index = 0; index < vector.length; index += 1) {
		result[index] = (vector[index] ?? 0) / norm;
	}
	return result;
}
