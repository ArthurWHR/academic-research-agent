// Retrieval contracts. A hit carries everything a Phase 5 citation needs: stable ids, original
// text, page range, section path and a PDF link.

import type { PaperAuthor } from "./paper.ts";

export interface VectorScanMetrics {
	/** Embedding rows read from SQLite. */
	readonly scanned: number;
	/** Rows with a valid dimension and finite score. */
	readonly scored: number;
	/** Rows skipped because their dimension did not match the query vector. */
	readonly skipped: number;
	/** Wall-clock time for the scan, in milliseconds. */
	readonly durationMs: number;
	/** Candidates returned to the fusion step. */
	readonly candidates: number;
}

export interface RetrievalMetrics {
	readonly ftsCandidates: number;
	readonly ftsDurationMs: number;
	readonly vector?: VectorScanMetrics;
}

export interface RetrievalHit {
	readonly chunkId: string;
	readonly documentId: string;
	readonly fileId?: string;
	readonly paperId: string;
	readonly paperKey: string;
	readonly title: string;
	readonly authors: readonly PaperAuthor[];
	readonly year?: number;
	readonly venue?: string;
	readonly text: string;
	readonly pageStart: number;
	readonly pageEnd: number;
	readonly sectionPath?: string;
	readonly charStart: number;
	readonly charEnd: number;
	/** Reciprocal-rank-fusion score. */
	readonly score: number;
	readonly bm25?: number;
	readonly cosine?: number;
}

export interface RetrievalResult {
	readonly mode: "hybrid" | "fts" | "vector";
	readonly hits: readonly RetrievalHit[];
	readonly warnings: readonly string[];
	readonly metrics: RetrievalMetrics;
}

export interface RetrievalQuery {
	readonly knowledgeBaseId: string;
	readonly text: string;
	/** Final hit count. Defaults to 10. */
	readonly limit?: number;
	/** Optional restriction to specific paper ids. */
	readonly paperIds?: readonly string[];
	readonly signal?: AbortSignal;
}
