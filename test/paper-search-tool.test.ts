import type { AgentToolResult } from "@earendil-works/pi-agent-core";
import { compile } from "@earendil-works/pi-schema";
import { describe, expect, it } from "vitest";
import type { SearchQuery } from "../src/domain/query.ts";
import type { PaperSearcher, SearchOutcome } from "../src/search/service.ts";
import {
	PaperSearchParameters,
	type PaperSearchDetails,
	createPaperSearchTool,
} from "../src/tools/paper-search.ts";
import { makePaper } from "./fake-provider.ts";

class FakeSearcher implements PaperSearcher {
	readonly queries: SearchQuery[] = [];
	readonly #result: SearchOutcome | Error;

	constructor(result: SearchOutcome | Error) {
		this.#result = result;
	}

	async search(query: SearchQuery): Promise<SearchOutcome> {
		this.queries.push(query);
		if (this.#result instanceof Error) throw this.#result;
		return this.#result;
	}
}

function textOf(result: AgentToolResult<PaperSearchDetails>): string {
	return result.content.map((block) => (block.type === "text" ? block.text : "")).join("");
}

describe("paper_search tool", () => {
	it("validates its parameters at the trust boundary", () => {
		const validator = compile(PaperSearchParameters);

		expect(validator.check({ query: "rag" })).toBe(true);
		expect(validator.check({ query: "" })).toBe(false);
		expect(validator.check({})).toBe(false);
		expect(validator.check({ query: "rag", limit: 0 })).toBe(false);
		expect(validator.check({ query: "rag", sort: "nonsense" })).toBe(false);
	});

	it("formats papers, keys, and PDF URLs for the model", async () => {
		const paper = makePaper({
			pdfCandidates: [{ url: "https://example.org/paper.pdf", source: "fake" }],
		});
		const tool = createPaperSearchTool(
			new FakeSearcher({ papers: [paper], errors: [], total: 1 }),
		);

		const result = await tool.execute("call-1", { query: "rag" });
		const text = textOf(result);

		expect(result.isError).toBeUndefined();
		expect(text).toContain(paper.title);
		expect(text).toContain(`Key: ${paper.key}`);
		expect(text).toContain("https://example.org/paper.pdf");
		expect(result.structuredContent).toMatchObject({
			papers: [{ key: paper.key, title: paper.title, pdfUrls: ["https://example.org/paper.pdf"] }],
		});
	});

	it("maps tool parameters to a SearchQuery", async () => {
		const searcher = new FakeSearcher({ papers: [], errors: [] });
		const tool = createPaperSearchTool(searcher);

		await tool.execute("call-1", {
			query: "rag",
			limit: 5,
			yearFrom: 2020,
			yearTo: 2024,
			openAccessOnly: true,
			sort: "citationCount",
		});

		expect(searcher.queries[0]).toMatchObject({
			text: "rag",
			limit: 5,
			year: { from: 2020, to: 2024 },
			openAccessOnly: true,
			sort: "citationCount",
		});
	});

	it("reports a service failure as a tool error", async () => {
		const tool = createPaperSearchTool(new FakeSearcher(new Error("provider exploded")));

		const result = await tool.execute("call-1", { query: "rag" });

		expect(result.isError).toBe(true);
		expect(textOf(result)).toContain("provider exploded");
	});

	it("marks an all-errors outcome as a tool error", async () => {
		const tool = createPaperSearchTool(
			new FakeSearcher({
				papers: [],
				errors: [{ kind: "rate_limited", provider: "semantic-scholar", message: "slow down" }],
			}),
		);

		const result = await tool.execute("call-1", { query: "rag" });
		const text = textOf(result);

		expect(result.isError).toBe(true);
		expect(text).toContain("No papers found.");
		expect(text).toContain("rate_limited");
	});

	it("keeps partial results and reports the provider error", async () => {
		const tool = createPaperSearchTool(
			new FakeSearcher({
				papers: [makePaper()],
				errors: [{ kind: "network", provider: "other", message: "unreachable" }],
			}),
		);

		const result = await tool.execute("call-1", { query: "rag" });

		expect(result.isError).toBeUndefined();
		expect(textOf(result)).toContain("unreachable");
	});

	it("reports the next offset", async () => {
		const tool = createPaperSearchTool(
			new FakeSearcher({ papers: [makePaper()], errors: [], nextOffset: 20 }),
		);

		const result = await tool.execute("call-1", { query: "rag" });

		expect(textOf(result)).toContain("offset 20");
		expect(result.details.nextOffset).toBe(20);
	});

	it("truncates long abstracts", async () => {
		const paper = makePaper({ abstract: "x".repeat(1000) });
		const tool = createPaperSearchTool(new FakeSearcher({ papers: [paper], errors: [] }));

		const result = await tool.execute("call-1", { query: "rag" });

		expect(textOf(result).length).toBeLessThan(1000);
	});
});
