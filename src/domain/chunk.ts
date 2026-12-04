// A retrievable slice of one document. Every chunk keeps enough coordinates to render a citation
// and to reopen the PDF at the right page.

export interface ChunkDraft {
	/** Zero-based position within the document. */
	readonly ordinal: number;
	readonly text: string;
	readonly tokenCount: number;
	/** One-based page range covered by this chunk. */
	readonly pageStart: number;
	readonly pageEnd: number;
	/** Human-readable section path, for example `3 Method > 3.2 Retrieval`. */
	readonly sectionPath?: string;
	/** Character offsets in the concatenated document text. */
	readonly charStart: number;
	readonly charEnd: number;
	/** sha256 of the chunk text, used for idempotent updates and caching. */
	readonly contentHash: string;
}

export interface Chunk extends ChunkDraft {
	readonly id: string;
	readonly documentId: string;
	readonly paperId: string;
}
