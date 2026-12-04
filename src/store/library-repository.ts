// Library membership is separate from download state: a paper can be saved before it has a file.

import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { DocumentError, DocumentStatus } from "../domain/document.ts";
import type { LibraryItem } from "../domain/library.ts";
import type { PaperAuthor } from "../domain/paper.ts";
import { withTransaction } from "./database.ts";
import {
	parseJson,
	readOptionalNumber,
	readOptionalString,
	readString,
} from "./rows.ts";

export interface AddLibraryItemOptions {
	readonly notes?: string;
	readonly tags?: readonly string[];
}

export class LibraryRepository {
	readonly #database: DatabaseSync;

	constructor(database: DatabaseSync) {
		this.#database = database;
	}

	add(paperId: string, options: AddLibraryItemOptions = {}): LibraryItem {
		return withTransaction(this.#database, () => {
			const existing = this.#database
				.prepare("SELECT * FROM library_items WHERE paper_id = ?")
				.get(paperId);
			const tags = options.tags ?? parseJson<string[]>(existing?.tags_json, []);
			const notes = options.notes ?? readOptionalString(existing ?? {}, "notes") ?? null;
			const now = new Date().toISOString();
			this.#database
				.prepare(
					`INSERT INTO library_items (id, paper_id, notes, tags_json, added_at, removed_at)
					 VALUES (?, ?, ?, ?, ?, NULL)
					 ON CONFLICT(paper_id) DO UPDATE SET
						notes = excluded.notes,
						tags_json = excluded.tags_json,
						removed_at = NULL`,
				)
				.run(randomUUID(), paperId, notes, JSON.stringify(tags), now);
			const item = this.getByPaperId(paperId);
			if (item === undefined) throw new Error("Library item disappeared after insert");
			return item;
		});
	}

	getByPaperId(paperId: string): LibraryItem | undefined {
		const row = this.#database
			.prepare(`${LIBRARY_SELECT} WHERE li.paper_id = ? AND li.removed_at IS NULL`)
			.get(paperId);
		return row === undefined ? undefined : rowToLibraryItem(row);
	}

	list(options: { readonly includeRemoved?: boolean; readonly limit?: number } = {}): LibraryItem[] {
		const includeRemoved = options.includeRemoved === true;
		const rows = this.#database
			.prepare(
				`${LIBRARY_SELECT}
				 ${includeRemoved ? "" : "WHERE li.removed_at IS NULL"}
				 ORDER BY li.added_at DESC, li.id ASC
				 LIMIT ?`,
			)
			.all(options.limit ?? 500);
		return rows.map(rowToLibraryItem);
	}

	/** Soft delete. Files are removed by the service that owns file cleanup. */
	remove(paperId: string, removedAt = new Date().toISOString()): boolean {
		const result = this.#database
			.prepare(
				"UPDATE library_items SET removed_at = ? WHERE paper_id = ? AND removed_at IS NULL",
			)
			.run(removedAt, paperId);
		return result.changes > 0;
	}
}

const LIBRARY_SELECT = `
	SELECT
		li.id AS library_id,
		li.paper_id AS library_paper_id,
		li.notes AS library_notes,
		li.tags_json AS library_tags_json,
		li.added_at AS library_added_at,
		li.removed_at AS library_removed_at,
		p.paper_key AS paper_key,
		p.title AS paper_title,
		p.authors_json AS paper_authors_json,
		p.year AS paper_year,
		p.venue AS paper_venue,
		f.id AS file_id,
		f.relative_path AS file_relative_path,
		f.sha256 AS file_sha256,
		f.bytes AS file_bytes,
		f.downloaded_at AS file_downloaded_at,
		d.id AS document_id,
		d.status AS document_status,
		d.page_count AS document_page_count,
		d.chunk_count AS document_chunk_count,
		d.error_json AS document_error_json
	FROM library_items li
	JOIN papers p ON p.id = li.paper_id
	LEFT JOIN files f ON f.id = (
		SELECT id FROM files
		WHERE paper_id = p.id AND deleted_at IS NULL
		ORDER BY downloaded_at DESC, id ASC
		LIMIT 1
	)
	LEFT JOIN documents d ON d.id = (
		SELECT id FROM documents
		WHERE paper_id = p.id
		ORDER BY CASE WHEN status = 'ready' THEN 0 ELSE 1 END,
			created_at DESC, rowid DESC
		LIMIT 1
	)
`;

function rowToLibraryItem(row: Record<string, unknown>): LibraryItem {
	const year = readOptionalNumber(row, "paper_year");
	const venue = readOptionalString(row, "paper_venue");
	const notes = readOptionalString(row, "library_notes");
	const fileId = readOptionalString(row, "file_id");
	const file =
		fileId === undefined
			? undefined
			: {
					id: fileId,
					relativePath: readString(row, "file_relative_path"),
					sha256: readString(row, "file_sha256"),
					bytes: readOptionalNumber(row, "file_bytes") ?? 0,
					downloadedAt: readString(row, "file_downloaded_at"),
				};
	const documentId = readOptionalString(row, "document_id");
	const documentStatus = readOptionalString(row, "document_status");
	const documentPageCount = readOptionalNumber(row, "document_page_count");
	const documentError = parseJson<DocumentError | undefined>(
		row.document_error_json,
		undefined,
	);
	const document =
		documentId === undefined || documentStatus === undefined
			? undefined
			: {
					id: documentId,
					status: documentStatus as DocumentStatus,
					...(documentPageCount === undefined
						? {}
						: { pageCount: documentPageCount }),
					chunkCount: readOptionalNumber(row, "document_chunk_count") ?? 0,
					...(documentError === undefined ? {} : { error: documentError }),
				};
	return {
		id: readString(row, "library_id"),
		paperId: readString(row, "library_paper_id"),
		paperKey: readString(row, "paper_key"),
		title: readString(row, "paper_title"),
		authors: parseJson<PaperAuthor[]>(row.paper_authors_json, []),
		...(year === undefined ? {} : { year }),
		...(venue === undefined ? {} : { venue }),
		tags: parseJson<string[]>(row.library_tags_json, []),
		...(notes === undefined ? {} : { notes }),
		addedAt: readString(row, "library_added_at"),
		...(file === undefined ? {} : { file }),
		...(document === undefined ? {} : { document }),
	};
}
