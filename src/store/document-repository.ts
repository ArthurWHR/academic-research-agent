// Versioned parsed documents and their chunks. The same bytes can be parsed by a newer parser
// without losing the previous result; the unique key is the content + pipeline versions.

import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { Chunk, ChunkDraft } from "../domain/chunk.ts";
import type {
	Document,
	DocumentError,
	DocumentPageDraft,
	DocumentStatus,
	SectionDraft,
} from "../domain/document.ts";
import { withTransaction } from "./database.ts";
import {
	parseJson,
	readNumber,
	readOptionalNumber,
	readOptionalString,
	readString,
} from "./rows.ts";

export interface ReplaceDocumentInput {
	readonly paperId: string;
	readonly fileId: string;
	readonly sha256: string;
	readonly parser: string;
	readonly parserVersion: string;
	readonly chunkerVersion: string;
	readonly pageCount: number;
	readonly pages: readonly DocumentPageDraft[];
	readonly sections: readonly SectionDraft[];
	readonly chunks: readonly ChunkDraft[];
	readonly warnings?: readonly string[];
}

export interface MarkDocumentRunningInput {
	readonly paperId: string;
	readonly fileId: string;
	readonly sha256: string;
	readonly parser: string;
	readonly parserVersion: string;
	readonly chunkerVersion: string;
}

export interface MarkDocumentFailedInput {
	readonly paperId: string;
	readonly fileId: string;
	readonly sha256: string;
	readonly parser: string;
	readonly parserVersion: string;
	readonly chunkerVersion: string;
	readonly error: DocumentError;
}

export class DocumentRepository {
	readonly #database: DatabaseSync;

	constructor(database: DatabaseSync) {
		this.#database = database;
	}

	findByKey(
		paperId: string,
		sha256: string,
		parserVersion: string,
		chunkerVersion: string,
	): Document | undefined {
		const row = this.#database
			.prepare(
				`SELECT * FROM documents
				 WHERE paper_id = ? AND sha256 = ? AND parser_version = ? AND chunker_version = ?`,
			)
			.get(paperId, sha256, parserVersion, chunkerVersion);
		return row === undefined ? undefined : rowToDocument(row);
	}

	getById(id: string): Document | undefined {
		const row = this.#database.prepare("SELECT * FROM documents WHERE id = ?").get(id);
		return row === undefined ? undefined : rowToDocument(row);
	}

	findByPaperId(paperId: string): Document | undefined {
		const row = this.#database
			.prepare(
				`SELECT * FROM documents WHERE paper_id = ?
				ORDER BY CASE WHEN status = 'ready' THEN 0 ELSE 1 END,
					created_at DESC, rowid DESC
				 LIMIT 1`,
			)
			.get(paperId);
		return row === undefined ? undefined : rowToDocument(row);
	}

	findByFileId(fileId: string): Document | undefined {
		const row = this.#database
			.prepare(
				"SELECT * FROM documents WHERE file_id = ? ORDER BY updated_at DESC, id ASC LIMIT 1",
			)
			.get(fileId);
		return row === undefined ? undefined : rowToDocument(row);
	}

