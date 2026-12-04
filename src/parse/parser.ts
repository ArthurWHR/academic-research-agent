// The PDF parsing contract. A parser receives bytes and returns page text plus enough layout
// information for the chunker to preserve headings and page numbers.

import type { SectionDraft } from "../domain/document.ts";

export type PdfParseErrorCode =
	| "invalid_pdf"
	| "encrypted"
	| "no_text"
	| "too_many_pages"
	| "canceled"
	| "parser_failure";

export class PdfParseError extends Error {
	readonly code: PdfParseErrorCode;
	readonly retryable: boolean;

	constructor(code: PdfParseErrorCode, message: string, retryable = false) {
		super(message);
		this.name = "PdfParseError";
		this.code = code;
		this.retryable = retryable;
	}
}

export interface ParsedLine {
	readonly text: string;
	readonly fontSize: number;
	readonly fontFamily?: string;
}

export interface ParsedPage {
	/** One-based page number. */
	readonly pageNumber: number;
	readonly text: string;
	readonly lines: readonly ParsedLine[];
}

export interface ParsedPdf {
	readonly pageCount: number;
	readonly pages: readonly ParsedPage[];
	readonly sections: readonly SectionDraft[];
	readonly warnings: readonly string[];
}

export interface PdfParseInput {
	readonly data: Uint8Array;
	readonly maxPages?: number;
	readonly signal?: AbortSignal;
}

export interface PdfParser {
	readonly id: string;
	readonly version: string;
	parse(input: PdfParseInput): Promise<ParsedPdf>;
}

export const DEFAULT_MAX_PAGES = 500;
