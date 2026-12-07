// Citation extraction and validation. A citation is only accepted when its [n] resolves to a
// source that was actually retrieved for this answer. No source -> no verifiable answer.

import type {
	AnswerCitation,
	AnswerSource,
	AnswerStatus,
} from "../domain/answer.ts";

export const INSUFFICIENT_EVIDENCE = "INSUFFICIENT_EVIDENCE";

export interface CitationValidation {
	readonly status: AnswerStatus;
	readonly citations: readonly AnswerCitation[];
	readonly invalidOrdinals: readonly number[];
	readonly reason?: string;
}

/** Unique [n] markers in first-appearance order. */
export function extractCitationOrdinals(text: string): number[] {
	const seen = new Set<number>();
	const result: number[] = [];
	for (const match of text.matchAll(/\[(\d{1,3})\]/g)) {
		const ordinal = Number(match[1]);
		if (!Number.isInteger(ordinal) || ordinal <= 0 || seen.has(ordinal)) continue;
		seen.add(ordinal);
		result.push(ordinal);
	}
	return result;
}

export function isInsufficientEvidence(answer: string): boolean {
	return /^\s*INSUFFICIENT_EVIDENCE\b/i.test(answer.trim());
}

export function validateAnswer(
	answer: string,
	sources: readonly AnswerSource[],
): CitationValidation {
	const trimmed = answer.trim();
	if (trimmed.length === 0 || isInsufficientEvidence(trimmed)) {
		return {
			status: "insufficient_evidence",
			citations: [],
			invalidOrdinals: [],
			reason: "The model found insufficient evidence in the library.",
		};
	}

	const ordinals = extractCitationOrdinals(trimmed);
	const invalid = ordinals.filter((ordinal) => ordinal > sources.length);
	if (invalid.length > 0) {
		return {
			status: "insufficient_evidence",
			citations: [],
			invalidOrdinals: invalid,
			reason: `The answer cited sources that were not retrieved: ${invalid.join(", ")}`,
		};
	}
	if (ordinals.length === 0) {
		return {
			status: "insufficient_evidence",
			citations: [],
			invalidOrdinals: [],
			reason: "The answer contained no verifiable citations.",
		};
	}

	const byOrdinal = new Map(sources.map((source) => [source.ordinal, source]));
	const citations: AnswerCitation[] = [];
	for (const ordinal of ordinals) {
		const source = byOrdinal.get(ordinal);
		if (source === undefined) continue;
		citations.push({
			ordinal,
			chunkId: source.chunkId,
			paperId: source.paperId,
			documentId: source.documentId,
			paperKey: source.paperKey,
			title: source.title,
			...(source.fileId === undefined ? {} : { fileId: source.fileId }),
			pageStart: source.pageStart,
			pageEnd: source.pageEnd,
			...(source.sectionPath === undefined ? {} : { sectionPath: source.sectionPath }),
			quote: source.text.trim().slice(0, 1_200),
			score: source.score,
		});
	}
	if (citations.length === 0) {
		return {
			status: "insufficient_evidence",
			citations: [],
			invalidOrdinals: [],
			reason: "The answer contained no verifiable citations.",
		};
	}
	return { status: "answered", citations, invalidOrdinals: [] };
}