	replaceParsed(input: ReplaceDocumentInput): Document {
		return withTransaction(this.#database, () => {
			const existing = this.findByKey(
				input.paperId,
				input.sha256,
				input.parserVersion,
				input.chunkerVersion,
			);
			const id = existing?.id ?? randomUUID();
			const now = new Date().toISOString();
			const warnings = input.warnings ?? [];
			if (existing === undefined) {
				this.#database
					.prepare(
						`INSERT INTO documents (
							id, paper_id, file_id, sha256, parser, parser_version, chunker_version,
							status, page_count, chunk_count, warnings_json, error_json,
							created_at, updated_at, parsed_at
						) VALUES (?, ?, ?, ?, ?, ?, ?, 'ready', ?, ?, ?, NULL, ?, ?, ?)`,
					)
					.run(
						id,
						input.paperId,
						input.fileId,
						input.sha256,
						input.parser,
						input.parserVersion,
						input.chunkerVersion,
						input.pageCount,
						input.chunks.length,
						JSON.stringify(warnings),
						now,
						now,
						now,
					);
			} else {
				this.#database
					.prepare(
						"DELETE FROM document_pages WHERE document_id = ?",
					)
					.run(id);
				this.#database.prepare("DELETE FROM sections WHERE document_id = ?").run(id);
				this.#database.prepare("DELETE FROM chunks WHERE document_id = ?").run(id);
				this.#database
					.prepare(
						`UPDATE documents SET
							paper_id = ?, file_id = ?, status = 'ready', page_count = ?,
							chunk_count = ?, warnings_json = ?, error_json = NULL,
							updated_at = ?, parsed_at = ?
						 WHERE id = ?`,
					)
					.run(
						input.paperId,
						input.fileId,
						input.pageCount,
						input.chunks.length,
						JSON.stringify(warnings),
						now,
						now,
						id,
					);
			}

			const insertPage = this.#database.prepare(
				"INSERT INTO document_pages (document_id, page_number, text) VALUES (?, ?, ?)",
			);
			for (const page of input.pages) {
				insertPage.run(id, page.pageNumber, page.text);
			}

			const insertSection = this.#database.prepare(
				`INSERT INTO sections (
					id, document_id, heading, level, page_start, page_end, ordinal
				) VALUES (?, ?, ?, ?, ?, ?, ?)`,
			);
			for (const section of input.sections) {
				insertSection.run(
					randomUUID(),
					id,
					section.heading,
					section.level,
					section.pageStart,
					section.pageEnd,
					section.ordinal,
				);
			}

