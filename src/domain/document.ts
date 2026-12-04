// A parsed PDF. A document is a versioned derivative of one file: the same bytes can be parsed
// again by a newer parser without losing the previous result.

export type DocumentStatus =
	| "queued"
	| "running"
	| "ready"
	| "partial"
	| "failed"
	| "unsupported";

export interface DocumentError {
	readonly code: string;
	readonly message: string;
	readonly retryable: boolean;
}

export interface Document {
	readonly id: string;
	readonly paperId: string;
	readonly fileId: string;
	readonly sha256: string;
	readonly parser: string;
	readonly parserVersion: string;
	readonly chunkerVersion: string;
	readonly status: DocumentStatus;
	readonly pageCount?: number;
	readonly chunkCount: number;
	readonly warnings: readonly string[];
	readonly error?: DocumentError;
	readonly parsedAt?: string;
}

export interface DocumentPage {
	readonly documentId: string;
	/** One-based page number. */
	readonly pageNumber: number;
	readonly text: string;
}

export interface DocumentPageDraft {
	/** One-based page number. */
	readonly pageNumber: number;
	readonly text: string;
}

export interface DocumentSection {
	readonly id: string;
	readonly documentId: string;
	readonly heading: string;
	readonly level: number;
	readonly pageStart: number;
	readonly pageEnd: number;
	readonly ordinal: number;
}

export interface SectionDraft {
	readonly heading: string;
	readonly level: number;
	readonly pageStart: number;
	readonly pageEnd: number;
	readonly ordinal: number;
}

/** The parser's output before chunking. Page numbers are always preserved. */
export interface ParsedDocument {
	readonly pages: readonly DocumentPageDraft[];
	readonly sections: readonly SectionDraft[];
	readonly pageCount: number;
	readonly warnings: readonly string[];
}
