import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { OpenAlexProvider } from "../src/search/providers/openalex.ts";
import { HttpError } from "../src/transport/http.ts";
import { httpReturning, httpThrowing } from "./fake-http.ts";

function fixtureText(name: string): Promise<string> {
	return readFile(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
}

describe("OpenAlexProvider", () => {
	it("maps a response, reconstructs abstracts, and maps identifiers", async () => {
		const { client, requests } = httpReturning(await fixtureText("openalex-search.json"));
		const provider = new OpenAlexProvider();

		const page = await provider.search(
			{ text: "retrieval augmented generation", limit: 5 },
			{ http: client },
		);

		expect(page.total).toBe(42);
		expect(page.nextOffset).toBe(2);
		expect(page.papers).toHaveLength(2);
		const [first, second] = page.papers;
		expect(first?.key).toBe("doi:10.1234/abc");
		expect(first?.title).toBe(
			"Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks",
		);
		expect(first?.abstract).toBe("We explore retrieval augmented generation");
		expect(first?.authors.map((author) => author.name)).toEqual([
			"Patrick Lewis",
			"Ethan Perez",
		]);
		expect(first?.year).toBe(2020);
		expect(first?.publicationDate).toBe("2020-05-22");
		expect(first?.venue).toBe("NeurIPS");
		expect(first?.citationCount).toBe(12345);
		expect(first?.referenceCount).toBe(80);
		expect(first?.isOpenAccess).toBe(true);
		expect(first?.fieldsOfStudy).toEqual(["Computer Science"]);
		expect(first?.identifiers.openAlexId).toBe("W123");
		expect(first?.identifiers.doi).toBe("10.1234/abc");
		expect(first?.identifiers.arxivId).toBe("2005.11401");
		expect(first?.identifiers.pubmedId).toBe("123456");
		expect(first?.identifiers.url).toBe("https://arxiv.org/abs/2005.11401");
		expect(first?.pdfCandidates).toEqual([
			{
				url: "https://arxiv.org/pdf/2005.11401.pdf",
				source: "openalex",
				license: "cc-by",
				version: "unknown",
			},
		]);
		expect(first?.provenance).toEqual([{ provider: "openalex", rawId: "W123" }]);

		expect(second?.key).toBe("openalex:W456");
		expect(second?.title).toBe("A Second Paper Without a DOI");
		expect(second?.abstract).toBeUndefined();
		expect(second?.authors.map((author) => author.name)).toEqual(["Grace Hopper"]);
		expect(second?.year).toBe(1999);
		expect(second?.venue).toBeUndefined();
		expect(second?.referenceCount).toBeUndefined();
		expect(second?.citationCount).toBe(5);
		expect(second?.isOpenAccess).toBe(false);
		expect(second?.fieldsOfStudy).toEqual([]);
		expect(second?.pdfCandidates).toEqual([]);
		expect(second?.identifiers.openAlexId).toBe("W456");
		expect(second?.identifiers.doi).toBeUndefined();
		expect(second?.identifiers.url).toBe("https://openalex.org/W456");
		expect(second?.provenance).toEqual([{ provider: "openalex", rawId: "W456" }]);

		const request = requests[0];
		expect(request).toBeDefined();
		const url = new URL(request?.url ?? "");
		expect(url.pathname).toBe("/works");
		expect(url.searchParams.get("search")).toBe("retrieval augmented generation");
		expect(url.searchParams.get("per-page")).toBe("5");
		expect(url.searchParams.get("page")).toBe("1");
		expect(url.searchParams.get("select")).toContain("abstract_inverted_index");
		expect(url.searchParams.get("select")).toContain("locations");
		expect(url.searchParams.get("filter")).toBeNull();
		expect(url.searchParams.get("mailto")).toBeNull();
		expect(url.searchParams.get("api_key")).toBeNull();
		expect(request?.headers?.["x-api-key"]).toBeUndefined();
	});

	it("finds a PDF in a secondary location when the best OA location has none", async () => {
		const body = JSON.stringify({
			meta: { count: 1 },
			results: [
				{
					id: "https://openalex.org/W3021395926",
					title: "6GCVAE: Gated Convolutional Variational Autoencoder for IPv6 Target Generation",
					doi: "https://doi.org/10.1007/978-3-030-47426-3_47",
					ids: {
						doi: "https://doi.org/10.1007/978-3-030-47426-3_47",
						arxiv: "https://arxiv.org/abs/2204.09425",
					},
					open_access: {
						is_oa: true,
						oa_url: "https://pmc.ncbi.nlm.nih.gov/articles/PMC7206168/",
					},
					best_oa_location: {
						landing_page_url: "https://pmc.ncbi.nlm.nih.gov/articles/PMC7206168/",
						pdf_url: null,
					},
					primary_location: {
						landing_page_url: "https://doi.org/10.1007/978-3-030-47426-3_47",
						pdf_url: null,
					},
					locations: [
						{
							landing_page_url: "https://pmc.ncbi.nlm.nih.gov/articles/PMC7206168/",
							pdf_url: null,
						},
						{
							landing_page_url: "http://arxiv.org/abs/2204.09425",
							pdf_url: "https://arxiv.org/pdf/2204.09425",
							license: "cc-by",
						},
					],
				},
			],
		});
		const { client } = httpReturning(body);

		const page = await new OpenAlexProvider().search(
			{ text: "6GCVAE", limit: 1 },
			{ http: client },
		);

		const paper = page.papers[0];
		expect(paper?.isOpenAccess).toBe(true);
		expect(paper?.identifiers.arxivId).toBe("2204.09425");
		expect(paper?.pdfCandidates).toEqual([
			{
				url: "https://arxiv.org/pdf/2204.09425",
				source: "openalex",
				license: "cc-by",
				version: "unknown",
			},
		]);
	});

	it("sends a configured API key in the query and header", async () => {
		const { client, requests } = httpReturning(await fixtureText("openalex-empty.json"));
		const provider = new OpenAlexProvider();

		await provider.search(
			{ text: "retrieval augmented generation", limit: 5 },
			{ http: client, apiKey: "openalex-secret" },
		);

		const url = new URL(requests[0]?.url ?? "");
		expect(url.searchParams.get("api_key")).toBe("openalex-secret");
		expect(requests[0]?.headers?.["x-api-key"]).toBe("openalex-secret");
	});

	it("maps filters, sort, and the polite-pool email", async () => {
		const { client, requests } = httpReturning(await fixtureText("openalex-empty.json"));
		const provider = new OpenAlexProvider({ mailto: "me@example.org" });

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
		expect(params.get("per-page")).toBe("100");
		expect(params.get("page")).toBe("1");
		expect(params.get("mailto")).toBe("me@example.org");
		expect(params.get("sort")).toBe("cited_by_count:desc");
		const filter = params.get("filter") ?? "";
		expect(filter).toContain("from_publication_date:2020-01-01");
		expect(filter).toContain("to_publication_date:2024-12-31");
		expect(filter).toContain("is_oa:true");
		expect(filter).toContain("cited_by_count:>10");
		expect(filter).toContain("primary_location.source.display_name.search:NeurIPS");
		expect(filter).not.toContain("Computer Science");
	});

	it("slices an arbitrary offset from the page locally", async () => {
		const { client } = httpReturning(await fixtureText("openalex-search.json"));
		const provider = new OpenAlexProvider();

		const page = await provider.search({ text: "rag", limit: 1, offset: 1 }, { http: client });

		expect(page.papers).toHaveLength(1);
		expect(page.papers[0]?.key).toBe("openalex:W456");
	});

	it("sizes the page to the requested offset", async () => {
		const { client, requests } = httpReturning(await fixtureText("openalex-empty.json"));
		const provider = new OpenAlexProvider();

		await provider.search({ text: "rag", limit: 5, offset: 250 }, { http: client });

		const url = new URL(requests[0]?.url ?? "");
		// perPage = 5 + (250 % 200) = 55; page = floor(250 / 55) + 1 = 5.
		expect(url.searchParams.get("per-page")).toBe("55");
		expect(url.searchParams.get("page")).toBe("5");
	});

	it("rejects a reversed year range before making a request", async () => {
		const { client, requests } = httpReturning("{}");
		const provider = new OpenAlexProvider();

		await expect(
			provider.search({ text: "rag", year: { from: 2024, to: 2020 } }, { http: client }),
		).rejects.toMatchObject({ kind: "invalid_query" });
		expect(requests).toEqual([]);
	});

	it("maps 429 to rate_limited with the retry hint", async () => {
		const provider = new OpenAlexProvider();

		await expect(
			provider.search({ text: "rag" }, { http: httpThrowing(new HttpError(429, "slow", 1000)) }),
		).rejects.toMatchObject({ kind: "rate_limited", retryAfterMs: 1000 });
	});

	it("maps 400 to invalid_query with the response message", async () => {
		const provider = new OpenAlexProvider();

		await expect(
			provider.search(
				{ text: "rag" },
				{ http: httpThrowing(new HttpError(400, '{"message":"bad query"}')) },
			),
		).rejects.toMatchObject({ kind: "invalid_query", message: expect.stringContaining("bad query") });
	});

	it("maps invalid JSON to a protocol error", async () => {
		const { client } = httpReturning("{not json");
		const provider = new OpenAlexProvider();

		await expect(provider.search({ text: "rag" }, { http: client })).rejects.toMatchObject({
			kind: "protocol",
		});
	});

	it("maps a schema mismatch to a protocol error", async () => {
		const { client } = httpReturning(await fixtureText("openalex-malformed.json"));
		const provider = new OpenAlexProvider();

		await expect(provider.search({ text: "rag" }, { http: client })).rejects.toMatchObject({
			kind: "protocol",
		});
	});

	it("returns an empty page for an empty response", async () => {
		const { client } = httpReturning(await fixtureText("openalex-empty.json"));
		const provider = new OpenAlexProvider();

		const page = await provider.search({ text: "nothing matches" }, { http: client });

		expect(page.papers).toEqual([]);
		expect(page.total).toBe(0);
		expect(page.nextOffset).toBeUndefined();
	});

	it("rethrows when the caller aborted", async () => {
		const controller = new AbortController();
		controller.abort();
		const provider = new OpenAlexProvider();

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
