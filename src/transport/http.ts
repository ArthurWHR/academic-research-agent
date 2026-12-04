// A small HTTP client: injectable fetch, timeouts, bounded bodies, and retries for 429/5xx. It knows
// nothing about papers; providers interpret the response.

export interface HttpResponse {
	readonly status: number;
	readonly headers: Headers;
	readonly body: string;
}

export interface HttpGetOptions {
	readonly headers?: Readonly<Record<string, string>>;
	readonly signal?: AbortSignal;
	readonly timeoutMs?: number;
	readonly maxAttempts?: number;
}

export interface HttpClient {
	get(url: string, options?: HttpGetOptions): Promise<HttpResponse>;
}

export interface FetchHttpClientOptions {
	readonly fetch?: typeof fetch;
	readonly timeoutMs?: number;
	readonly maxAttempts?: number;
	readonly maxBodyBytes?: number;
	readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
	readonly random?: () => number;
}

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_ATTEMPTS = 3;
const DEFAULT_MAX_BODY_BYTES = 8 * 1024 * 1024;
// Beyond this wait there is no point retrying in an interactive request: the server has told us it
// will keep rejecting us. Surface the rate limit immediately (with Retry-After) instead of hanging.
const MAX_RETRY_DELAY_MS = 5_000;
const BASE_RETRY_DELAY_MS = 250;
/** Sanity bound for a server-provided wait; only used for reporting, never for sleeping this long. */
const MAX_RETRY_AFTER_MS = 24 * 60 * 60 * 1000;

export class HttpError extends Error {
	readonly status: number;
	readonly body: string;
	readonly retryAfterMs: number | undefined;

	constructor(status: number, body: string, retryAfterMs?: number) {
		super(`HTTP ${status}`);
		this.name = "HttpError";
		this.status = status;
		this.body = body;
		this.retryAfterMs = retryAfterMs;
	}
}

export class FetchHttpClient implements HttpClient {
	readonly #fetch: typeof fetch;
	readonly #timeoutMs: number;
	readonly #maxAttempts: number;
	readonly #maxBodyBytes: number;
	readonly #sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
	readonly #random: () => number;

	constructor(options: FetchHttpClientOptions = {}) {
		this.#fetch = options.fetch ?? fetch;
		this.#timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
		this.#maxAttempts = Math.max(1, options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS);
		this.#maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
		this.#sleep = options.sleep ?? sleepWithSignal;
		this.#random = options.random ?? Math.random;
	}

	async get(url: string, options: HttpGetOptions = {}): Promise<HttpResponse> {
		const maxAttempts = Math.max(1, options.maxAttempts ?? this.#maxAttempts);
		for (let attempt = 1; ; attempt++) {
			let response: HttpResponse;
			try {
				response = await this.#attempt(url, options);
			} catch (error) {
				if (options.signal?.aborted === true) throw error;
				if (attempt >= maxAttempts) throw error;
				await this.#sleep(this.#delay(attempt), options.signal);
				continue;
			}
			const retryable = response.status === 429 || response.status >= 500;
			if (!retryable) {
				if (response.status < 200 || response.status >= 300) {
					throw new HttpError(response.status, response.body);
				}
				return response;
			}
			const retryAfterMs = parseRetryAfter(response.headers.get("retry-after"));
			// A long Retry-After means the next attempt would also be rejected. Fail now so the
			// caller (and the UI) gets a typed rate-limit error instead of a silent minute-long wait.
			if (retryAfterMs !== undefined && retryAfterMs > MAX_RETRY_DELAY_MS) {
				throw new HttpError(response.status, response.body, retryAfterMs);
			}
			if (attempt >= maxAttempts) {
				throw new HttpError(response.status, response.body, retryAfterMs);
			}
			await this.#sleep(this.#delay(attempt, retryAfterMs), options.signal);
		}
	}

	async #attempt(url: string, options: HttpGetOptions): Promise<HttpResponse> {
		const timeoutMs = options.timeoutMs ?? this.#timeoutMs;
		const { signal, cleanup } = composeSignals(timeoutMs, options.signal);
		try {
			const response = await this.#fetch(url, {
				method: "GET",
				headers: options.headers === undefined ? undefined : { ...options.headers },
				signal,
				redirect: "follow",
			});
			const body = await readTextLimited(response, this.#maxBodyBytes);
			return { status: response.status, headers: response.headers, body };
		} finally {
			cleanup();
		}
	}

	#delay(attempt: number, retryAfterMs?: number): number {
		if (retryAfterMs !== undefined) return Math.min(retryAfterMs, MAX_RETRY_DELAY_MS);
		const exponential = Math.min(BASE_RETRY_DELAY_MS * 2 ** (attempt - 1), MAX_RETRY_DELAY_MS);
		const jitter = 0.75 + this.#random() * 0.5;
		return Math.round(exponential * jitter);
	}
}

/** Compose a caller signal with a timeout so a hung request cannot outlive the timeout. */
function composeSignals(
	timeoutMs: number,
	outer: AbortSignal | undefined,
): { signal: AbortSignal; cleanup: () => void } {
	const controller = new AbortController();
	const timer = setTimeout(() => {
		controller.abort(new DOMException("Request timed out", "TimeoutError"));
	}, timeoutMs);
	const onAbort = (): void => controller.abort(outer?.reason);
	if (outer?.aborted === true) controller.abort(outer.reason);
	else outer?.addEventListener("abort", onAbort, { once: true });
	return {
		signal: controller.signal,
		cleanup: () => {
			clearTimeout(timer);
			outer?.removeEventListener("abort", onAbort);
		},
	};
}

async function readTextLimited(response: Response, maxBytes: number): Promise<string> {
	if (response.body === null) return "";
	const reader = response.body.getReader();
	const decoder = new TextDecoder();
	const chunks: string[] = [];
	let bytes = 0;
	try {
		for (;;) {
			const result = await reader.read();
			if (result.done) break;
			const value = result.value;
			bytes += value.byteLength;
			if (bytes > maxBytes) {
				await reader.cancel();
				throw new Error(`Response body exceeds ${maxBytes} bytes`);
			}
			chunks.push(decoder.decode(value, { stream: true }));
		}
		chunks.push(decoder.decode());
		return chunks.join("");
	} finally {
		reader.releaseLock();
	}
}

function parseRetryAfter(value: string | null): number | undefined {
	if (value === null || value.trim().length === 0) return undefined;
	const seconds = Number(value);
	if (Number.isFinite(seconds)) {
		return Math.max(0, Math.min(seconds * 1000, MAX_RETRY_AFTER_MS));
	}
	const date = Date.parse(value);
	if (Number.isNaN(date)) return undefined;
	return Math.max(0, Math.min(date - Date.now(), MAX_RETRY_AFTER_MS));
}

function sleepWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		if (signal?.aborted === true) {
			reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
			return;
		}
		let timer: ReturnType<typeof setTimeout>;
		const onAbort = (): void => {
			clearTimeout(timer);
			reject(signal?.reason ?? new DOMException("Aborted", "AbortError"));
		};
		timer = setTimeout(() => {
			signal?.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		signal?.addEventListener("abort", onAbort, { once: true });
	});
}
