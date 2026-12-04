// Stored vectors. Each chunk is embedded once per canonical model key, so multiple knowledge bases
// share the work and switching models never overwrites another model's vectors.

import type { DatabaseSync } from "node:sqlite";
import { withTransaction } from "./database.ts";
import { readNumber, readString } from "./rows.ts";

export interface EmbeddingInput {
	readonly chunkId: string;
	readonly paperId: string;
	readonly documentId: string;
	readonly modelKey: string;
	readonly vector: Float32Array;
}

export interface StoredEmbedding {
	readonly chunkId: string;
	readonly vector: Float32Array;
	readonly dimensions: number;
}

export class EmbeddingRepository {
	readonly #database: DatabaseSync;

	constructor(database: DatabaseSync) {
		this.#database = database;
	}

	upsertMany(items: readonly EmbeddingInput[]): number {
		if (items.length === 0) return 0;
		return withTransaction(this.#database, () => {
			const statement = this.#database.prepare(
				`INSERT INTO embeddings (
					chunk_id, paper_id, document_id, model_key, dimensions, vector, created_at
				) VALUES (?, ?, ?, ?, ?, ?, ?)
				ON CONFLICT(chunk_id, model_key) DO UPDATE SET
					paper_id = excluded.paper_id,
					document_id = excluded.document_id,
					dimensions = excluded.dimensions,
					vector = excluded.vector,
					created_at = excluded.created_at`,
			);
			const now = new Date().toISOString();
			let written = 0;
			for (const item of items) {
				const dimensions = item.vector.length;
				if (dimensions === 0) {
					throw new Error(`Embedding for chunk ${item.chunkId} is empty`);
				}
				statement.run(
					item.chunkId,
					item.paperId,
					item.documentId,
					item.modelKey,
					dimensions,
					toBlob(item.vector),
					now,
				);
				written += 1;
			}
			return written;
		});
	}

	embeddedChunkIds(modelKey: string, documentId: string): Set<string> {
		const rows = this.#database
			.prepare(
				"SELECT chunk_id FROM embeddings WHERE model_key = ? AND document_id = ?",
			)
			.all(modelKey, documentId);
		return new Set(rows.map((row) => readString(row, "chunk_id")));
	}

	countForDocument(modelKey: string, documentId: string): number {
		const row = this.#database
			.prepare(
				"SELECT COUNT(*) AS count FROM embeddings WHERE model_key = ? AND document_id = ?",
			)
			.get(modelKey, documentId);
		return row === undefined ? 0 : readNumber(row, "count");
	}

	countForKnowledgeBase(modelKey: string, knowledgeBaseId: string): number {
		const row = this.#database
			.prepare(
				`SELECT COUNT(*) AS count
				 FROM embeddings e
				 JOIN knowledge_base_papers kp ON kp.paper_id = e.paper_id
				 JOIN active_documents ad ON ad.document_id = e.document_id
				 WHERE e.model_key = ? AND kp.knowledge_base_id = ?`,
			)
			.get(modelKey, knowledgeBaseId);
		return row === undefined ? 0 : readNumber(row, "count");
	}

	/**
	 * Streams vectors that are currently eligible for retrieval. Iteration keeps memory bounded;
	 * the caller only holds the top candidates.
	 */
	*iterateForKnowledgeBase(
		modelKey: string,
		knowledgeBaseId: string,
	): Generator<StoredEmbedding> {
		const rows = this.#database
			.prepare(
				`SELECT e.chunk_id AS chunk_id, e.vector AS vector, e.dimensions AS dimensions
				 FROM embeddings e
				 JOIN knowledge_base_papers kp ON kp.paper_id = e.paper_id
				 JOIN active_documents ad ON ad.document_id = e.document_id
				 WHERE e.model_key = ? AND kp.knowledge_base_id = ?`,
			)
			.iterate(modelKey, knowledgeBaseId);
		for (const row of rows) {
			const dimensions = readNumber(row, "dimensions");
			yield {
				chunkId: readString(row, "chunk_id"),
				dimensions,
				vector: fromBlob(row.vector, dimensions),
			};
		}
	}

	deleteForPaperModel(paperId: string, modelKey: string): number {
		const result = this.#database
			.prepare("DELETE FROM embeddings WHERE paper_id = ? AND model_key = ?")
			.run(paperId, modelKey);
		return Number(result.changes);
	}
}

function toBlob(vector: Float32Array): Buffer {
	return Buffer.from(new Uint8Array(vector.buffer, vector.byteOffset, vector.byteLength));
}

function fromBlob(value: unknown, dimensions: number): Float32Array {
	if (!(value instanceof Uint8Array)) {
		throw new Error("Stored embedding is not a BLOB");
	}
	if (dimensions <= 0 || value.byteLength !== dimensions * 4) {
		throw new Error(
			`Stored embedding has ${value.byteLength} bytes, expected ${dimensions * 4}`,
		);
	}
	const copy = new Uint8Array(value.byteLength);
	copy.set(value);
	return new Float32Array(copy.buffer, 0, dimensions);
}
