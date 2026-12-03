import { describe, expect, it } from "vitest";
import type { Paper } from "../src/domain/paper.ts";
import { ProviderError } from "../src/search/provider.ts";
import { InvalidSearchQueryError, SearchService } from "../src/search/service.ts";
import { FakeProvider, makePaper, unusedHttp } from "./fake-provider.ts";

describe("SearchService", () => {
	it("merges providers by priority and de-duplicates", async () => {
		const first = makePaper({
			key: "doi:10.1/shared",
			identifiers: { doi: "10.1/shared" },
		});
		const enriched = makePaper({
			key: "s2:x",
			identifiers: { doi: "10.1/shared", semanticScholarId: "x" },
			abstract: "Enriched",
		});
		const second = makePaper({
			key: "doi:10.1/other",
			identifiers: { doi: "10.1/other" },
		});
		const high = new FakeProvider("high", { papers: [first] }, 0);
		const low = new FakeProvider("low", { papers: [enriched, second] }, 1);
		const service = new SearchService({ providers: [low, high], http: unusedHttp });

		const outcome = await service.search({ text: "rag" });

		expect(outcome.papers.map((paper) => paper.key)).toEqual([
			"doi:10.1/shared",
			"doi:10.1/other",
		]);
		expect(outcome.papers[0]?.abstract).toBe("Enriched");
		expect(outcome.errors).toEqual([]);
	});

	it("keeps partial results when one provider fails", async () => {
		const ok = new FakeProvider("ok", { papers: [makePaper()] });
		const failing = new FakeProvider(
			"limited",
			new ProviderError("rate_limited", "slow down", 1500),
		);
		const service = new SearchService({ providers: [ok, failing], http: unusedHttp });

		const outcome = await service.search({ text: "rag" });

		expect(outcome.papers).toHaveLength(1);
		expect(outcome.errors).toEqual([
			{ kind: "rate_limited", provider: "limited", message: "slow down", retryAfterMs: 1500 },
		]);
	});

	it("maps unknown provider failures to protocol errors", async () => {
		const failing = new FakeProvider("broken", new Error("unexpected"));
		const service = new SearchService({ providers: [failing], http: unusedHttp });

		const outcome = await service.search({ text: "rag" });

		expect(outcome.papers).toEqual([]);
		expect(outcome.errors).toEqual([
			{ kind: "protocol", provider: "broken", message: "unexpected" },
		]);
	});

	it("rejects an empty query", async () => {
		const service = new SearchService({ providers: [], http: unusedHttp });

		await expect(service.search({ text: "   " })).rejects.toBeInstanceOf(InvalidSearchQueryError);
	});

	it("trims query text before calling providers", async () => {
		const provider = new FakeProvider("fake", { papers: [] });
		const service = new SearchService({ providers: [provider], http: unusedHttp });

		await service.search({ text: "  rag  " });

		expect(provider.queries[0]?.text).toBe("rag");
	});

	it("slices merged results to the requested limit", async () => {
		const papers = [
			makePaper({ key: "doi:10.1/a", identifiers: { doi: "10.1/a" } }),
			makePaper({ key: "doi:10.1/b", identifiers: { doi: "10.1/b" } }),
			makePaper({ key: "doi:10.1/c", identifiers: { doi: "10.1/c" } }),
		];
		const provider = new FakeProvider("fake", { papers });
		const service = new SearchService({ providers: [provider], http: unusedHttp });

		const outcome = await service.search({ text: "rag", limit: 2 });

		expect(outcome.papers).toHaveLength(2);
	});

	it("passes the signal and per-provider API key", async () => {
		const provider = new FakeProvider("fake", { papers: [] });
		const service = new SearchService({
			providers: [provider],
			http: unusedHttp,
			apiKeys: { fake: "secret" },
		});
		const controller = new AbortController();

		await service.search({ text: "rag" }, { signal: controller.signal });

		expect(provider.contexts[0]?.apiKey).toBe("secret");
		expect(provider.contexts[0]?.signal).toBe(controller.signal);
	});

	it("propagates an aborted caller", async () => {
		const provider = new FakeProvider("fake", { papers: [] });
		const service = new SearchService({ providers: [provider], http: unusedHttp });
		const controller = new AbortController();
		controller.abort();

		await expect(
			service.search({ text: "rag" }, { signal: controller.signal }),
		).rejects.toBeDefined();
	});

	it("aggregates total and next offset", async () => {
		const provider = new FakeProvider("fake", { papers: [], total: 42, nextOffset: 10 });
		const service = new SearchService({ providers: [provider], http: unusedHttp });

		const outcome = await service.search({ text: "rag" });

		expect(outcome.total).toBe(42);
		expect(outcome.nextOffset).toBe(10);
	});

	it("applies the ranker after de-duplication", async () => {
		const papers = [
			makePaper({ key: "doi:10.1/a", identifiers: { doi: "10.1/a" } }),
			makePaper({ key: "doi:10.1/b", identifiers: { doi: "10.1/b" } }),
		];
		const provider = new FakeProvider("fake", { papers });
		const service = new SearchService({
			providers: [provider],
			http: unusedHttp,
			ranker: {
				rank: (values: readonly Paper[]) => [...values].reverse(),
			},
		});

		const outcome = await service.search({ text: "rag" });

		expect(outcome.papers.map((paper) => paper.key)).toEqual(["doi:10.1/b", "doi:10.1/a"]);
	});
});
