import { describe, expect, it } from "vitest";
import { OpenAICompatibleEmbeddingProvider } from "../src/embedding/openai-compatible.ts";
import {
	embeddingModelKey,
	EmbeddingError,
	normalizeEmbeddingEndpoint,
} from "../src/embedding/provider.ts";

interface CapturedRequest {
	readonly url: string;
	readonly headers: Record<string, string>;
	readonly body: { model: string; input: string[] };
}

function jsonResponse(value: unknown, status = 200, headers: Record<string, string> = {}): Response {
	return new Response(JSON.stringify(value), {
		status,
		headers: { "content-type": "application/json", ...headers },
	});
}

function vectors(values: readonly (readonly number[])[]): Response {
	return jsonResponse({
		data: values.map((embedding, index) => ({ index, embedding })),
		model: "test",
	});
}

function fetched(handler: (request: CapturedRequest) => Response | Promise<Response>): {
	fetch: typeof fetch;
	requests: CapturedRequest[];
} {
	const requests: CapturedRequest[] = [];
	const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
		const request: CapturedRequest = {
			url: String(input),
			headers: (init?.headers ?? {}) as Record<string, string>,
			body: JSON.parse(String(init?.body ?? "{}")) as CapturedRequest["body"],
		};
		requests.push(request);
		return await handler(request);
	}) as typeof fetch;
	return { fetch: fetchImpl, requests };
}

describe("embedding endpoint normalization", () => {
	it("collapses equivalent URL spellings into one model key", () => {
		const variants = [
			"https://api.openai.com/v1",
			"https://api.openai.com/v1/",
			"https://API.OPENAI.COM:443/v1",
			"https://api.openai.com/v1?x=1#fragment",
		];
		const keys = variants.map((endpoint) =>
			embeddingModelKey({ endpoint, model: "text-embedding-3-small" }),
		);
		expect(new Set(keys).size).toBe(1);
		expect(normalizeEmbeddingEndpoint("https://api.openai.com/v1///")).toBe(
			"https://api.openai.com/v1",
		);
		expect(keys[0]).toContain("openai-compatible:v1:https://api.openai.com/v1:");
	});

	it("rejects credentials and non-http endpoints", () => {
		expect(() => normalizeEmbeddingEndpoint("https://user:pass@example.org/v1")).toThrow(
			EmbeddingError,
		);
		expect(() => normalizeEmbeddingEndpoint("file:///tmp/embeddings")).toThrow(EmbeddingError);
	});
});

