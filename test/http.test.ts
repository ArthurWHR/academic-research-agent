import { describe, expect, it } from "vitest";
import { FetchHttpClient, HttpError } from "../src/transport/http.ts";

describe("FetchHttpClient", () => {
	it("retries 429 and honors Retry-After", async () => {
		let calls = 0;
		const sleeps: number[] = [];
		const client = new FetchHttpClient({
			fetch: (async () => {
				calls++;
				if (calls === 1) {
					return new Response("busy", {
						status: 429,
						headers: { "retry-after": "2" },
					});
				}
				return new Response("ok");
			}) as typeof fetch,
			sleep: async (ms) => {
				sleeps.push(ms);
			},
		});

		const response = await client.get("https://example.test");

		expect(response.body).toBe("ok");
		expect(calls).toBe(2);
		expect(sleeps).toEqual([2000]);
	});

	it("fails fast instead of sleeping through a long Retry-After", async () => {
		let calls = 0;
		const sleeps: number[] = [];
		const client = new FetchHttpClient({
			fetch: (async () => {
				calls++;
				return new Response("busy", {
					status: 429,
					headers: { "retry-after": "120" },
				});
			}) as typeof fetch,
			maxAttempts: 3,
			sleep: async (ms) => {
				sleeps.push(ms);
			},
		});

		await expect(client.get("https://example.test")).rejects.toMatchObject({
			status: 429,
			retryAfterMs: 120_000,
		});
		expect(calls).toBe(1);
		expect(sleeps).toEqual([]);
	});

	it("does not retry a 400", async () => {
		let calls = 0;
		const client = new FetchHttpClient({
			fetch: (async () => {
				calls++;
				return new Response("bad request", { status: 400 });
			}) as typeof fetch,
			sleep: async () => {},
		});

		await expect(client.get("https://example.test")).rejects.toMatchObject({ status: 400 });
		expect(calls).toBe(1);
	});

	it("retries 5xx up to maxAttempts", async () => {
		let calls = 0;
		const client = new FetchHttpClient({
			fetch: (async () => {
				calls++;
				return new Response("down", { status: 503 });
			}) as typeof fetch,
			maxAttempts: 3,
			sleep: async () => {},
		});

		await expect(client.get("https://example.test")).rejects.toMatchObject({ status: 503 });
		expect(calls).toBe(3);
	});

	it("retries a network failure", async () => {
		let calls = 0;
		const client = new FetchHttpClient({
			fetch: (async () => {
				calls++;
				if (calls === 1) throw new TypeError("network down");
				return new Response("ok");
			}) as typeof fetch,
			sleep: async () => {},
		});

		const response = await client.get("https://example.test");

		expect(response.body).toBe("ok");
		expect(calls).toBe(2);
	});

	it("rejects a body over the limit", async () => {
		const client = new FetchHttpClient({
			fetch: (async () => new Response("abcdefgh")) as typeof fetch,
			maxBodyBytes: 5,
			maxAttempts: 1,
		});

		await expect(client.get("https://example.test")).rejects.toThrow("exceeds");
	});

	it("times out a hung request", async () => {
		const client = new FetchHttpClient({
			fetch: ((_input: unknown, init?: RequestInit) =>
				new Promise<Response>((_resolve, reject) => {
					const signal = init?.signal;
					if (signal === null || signal === undefined) {
						reject(new Error("expected an abort signal"));
						return;
					}
					if (signal.aborted) {
						reject(signal.reason);
						return;
					}
					signal.addEventListener("abort", () => reject(signal.reason), { once: true });
				})) as typeof fetch,
			timeoutMs: 5,
			maxAttempts: 1,
		});

		try {
			await client.get("https://example.test");
			throw new Error("expected a timeout");
		} catch (error) {
			expect(error).toBeInstanceOf(DOMException);
			expect((error as DOMException).name).toBe("TimeoutError");
		}
	});

	it("does not retry after the caller aborts", async () => {
		const controller = new AbortController();
		controller.abort();
		let calls = 0;
		const client = new FetchHttpClient({
			fetch: (async (_input: unknown, init?: RequestInit) => {
				calls++;
				const signal = init?.signal;
				if (signal?.aborted === true) throw signal.reason;
				return new Response("");
			}) as typeof fetch,
			maxAttempts: 3,
			sleep: async () => {},
		});

		await expect(
			client.get("https://example.test", { signal: controller.signal }),
		).rejects.toBeDefined();
		expect(calls).toBe(1);
	});

	it("sends GET with the supplied headers", async () => {
		let captured: RequestInit | undefined;
		const client = new FetchHttpClient({
			fetch: (async (_input: unknown, init?: RequestInit) => {
				captured = init;
				return new Response("");
			}) as typeof fetch,
		});

		await client.get("https://example.test", { headers: { "x-test": "1" } });

		expect(captured?.method).toBe("GET");
		expect(captured?.headers).toEqual({ "x-test": "1" });
	});

	it("exposes a typed HttpError", async () => {
		const client = new FetchHttpClient({
			fetch: (async () => new Response("missing", { status: 404 })) as typeof fetch,
			maxAttempts: 1,
		});

		try {
			await client.get("https://example.test");
			throw new Error("expected an HTTP error");
		} catch (error) {
			expect(error).toBeInstanceOf(HttpError);
			expect((error as HttpError).status).toBe(404);
			expect((error as HttpError).body).toBe("missing");
		}
	});
});
