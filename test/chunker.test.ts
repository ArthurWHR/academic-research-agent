import { describe, expect, it } from "vitest";
import { chunkDocument } from "../src/parse/chunker.ts";
import type { ParsedPdf } from "../src/parse/parser.ts";

function page(pageNumber: number, lines: readonly string[]): ParsedPdf["pages"][number] {
	return {
		pageNumber,
		text: lines.join("\n"),
		lines: lines.map((text, index) => ({ text, fontSize: index === 0 ? 14 : 10 })),
	};
}

const document: ParsedPdf = {
	pageCount: 3,
	pages: [
		page(1, ["1 Introduction", "A".repeat(900), "B".repeat(900), "C".repeat(900)]),
		page(2, ["2 Method", "D".repeat(900), "E".repeat(900), "F".repeat(900)]),
		page(3, ["2.1 Retrieval", "G".repeat(900), "H".repeat(900)]),
	],
	sections: [
		{ heading: "1 Introduction", level: 1, pageStart: 1, pageEnd: 2, ordinal: 0 },
		{ heading: "2 Method", level: 1, pageStart: 2, pageEnd: 3, ordinal: 1 },
		{ heading: "2.1 Retrieval", level: 2, pageStart: 3, pageEnd: 3, ordinal: 2 },
	],
	warnings: [],
};

describe("chunkDocument", () => {
	it("keeps page ranges, section paths and increasing offsets", () => {
		const chunks = chunkDocument(document, {
			targetChars: 1_000,
			maxChars: 1_500,
			overlapChars: 100,
		});
		expect(chunks.length).toBeGreaterThan(3);
		expect(chunks.map((chunk) => chunk.ordinal)).toEqual(
			chunks.map((_, index) => index),
		);
		for (const chunk of chunks) {
			expect(chunk.text.length).toBeGreaterThan(0);
			expect(chunk.pageStart).toBeLessThanOrEqual(chunk.pageEnd);
			expect(chunk.charEnd).toBeGreaterThan(chunk.charStart);
			expect(chunk.tokenCount).toBeGreaterThan(0);
			expect(chunk.contentHash).toMatch(/^[a-f0-9]{64}$/);
		}
		expect(chunks[0]?.sectionPath).toBe("1 Introduction");
		expect(chunks.some((chunk) => chunk.sectionPath === "2 Method > 2.1 Retrieval")).toBe(
			true,
		);
	});

	it("does not mix sections in one chunk", () => {
		const chunks = chunkDocument(document, {
			targetChars: 1_000,
			maxChars: 1_500,
			overlapChars: 100,
		});
		for (const chunk of chunks) {
			if (chunk.sectionPath === "1 Introduction") {
				expect(chunk.pageStart).toBe(1);
				expect(chunk.pageEnd).toBe(1);
			}
		}
	});

	it("splits an oversized line without losing it", () => {
		const huge = "x".repeat(5_000);
		const parsed: ParsedPdf = {
			pageCount: 1,
			pages: [page(1, [huge])],
			sections: [],
			warnings: [],
		};
		const chunks = chunkDocument(parsed, {
			targetChars: 1_000,
			maxChars: 1_200,
			overlapChars: 100,
		});
		expect(chunks.length).toBeGreaterThan(1);
		const total = chunks.reduce((sum, chunk) => sum + chunk.text.length, 0);
		expect(total).toBeGreaterThanOrEqual(huge.length);
	});
});