describe("OpenAICompatibleEmbeddingProvider", () => {
	it("posts the batch in order and returns float32 vectors", async () => {
		const fake = fetched(() => vectors([[1, 2], [3, 4]]));
		const provider = new OpenAICompatibleEmbeddingProvider({
			baseUrl: "https://api.example.org/v1/",
			model: "embed-small",
			apiKey: "secret",
			fetch: fake.fetch,
		});

		const result = await provider.embed(["first", "second"]);

		expect(fake.requests).toHaveLength(1);
		expect(fake.requests[0]?.url).toBe("https://api.example.org/v1/embeddings");
		expect(fake.requests[0]?.headers.authorization).toBe("Bearer secret");
		expect(fake.requests[0]?.body).toEqual({ model: "embed-small", input: ["first", "second"] });
		expect(Array.from(result[0] ?? [])).toEqual([1, 2]);
		expect(Array.from(result[1] ?? [])).toEqual([3, 4]);
	});

	it("omits the bearer token when no key is configured", async () => {
		const fake = fetched(() => vectors([[1]]));
		const provider = new OpenAICompatibleEmbeddingProvider({
			baseUrl: "http://127.0.0.1:11434/v1",
			model: "bge-m3",
			fetch: fake.fetch,
		});
		await provider.embed(["text"]);
		expect(fake.requests[0]?.headers.authorization).toBeUndefined();
	});

	it("retries a rate limit and then succeeds", async () => {
		let attempts = 0;
		const fake = fetched(() => {
			attempts += 1;
			if (attempts === 1) {
				return jsonResponse({ error: { message: "slow down" } }, 429, {
					"retry-after": "0",
				});
			}
			return vectors([[1, 0]]);
		});
		const provider = new OpenAICompatibleEmbeddingProvider({
			baseUrl: "https://api.example.org/v1",
			model: "embed",
			fetch: fake.fetch,
			maxAttempts: 2,
		});

		const result = await provider.embed(["text"]);
		expect(attempts).toBe(2);
		expect(Array.from(result[0] ?? [])).toEqual([1, 0]);
	});

	it("does not retry unauthorized responses", async () => {
		let attempts = 0;
		const fake = fetched(() => {
			attempts += 1;
			return jsonResponse({ error: { message: "bad key" } }, 401);
		});
		const provider = new OpenAICompatibleEmbeddingProvider({
			baseUrl: "https://api.example.org/v1",
			model: "embed",
			fetch: fake.fetch,
		});

		await expect(provider.embed(["text"])).rejects.toMatchObject({
			code: "embedding_unauthorized",
			retryable: false,
		});
		expect(attempts).toBe(1);
	});

	it("rejects a vector count or dimension that does not match", async () => {
		const countMismatch = fetched(() => vectors([[1, 2]]));
		const first = new OpenAICompatibleEmbeddingProvider({
			baseUrl: "https://api.example.org/v1",
			model: "embed",
			fetch: countMismatch.fetch,
		});
		await expect(first.embed(["a", "b"])).rejects.toMatchObject({
			code: "embedding_invalid_response",
		});

		const dimensionMismatch = fetched(() => vectors([[1, 2]]));
		const second = new OpenAICompatibleEmbeddingProvider({
			baseUrl: "https://api.example.org/v1",
			model: "embed",
			dimensions: 3,
			fetch: dimensionMismatch.fetch,
		});
		await expect(second.embed(["a"])).rejects.toMatchObject({
			code: "embedding_dimension_mismatch",
		});
	});

	it("rejects non-numeric vectors", async () => {
		const fake = fetched(() => vectors([[1, Number.NaN]]));
		const provider = new OpenAICompatibleEmbeddingProvider({
			baseUrl: "https://api.example.org/v1",
			model: "embed",
			fetch: fake.fetch,
		});
		await expect(provider.embed(["a"])).rejects.toMatchObject({
			code: "embedding_invalid_response",
		});
	});

	it("honors cancellation", async () => {
		const fetchImpl = (async (_input: string | URL | Request, init?: RequestInit) => {
			return await new Promise<Response>((_resolve, reject) => {
				init?.signal?.addEventListener("abort", () => {
					reject(new DOMException("aborted", "AbortError"));
				});
			});
		}) as typeof fetch;
		const provider = new OpenAICompatibleEmbeddingProvider({
			baseUrl: "https://api.example.org/v1",
			model: "embed",
			fetch: fetchImpl,
		});
		const controller = new AbortController();
		const pending = provider.embed(["text"], { signal: controller.signal });
		setTimeout(() => controller.abort(), 10);
		await expect(pending).rejects.toMatchObject({ code: "canceled" });
	});

	it("times out a stalled request", async () => {
		const fetchImpl = (async (_input: string | URL | Request, init?: RequestInit) => {
			return await new Promise<Response>((_resolve, reject) => {
				init?.signal?.addEventListener("abort", () => {
					reject(new DOMException("aborted", "AbortError"));
				});
			});
		}) as typeof fetch;
		const provider = new OpenAICompatibleEmbeddingProvider({
			baseUrl: "https://api.example.org/v1",
			model: "embed",
			fetch: fetchImpl,
			timeoutMs: 20,
			maxAttempts: 1,
		});
		await expect(provider.embed(["text"])).rejects.toMatchObject({
			code: "embedding_unavailable",
			retryable: true,
		});
	});
});
