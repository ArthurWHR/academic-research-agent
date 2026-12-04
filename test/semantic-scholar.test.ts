import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { SemanticScholarProvider } from "../src/search/providers/semantic-scholar.ts";
import { HttpError } from "../src/transport/http.ts";
import { httpReturning, httpThrowing } from "./fake-http.ts";

function fixtureText(name: string): Promise<string> {
	return readFile(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
}

const provider = new SemanticScholarProvider();

describe("SemanticScholarProvider", () => {
	it("maps a search response to provider-neutral papers", async () => {
		const { client, requests } = httpReturning(await fixtureText("semantic-scholar-search.json"));

		const page = await provider.search(
			{ text: "retrieval augmented generation", limit: 2 },
			{ http: client, apiKey: "secret" },
		);

		expect(page.total).toBe(137);
		expect(page.nextOffset).toBe(2);
		expect(page.papers).toHaveLength(2);
		const [first, second] = page.papers;
		expect(first?.key).toBe("doi:10.48550/arxiv.2005.11401");
		expect(first?.title).toBe(
			"Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks",
		);
		expect(first?.authors.map((author) => author.name)).toEqual([
			"Patrick Lewis",
			"Ethan Perez",
		]);
		expect(first?.year).toBe(2020);
		expect(first?.venue).toBe("NeurIPS");
		expect(first?.citationCount).toBe(12345);
		expect(first?.referenceCount).toBe(80);
		expect(first?.influentialCitationCount).toBe(900);
		expect(first?.isOpenAccess).toBe(true);
		expect(first?.fieldsOfStudy).toEqual(["Computer Science"]);
		expect(first?.identifiers.semanticScholarId).toBe("abc123");
		expect(first?.identifiers.doi).toBe("10.48550/arxiv.2005.11401");
		expect(first?.identifiers.arxivId).toBe("2005.11401");
		expect(first?.identifiers.pubmedId).toBeUndefined();
		expect(first?.pdfCandidates.map((candidate) => candidate.url)).toEqual([
			"https://example.org/rag.pdf",
			"https://arxiv.org/pdf/2005.11401",
		]);
		expect(first?.provenance).toEqual([{ provider: "semantic-scholar", rawId: "abc123" }]);

		expect(second?.key).toBe("doi:10.1000/second");
		expect(second?.abstract).toBeUndefined();
		expect(second?.venue).toBeUndefined();
		expect(second?.referenceCount).toBeUndefined();
		expect(second?.influentialCitationCount).toBe(0);
		expect(second?.isOpenAccess).toBe(false);
		expect(second?.fieldsOfStudy).toEqual([]);
		expect(second?.pdfCandidates).toEqual([]);
		expect(second?.identifiers.pubmedId).toBe("123456");

		const request = requests[0];
		expect(request).toBeDefined();
		const url = new URL(request?.url ?? "");
		expect(url.pathname).toBe("/graph/v1/paper/search");
		expect(url.searchParams.get("query")).toBe("retrieval augmented generation");
		expect(url.searchParams.get("limit")).toBe("2");
		expect(url.searchParams.get("offset")).toBe("0");
		expect(url.searchParams.get("fields")).toContain("openAccessPdf");
		expect(request?.headers?.["x-api-key"]).toBe("secret");
	});

	it("maps filters and clamps pagination", async () => {
		const { client, requests } = httpReturning(await fixtureText("semantic-scholar-empty.json"));

		await provider.search(
			{
				text: "graph neural networks",
				limit: 500,
				offset: -3,
				year: { from: 2020, to: 2024 },
				venue: "NeurIPS",
				fieldsOfStudy: ["Computer Science"],
				openAccessOnly: true,
				minCitationCount: 10,
				sort: "citationCount",
			},
			{ http: client },
		);

		const url = new URL(requests[0]?.url ?? "");
		const params = url.searchParams;
		expect(params.get("limit")).toBe("100");
		expect(params.get("offset")).toBe("0");
		expect(params.get("year")).toBe("2020-2024");
		expect(params.get("venue")).toBe("NeurIPS");
		expect(params.get("fieldsOfStudy")).toBe("Computer Science");
		expect(params.get("openAccessPdf")).toBe("true");
		expect(params.get("minCitationCount")).toBe("10");
		expect(params.get("sort")).toBe("citationCount:desc");
		expect(requests[0]?.headers?.["x-api-key"]).toBeUndefined();
	});

	it("rejects a reversed year range before making a request", async () => {
		const { client, requests } = httpReturning("{}");

		await expect(
			provider.search({ text: "rag", year: { from: 2024, to: 2020 } }, { http: client }),
		).rejects.toMatchObject({ kind: "invalid_query" });
		expect(requests).toEqual([]);
	});

	it("maps 429 to rate_limited with the retry hint", async () => {
		await expect(
			provider.search({ text: "rag" }, { http: httpThrowing(new HttpError(429, "slow", 2000)) }),
		).rejects.toMatchObject({ kind: "rate_limited", retryAfterMs: 2000 });
	});

	it("maps 401 to unauthorized", async () => {
		await expect(
			provider.search({ text: "rag" }, { http: httpThrowing(new HttpError(401, "no")) }),
		).rejects.toMatchObject({ kind: "unauthorized" });
	});

	it("maps 400 to invalid_query with the response message", async () => {
		await expect(
			provider.search(
				{ text: "rag" },
				{ http: httpThrowing(new HttpError(400, '{"message":"bad query"}')) },
			),
		).rejects.toMatchObject({ kind: "invalid_query", message: expect.stringContaining("bad query") });
	});

	it("maps invalid JSON to a protocol error", async () => {
		const { client } = httpReturning("{not json");

		await expect(provider.search({ text: "rag" }, { http: client })).rejects.toMatchObject({
			kind: "protocol",
		});
	});

	it("maps a schema mismatch to a protocol error", async () => {
		const { client } = httpReturning(await fixtureText("semantic-scholar-malformed.json"));

		await expect(provider.search({ text: "rag" }, { http: client })).rejects.toMatchObject({
			kind: "protocol",
		});
	});

	it("skips papers without a usable title", async () => {
		const { client } = httpReturning(await fixtureText("semantic-scholar-empty-title.json"));

		const page = await provider.search({ text: "rag" }, { http: client });

		expect(page.papers).toHaveLength(1);
		expect(page.papers[0]?.key).toBe("doi:10.1000/ok");
	});

	it("returns an empty page for an empty response", async () => {
		const { client } = httpReturning(await fixtureText("semantic-scholar-empty.json"));

		const page = await provider.search({ text: "nothing matches" }, { http: client });

		expect(page.papers).toEqual([]);
		expect(page.total).toBe(0);
		expect(page.nextOffset).toBeUndefined();
	});

	it("treats a zero-result response without data as empty", async () => {
		const { client } = httpReturning('{"total":0,"offset":0}');

		const page = await provider.search({ text: "6massvie" }, { http: client });

		expect(page.papers).toEqual([]);
		expect(page.total).toBe(0);
	});

	it("rethrows when the caller aborted", async () => {
		const controller = new AbortController();
		controller.abort();

		await expect(
			provider.search(
				{ text: "rag" },
				{
					http: httpThrowing(new DOMException("aborted", "AbortError")),
					signal: controller.signal,
				},
			),
		).rejects.toBeInstanceOf(DOMException);
	});
});