			const insertChunk = this.#database.prepare(
				`INSERT INTO chunks (
					id, document_id, paper_id, ordinal, text, token_count,
					page_start, page_end, section_path, char_start, char_end, content_hash
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			);
			for (const chunk of input.chunks) {
				insertChunk.run(
					randomUUID(),
					id,
					input.paperId,
					chunk.ordinal,
					chunk.text,
					chunk.tokenCount,
					chunk.pageStart,
					chunk.pageEnd,
					chunk.sectionPath ?? null,
					chunk.charStart,
					chunk.charEnd,
					chunk.contentHash,
				);
			}

			const document = this.getById(id);
			if (document === undefined) throw new Error("Document disappeared after insert");
			return document;
		});
	}

	markRunning(input: MarkDocumentRunningInput): Document {
		return withTransaction(this.#database, () => {
			const existing = this.findByKey(
				input.paperId,
				input.sha256,
				input.parserVersion,
				input.chunkerVersion,
			);
			// Keep a good result visible while a forced reparse is in progress.
			if (existing?.status === "ready") return existing;
			const id = existing?.id ?? randomUUID();
			const now = new Date().toISOString();
			if (existing === undefined) {
				this.#database
					.prepare(
						`INSERT INTO documents (
							id, paper_id, file_id, sha256, parser, parser_version, chunker_version,
							status, page_count, chunk_count, warnings_json, error_json,
							created_at, updated_at, parsed_at
						) VALUES (?, ?, ?, ?, ?, ?, ?, 'running', NULL, 0, '[]', NULL, ?, ?, NULL)`,
					)
					.run(
						id,
						input.paperId,
						input.fileId,
						input.sha256,
						input.parser,
						input.parserVersion,
						input.chunkerVersion,
						now,
						now,
					);
			} else {
				this.#database
					.prepare(
						"UPDATE documents SET status = 'running', error_json = NULL, updated_at = ? WHERE id = ?",
					)
					.run(now, id);
			}
			const document = this.getById(id);
			if (document === undefined) throw new Error("Document disappeared after start");
			return document;
		});
	}

	markFailed(input: MarkDocumentFailedInput): Document {
		return withTransaction(this.#database, () => {
			const existing = this.findByKey(
				input.paperId,
				input.sha256,
				input.parserVersion,
				input.chunkerVersion,
			);
			// A failed reparse must not destroy a good previous result.
			if (existing?.status === "ready") return existing;
			const id = existing?.id ?? randomUUID();
			const now = new Date().toISOString();
			if (existing === undefined) {
				this.#database
					.prepare(
						`INSERT INTO documents (
							id, paper_id, file_id, sha256, parser, parser_version, chunker_version,
							status, page_count, chunk_count, warnings_json, error_json,
							created_at, updated_at, parsed_at
						) VALUES (?, ?, ?, ?, ?, ?, ?, 'failed', NULL, 0, '[]', ?, ?, ?, NULL)`,
					)
					.run(
						id,
						input.paperId,
						input.fileId,
						input.sha256,
						input.parser,
						input.parserVersion,
						input.chunkerVersion,
						JSON.stringify(input.error),
						now,
						now,
					);
			} else {
				this.#database
					.prepare(
						`UPDATE documents SET
							status = 'failed', error_json = ?, chunk_count = 0, updated_at = ?
						 WHERE id = ?`,
					)
					.run(JSON.stringify(input.error), now, id);
			}
			const document = this.getById(id);
			if (document === undefined) throw new Error("Document disappeared after failure");
			return document;
		});
	}

	getChunks(documentId: string): Chunk[] {
		return this.#database
			.prepare("SELECT * FROM chunks WHERE document_id = ? ORDER BY ordinal ASC")
			.all(documentId)
			.map(rowToChunk);
	}

	getChunksByIds(ids: readonly string[]): Chunk[] {
		const unique = [...new Set(ids)];
		if (unique.length === 0) return [];
		const placeholders = unique.map(() => "?").join(", ");
		return this.#database
			.prepare(`SELECT * FROM chunks WHERE id IN (${placeholders})`)
			.all(...unique)
			.map(rowToChunk);
	}

	getChunksByPaper(paperId: string): Chunk[] {
		const document = this.findByPaperId(paperId);
		return document === undefined ? [] : this.getChunks(document.id);
	}

	countChunks(documentId: string): number {
		const row = this.#database
			.prepare("SELECT COUNT(*) AS count FROM chunks WHERE document_id = ?")
			.get(documentId);
		return row === undefined ? 0 : readNumber(row, "count");
	}
}

function rowToDocument(row: Record<string, unknown>): Document {
	const pageCount = readOptionalNumber(row, "page_count");
	const parsedAt = readOptionalString(row, "parsed_at");
	const error = parseJson<DocumentError | undefined>(row.error_json, undefined);
	const warnings = parseJson<string[]>(row.warnings_json, []);
	return {
		id: readString(row, "id"),
		paperId: readString(row, "paper_id"),
		fileId: readString(row, "file_id"),
		sha256: readString(row, "sha256"),
		parser: readString(row, "parser"),
		parserVersion: readString(row, "parser_version"),
		chunkerVersion: readString(row, "chunker_version"),
		status: readString(row, "status") as DocumentStatus,
		...(pageCount === undefined ? {} : { pageCount }),
		chunkCount: readNumber(row, "chunk_count"),
		warnings,
		...(error === undefined ? {} : { error }),
		...(parsedAt === undefined ? {} : { parsedAt }),
	};
}

function rowToChunk(row: Record<string, unknown>): Chunk {
	const sectionPath = readOptionalString(row, "section_path");
	return {
		id: readString(row, "id"),
		documentId: readString(row, "document_id"),
		paperId: readString(row, "paper_id"),
		ordinal: readNumber(row, "ordinal"),
		text: readString(row, "text"),
		tokenCount: readNumber(row, "token_count"),
		pageStart: readNumber(row, "page_start"),
		pageEnd: readNumber(row, "page_end"),
		...(sectionPath === undefined ? {} : { sectionPath }),
		charStart: readNumber(row, "char_start"),
		charEnd: readNumber(row, "char_end"),
		contentHash: readString(row, "content_hash"),
	};
}
