// Read-side queries for retrieval. Both the keyword and vector paths are restricted to papers in
// the knowledge base and to each paper's active document.

import type { DatabaseSync } from "node:sqlite";
import { readNumber, readString } from "./rows.ts";

export interface FtsCandidate {
	readonly chunkId: string;
	readonly paperId: string;
	readonly documentId: string;
	/** FTS5 BM25 score; lower is better. */
	readonly rank: number;
}

export class RetrievalRepository {
	readonly #database: DatabaseSync;

	constructor(database: DatabaseSync) {
		this.#database = database;
	}

	searchFts(knowledgeBaseId: string, match: string, limit: number): FtsCandidate[] {
		if (match.length === 0 || limit <= 0) return [];
		return this.#database
			.prepare(
				`SELECT
					c.id AS chunk_id,
					c.paper_id AS paper_id,
					c.document_id AS document_id,
					bm25(chunks_fts) AS rank
				 FROM chunks_fts
				 JOIN chunks c ON c.pk = chunks_fts.rowid
				 JOIN knowledge_base_papers kp
					ON kp.paper_id = c.paper_id AND kp.knowledge_base_id = ?
				 JOIN active_documents ad ON ad.document_id = c.document_id
				 WHERE chunks_fts MATCH ?
				 ORDER BY rank ASC
				 LIMIT ?`,
			)
			.all(knowledgeBaseId, match, limit)
			.map((row) => ({
				chunkId: readString(row, "chunk_id"),
				paperId: readString(row, "paper_id"),
				documentId: readString(row, "document_id"),
				rank: readNumber(row, "rank"),
			}));
	}
}
