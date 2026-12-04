// Knowledge bases are many-to-many with papers. A paper's parsed chunks and embeddings are global;
// membership only controls which papers a retrieval may see.

export type KnowledgeBasePaperState =
	| "indexed"
	| "partial"
	| "pending"
	| "no_document"
	| "text_only";

export interface KnowledgeBase {
	readonly id: string;
	readonly name: string;
	readonly description?: string;
	readonly createdAt: string;
	readonly updatedAt: string;
}

export interface KnowledgeBasePaper {
	readonly paperId: string;
	readonly paperKey: string;
	readonly title: string;
	readonly addedAt: string;
	readonly documentId?: string;
	readonly chunkCount: number;
	readonly embeddedChunkCount: number;
	readonly state: KnowledgeBasePaperState;
}

export interface KnowledgeBaseSummary extends KnowledgeBase {
	readonly isDefault: boolean;
	readonly paperCount: number;
	readonly indexedPaperCount: number;
	readonly pendingPaperCount: number;
}

export interface KnowledgeBaseDetail extends KnowledgeBase {
	readonly isDefault: boolean;
	readonly papers: readonly KnowledgeBasePaper[];
	readonly paperCount: number;
	readonly indexedPaperCount: number;
	readonly pendingPaperCount: number;
	readonly embeddingEnabled: boolean;
	readonly embeddingModel?: string;
}

export interface KnowledgeBasePaperCounts {
	readonly paperCount: number;
	readonly indexedPaperCount: number;
	readonly pendingPaperCount: number;
}
