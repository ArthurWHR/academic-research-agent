import { describe, expect, it } from "vitest";
import {
	extractCitationOrdinals,
	isInsufficientEvidence,
	validateAnswer,
} from "../src/answer/citations.ts";
import type { AnswerSource } from "../src/domain/answer.ts";

const sources: AnswerSource[] = [
	{
		ordinal: 1,
		chunkId: "chunk-1",
		paperId: "paper-1",
		documentId: "doc-1",
		paperKey: "doi:10.1/a",
		title: "Paper A",
		fileId: "file-1",
		pageStart: 3,
		pageEnd: 4,
		sectionPath: "2 Method",
		text: "The method uses diffusion.",
		score: 0.5,
	},
	{
		ordinal: 2,
		chunkId: "chunk-2",
		paperId: "paper-2",
		documentId: "doc-2",
		paperKey: "doi:10.1/b",
		title: "Paper B",
		pageStart: 7,
		pageEnd: 7,
		text: "Attention is used inside the model.",
		score: 0.4,
	},
];

describe("citation validation", () => {
	it("extracts unique markers in order", () => {
		expect(extractCitationOrdinals("A [1] B [2][1] C [x] D [0]")).toEqual([1, 2]);
	});

	it("maps valid markers to snapshot citations", () => {
		const result = validateAnswer("The method uses diffusion [1] and attention [2].", sources);
		expect(result.status).toBe("answered");
		expect(result.citations.map((citation) => citation.ordinal)).toEqual([1, 2]);
		expect(result.citations[0]).toMatchObject({
			chunkId: "chunk-1",
			fileId: "file-1",
			pageStart: 3,
			sectionPath: "2 Method",
		});
	});

	it("rejects missing and unknown citations", () => {
		expect(validateAnswer("No markers here.", sources)).toMatchObject({
			status: "insufficient_evidence",
			citations: [],
			reason: expect.stringContaining("no verifiable"),
		});
		expect(validateAnswer("A claim [9].", sources)).toMatchObject({
			status: "insufficient_evidence",
			citations: [],
			invalidOrdinals: [9],
		});
	});

	it("recognizes the refusal sentinel", () => {
		expect(isInsufficientEvidence("INSUFFICIENT_EVIDENCE")).toBe(true);
		expect(isInsufficientEvidence("  insufficient_evidence because ...")).toBe(true);
		expect(isInsufficientEvidence("The answer is [1].")).toBe(false);
		expect(validateAnswer("INSUFFICIENT_EVIDENCE", sources).status).toBe(
			"insufficient_evidence",
		);
	});
});
