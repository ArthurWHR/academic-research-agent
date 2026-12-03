import { describe, expect, it } from "vitest";
import {
	normalizeArxivId,
	normalizeDoi,
	normalizeTitle,
	paperDedupKeys,
	paperKey,
} from "../src/domain/identifiers.ts";
import { makePaper } from "./fake-provider.ts";

describe("identifiers", () => {
	it("normalizes DOI URLs and case", () => {
		expect(normalizeDoi("https://doi.org/10.1000/ABC")).toBe("10.1000/abc");
		expect(normalizeDoi("  10.1000/ABC  ")).toBe("10.1000/abc");
		expect(normalizeDoi(undefined)).toBeUndefined();
		expect(normalizeDoi("   ")).toBeUndefined();
	});

	it("normalizes arXiv URLs, PDF suffixes, and versions", () => {
		expect(normalizeArxivId("https://arxiv.org/abs/2005.11401v3")).toBe("2005.11401");
		expect(normalizeArxivId("https://arxiv.org/pdf/2005.11401.pdf")).toBe("2005.11401");
		expect(normalizeArxivId("2005.11401v2")).toBe("2005.11401");
		expect(normalizeArxivId(undefined)).toBeUndefined();
	});

	it("normalizes titles for comparison", () => {
		expect(normalizeTitle("  Retrieval-Augmented   Generation! ")).toBe(
			"retrieval augmented generation",
		);
	});

	it("prefers identifiers over the title for the stable key", () => {
		expect(paperKey({ doi: "10.1/a" }, "Title", 2024)).toBe("doi:10.1/a");
		expect(paperKey({ arxivId: "2005.11401" }, "Title", 2024)).toBe("arxiv:2005.11401");
		expect(paperKey({ semanticScholarId: "abc" }, "Title", 2024)).toBe("s2:abc");
		expect(paperKey({ openAlexId: "W123" }, "Title", 2024)).toBe("openalex:W123");
		expect(paperKey({}, "A Long Enough Title To Slug", 2024)).toBe(
			"title:a-long-enough-title-to-slug:2024",
		);
	});

	it("does not use short titles as de-duplication keys", () => {
		expect(paperDedupKeys(makePaper({ title: "Graphs", identifiers: {} }))).toEqual([]);
		expect(
			paperDedupKeys(makePaper({ title: "Graphs", identifiers: { openAlexId: "W123" } })),
		).toEqual(["openalex:W123"]);
		expect(
			paperDedupKeys(
				makePaper({
					title: "A Sufficiently Long Paper Title For Testing",
					identifiers: { doi: "10.1/a" },
					year: 2024,
				}),
			),
		).toEqual([
			"doi:10.1/a",
			"title:a sufficiently long paper title for testing:2024",
		]);
	});
});
