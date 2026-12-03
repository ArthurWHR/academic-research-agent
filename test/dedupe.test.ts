import { describe, expect, it } from "vitest";
import { dedupePapers } from "../src/search/dedupe.ts";
import { makePaper } from "./fake-provider.ts";

describe("dedupePapers", () => {
	it("merges records that share a DOI and fills the missing fields", () => {
		const first = makePaper({
			identifiers: { doi: "10.1000/shared" },
			citationCount: 10,
		});
		const second = makePaper({
			key: "s2:abc",
			identifiers: {
				doi: "10.1000/shared",
				arxivId: "2005.11401",
				semanticScholarId: "abc",
			},
			abstract: "An abstract",
			venue: "NeurIPS",
			citationCount: 25,
			pdfCandidates: [{ url: "https://example.org/paper.pdf", source: "fake" }],
			fieldsOfStudy: ["Computer Science"],
			provenance: [{ provider: "other", rawId: "abc" }],
		});

		const merged = dedupePapers([first, second]);

		expect(merged).toHaveLength(1);
		const paper = merged[0];
		expect(paper?.abstract).toBe("An abstract");
		expect(paper?.venue).toBe("NeurIPS");
		expect(paper?.citationCount).toBe(25);
		expect(paper?.identifiers).toMatchObject({
			doi: "10.1000/shared",
			arxivId: "2005.11401",
			semanticScholarId: "abc",
		});
		expect(paper?.pdfCandidates).toEqual([
			{ url: "https://example.org/paper.pdf", source: "fake" },
		]);
		expect(paper?.provenance).toEqual([
			{ provider: "fake", rawId: "1" },
			{ provider: "other", rawId: "abc" },
		]);
		expect(paper?.fieldsOfStudy).toEqual(["Computer Science"]);
	});

	it("merges records that share an arXiv id", () => {
		const first = makePaper({
			key: "arxiv:2005.11401",
			identifiers: { arxivId: "2005.11401" },
		});
		const second = makePaper({
			key: "s2:abc",
			identifiers: { arxivId: "2005.11401", semanticScholarId: "abc" },
			abstract: "From Semantic Scholar",
		});

		const merged = dedupePapers([first, second]);

		expect(merged).toHaveLength(1);
		expect(merged[0]?.abstract).toBe("From Semantic Scholar");
		expect(merged[0]?.identifiers.semanticScholarId).toBe("abc");
	});

	it("merges unidentified records by a long normalized title and year", () => {
		const first = makePaper({
			key: "s2:a",
			title: "A Sufficiently Long Paper Title For Testing",
			identifiers: {},
			year: 2024,
		});
		const second = makePaper({
			key: "s2:b",
			title: "A sufficiently long paper title, for testing!",
			identifiers: {},
			year: 2024,
		});

		expect(dedupePapers([first, second])).toHaveLength(1);
	});

	it("does not merge identified papers that only share a title", () => {
		const first = makePaper({
			key: "doi:10.1/a",
			identifiers: { doi: "10.1/a" },
			year: 2024,
		});
		const second = makePaper({
			key: "doi:10.1/b",
			identifiers: { doi: "10.1/b" },
			year: 2024,
		});

		expect(dedupePapers([first, second])).toHaveLength(2);
	});

	it("does not merge short titles without a shared identifier", () => {
		const first = makePaper({
			key: "doi:10.1/a",
			title: "Graphs",
			identifiers: { doi: "10.1/a" },
		});
		const second = makePaper({
			key: "doi:10.1/b",
			title: "Graphs",
			identifiers: { doi: "10.1/b" },
		});

		expect(dedupePapers([first, second])).toHaveLength(2);
	});

	it("keeps first-appearance order", () => {
		const first = makePaper({ key: "doi:10.1/a", identifiers: { doi: "10.1/a" } });
		const second = makePaper({ key: "doi:10.1/b", identifiers: { doi: "10.1/b" } });
		const duplicate = makePaper({
			key: "doi:10.1/a",
			identifiers: { doi: "10.1/a" },
			abstract: "Duplicate",
		});

		const merged = dedupePapers([first, second, duplicate]);

		expect(merged.map((paper) => paper.key)).toEqual(["doi:10.1/a", "doi:10.1/b"]);
		expect(merged[0]?.abstract).toBe("Duplicate");
	});
});
