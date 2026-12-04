// Knowledge base membership. Chunks and embeddings are global per paper; membership only decides
// which papers a knowledge base may retrieve.

import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { KnowledgeBase } from "../domain/knowledge-base.ts";
import { withTransaction } from "./database.ts";
import {
	readNumber,
	readOptionalNumber,
	readOptionalString,
	readString,
} from "./rows.ts";

export interface CreateKnowledgeBaseInput {
	readonly name: string;
	readonly description?: string;
}

export interface KnowledgeBasePaperRecord {
	readonly paperId: string;
	readonly paperKey: string;
	readonly title: string;
	readonly addedAt: string;
	readonly documentId?: string;
	readonly chunkCount: number;
	readonly embeddedChunkCount: number;
}

export class KnowledgeBaseRepository {
	readonly #database: DatabaseSync;

	constructor(database: DatabaseSync) {
		this.#database = database;
	}

	create(input: CreateKnowledgeBaseInput): KnowledgeBase {
		const id = randomUUID();
		const now = new Date().toISOString();
		this.#database
			.prepare(
				`INSERT INTO knowledge_bases (id, name, description, created_at, updated_at)
				 VALUES (?, ?, ?, ?, ?)`,
			)
			.run(id, input.name, input.description ?? null, now, now);
		const created = this.get(id);
		if (created === undefined) throw new Error("Knowledge base disappeared after insert");
		return created;
	}

	list(): KnowledgeBase[] {
		return this.#database
			.prepare("SELECT * FROM knowledge_bases ORDER BY updated_at DESC, id ASC")
			.all()
			.map(rowToKnowledgeBase);
	}

	get(id: string): KnowledgeBase | undefined {
		const row = this.#database
			.prepare("SELECT * FROM knowledge_bases WHERE id = ?")
			.get(id);
		return row === undefined ? undefined : rowToKnowledgeBase(row);
	}

	findByName(name: string): KnowledgeBase | undefined {
		const row = this.#database
			.prepare("SELECT * FROM knowledge_bases WHERE name = ? COLLATE NOCASE")
			.get(name);
		return row === undefined ? undefined : rowToKnowledgeBase(row);
	}

	/** Removes the knowledge base and its memberships. Chunks and embeddings are shared, so they stay. */
	remove(id: string): boolean {
		const result = this.#database.prepare("DELETE FROM knowledge_bases WHERE id = ?").run(id);
		return Number(result.changes) > 0;
	}

	/** Idempotent. Returns true when a new membership row was inserted. */
	addPaper(knowledgeBaseId: string, paperId: string): boolean {
		return withTransaction(this.#database, () => {
			const result = this.#database
				.prepare(
					`INSERT OR IGNORE INTO knowledge_base_papers
					 (knowledge_base_id, paper_id, added_at)
					 VALUES (?, ?, ?)`,
				)
				.run(knowledgeBaseId, paperId, new Date().toISOString());
			if (Number(result.changes) > 0) this.#touch(knowledgeBaseId);
			return Number(result.changes) > 0;
		});
	}

	removePaper(knowledgeBaseId: string, paperId: string): boolean {
		return withTransaction(this.#database, () => {
			const result = this.#database
				.prepare(
					"DELETE FROM knowledge_base_papers WHERE knowledge_base_id = ? AND paper_id = ?",
				)
				.run(knowledgeBaseId, paperId);
			if (Number(result.changes) > 0) this.#touch(knowledgeBaseId);
			return Number(result.changes) > 0;
		});
	}

	containsPaper(paperId: string): boolean {
		const row = this.#database
			.prepare("SELECT 1 AS present FROM knowledge_base_papers WHERE paper_id = ? LIMIT 1")
			.get(paperId);
		return row !== undefined;
	}

	contains(knowledgeBaseId: string, paperId: string): boolean {
		const row = this.#database
			.prepare(
				`SELECT 1 AS present FROM knowledge_base_papers
				 WHERE knowledge_base_id = ? AND paper_id = ? LIMIT 1`,
			)
			.get(knowledgeBaseId, paperId);
		return row !== undefined;
	}

	paperIds(knowledgeBaseId: string): string[] {
		return this.#database
			.prepare(
				`SELECT paper_id FROM knowledge_base_papers
				 WHERE knowledge_base_id = ? ORDER BY added_at ASC, paper_id ASC`,
			)
			.all(knowledgeBaseId)
			.map((row) => readString(row, "paper_id"));
	}

	paperCount(knowledgeBaseId: string): number {
		const row = this.#database
			.prepare(
				"SELECT COUNT(*) AS count FROM knowledge_base_papers WHERE knowledge_base_id = ?",
			)
			.get(knowledgeBaseId);
		return row === undefined ? 0 : readNumber(row, "count");
	}

	/** Membership joined with the active document and per-model vector coverage. */
	listPapers(knowledgeBaseId: string, modelKey: string | undefined): KnowledgeBasePaperRecord[] {
		return this.#database
			.prepare(
				`SELECT
					kp.paper_id AS paper_id,
					p.paper_key AS paper_key,
					p.title AS title,
					kp.added_at AS added_at,
					ad.document_id AS document_id,
					d.chunk_count AS chunk_count,
					(
						SELECT COUNT(*) FROM embeddings e
						WHERE e.document_id = ad.document_id AND e.model_key = ?
					) AS embedded_chunk_count
				 FROM knowledge_base_papers kp
				 JOIN papers p ON p.id = kp.paper_id
				 LEFT JOIN active_documents ad ON ad.paper_id = kp.paper_id
				 LEFT JOIN documents d ON d.id = ad.document_id
				 WHERE kp.knowledge_base_id = ?
				 ORDER BY kp.added_at DESC, p.title ASC`,
			)
			.all(modelKey ?? "", knowledgeBaseId)
			.map((row) => {
				const documentId = readOptionalString(row, "document_id");
				return {
					paperId: readString(row, "paper_id"),
					paperKey: readString(row, "paper_key"),
					title: readString(row, "title"),
					addedAt: readString(row, "added_at"),
					...(documentId === undefined ? {} : { documentId }),
					chunkCount: readOptionalNumber(row, "chunk_count") ?? 0,
					embeddedChunkCount: readNumber(row, "embedded_chunk_count"),
				};
			});
	}

	/** Documents currently eligible for retrieval in this knowledge base. */
	activeDocumentIds(knowledgeBaseId: string): string[] {
		return this.#database
			.prepare(
				`SELECT ad.document_id AS document_id
				 FROM knowledge_base_papers kp
				 JOIN active_documents ad ON ad.paper_id = kp.paper_id
				 WHERE kp.knowledge_base_id = ?`,
			)
			.all(knowledgeBaseId)
			.map((row) => readString(row, "document_id"));
	}

	#touch(id: string): void {
		this.#database
			.prepare("UPDATE knowledge_bases SET updated_at = ? WHERE id = ?")
			.run(new Date().toISOString(), id);
	}
}

function rowToKnowledgeBase(row: Record<string, unknown>): KnowledgeBase {
	const description = readOptionalString(row, "description");
	return {
		id: readString(row, "id"),
		name: readString(row, "name"),
		...(description === undefined ? {} : { description }),
		createdAt: readString(row, "created_at"),
		updatedAt: readString(row, "updated_at"),
	};
}
