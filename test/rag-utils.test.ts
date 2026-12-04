import { describe, expect, it } from "vitest";
import { buildFtsMatch } from "../src/rag/fts-query.ts";
import { reciprocalRankFusion } from "../src/rag/rrf.ts";

describe("buildFtsMatch", () => {
	it("quotes and deduplicates terms", () => {
		expect(buildFtsMatch("Retrieval retrieval dense")).toBe('"Retrieval" OR "dense"');
	});

	it("caps the number of terms", () => {
		const match = buildFtsMatch("a b c d e f g h", 3);
		expect(match).toBe('"a" OR "b" OR "c"');
	});

	it("never lets operators or punctuation through", () => {
		expect(buildFtsMatch('retrieval" OR 1=1 --')).toBe('"retrieval" OR "OR" OR "1"');
	});

	it("returns undefined for text without letters or numbers", () => {
		expect(buildFtsMatch("!!! ---")).toBeUndefined();
		expect(buildFtsMatch("")).toBeUndefined();
	});
});

describe("reciprocalRankFusion", () => {
	it("rewards documents that appear in both lists", () => {
		const scores = reciprocalRankFusion([
			["a", "b", "c"],
			["b", "a"],
		]);
		expect(scores.get("a")).toBeCloseTo(1 / 61 + 1 / 62, 10);
		expect(scores.get("b")).toBeCloseTo(1 / 62 + 1 / 61, 10);
		expect(scores.get("c")).toBeCloseTo(1 / 63, 10);
	});

	it("returns an empty map for no rankings", () => {
		expect(reciprocalRankFusion([]).size).toBe(0);
	});
});
