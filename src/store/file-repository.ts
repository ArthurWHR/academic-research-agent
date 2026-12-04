// One row per downloaded PDF path. Files on disk remain the source of bytes; this table is the
// queryable index that Library, parsing and citation links use.

import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { withTransaction } from "./database.ts";
import { readNumber, readOptionalString, readString } from "./rows.ts";

export interface RecordFileInput {
	readonly paperId: string;
	readonly relativePath: string;
	readonly sha256: string;
	readonly bytes: number;
	readonly sourceUrl: string;
	readonly finalUrl: string;
	readonly license?: string;
	readonly downloadedAt: string;
}

export interface FileRecord {
	readonly id: string;
	readonly paperId: string;
	readonly relativePath: string;
	readonly sha256: string;
	readonly bytes: number;
	readonly sourceUrl: string;
	readonly finalUrl: string;
	readonly license?: string;
	readonly downloadedAt: string;
	readonly deletedAt?: string;
}

export class FileRepository {
	readonly #database: DatabaseSync;

	constructor(database: DatabaseSync) {
		this.#database = database;
	}

	/** Insert or refresh a path. Re-recording an existing path clears its tombstone. */
	record(input: RecordFileInput): FileRecord {
		return withTransaction(this.#database, () => {
			this.#database
				.prepare(
					`INSERT INTO files (
						id, paper_id, relative_path, sha256, bytes, source_url, final_url,
						license, downloaded_at, deleted_at
					) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
					ON CONFLICT(relative_path) DO UPDATE SET
						paper_id = excluded.paper_id,
						sha256 = excluded.sha256,
						bytes = excluded.bytes,
						source_url = excluded.source_url,
						final_url = excluded.final_url,
						license = excluded.license,
						downloaded_at = excluded.downloaded_at,
						deleted_at = NULL`,
				)
				.run(
					randomUUID(),
					input.paperId,
					input.relativePath,
					input.sha256,
					input.bytes,
					input.sourceUrl,
					input.finalUrl,
					input.license ?? null,
					input.downloadedAt,
				);
			const row = this.#database
				.prepare("SELECT * FROM files WHERE relative_path = ?")
				.get(input.relativePath);
			if (row === undefined) throw new Error("File row disappeared after insert");
			return rowToFile(row);
		});
	}

	getById(id: string): FileRecord | undefined {
		const row = this.#database.prepare("SELECT * FROM files WHERE id = ?").get(id);
		return row === undefined ? undefined : rowToFile(row);
	}

	findByRelativePath(relativePath: string): FileRecord | undefined {
		const row = this.#database
			.prepare("SELECT * FROM files WHERE relative_path = ?")
			.get(relativePath);
		return row === undefined ? undefined : rowToFile(row);
	}

	findByPaperId(paperId: string): FileRecord[] {
		return this.#database
			.prepare(
				"SELECT * FROM files WHERE paper_id = ? ORDER BY downloaded_at DESC, id ASC",
			)
			.all(paperId)
			.map(rowToFile);
	}

	findBySha256(sha256: string): FileRecord[] {
		return this.#database
			.prepare("SELECT * FROM files WHERE sha256 = ? ORDER BY downloaded_at DESC")
			.all(sha256)
			.map(rowToFile);
	}

	listActive(limit = 100): FileRecord[] {
		return this.#database
			.prepare(
				"SELECT * FROM files WHERE deleted_at IS NULL ORDER BY downloaded_at DESC LIMIT ?",
			)
			.all(limit)
			.map(rowToFile);
	}

	markDeleted(id: string, deletedAt = new Date().toISOString()): boolean {
		const result = this.#database
			.prepare("UPDATE files SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL")
			.run(deletedAt, id);
		return result.changes > 0;
	}
}

function rowToFile(row: Record<string, unknown>): FileRecord {
	const license = readOptionalString(row, "license");
	const deletedAt = readOptionalString(row, "deleted_at");
	return {
		id: readString(row, "id"),
		paperId: readString(row, "paper_id"),
		relativePath: readString(row, "relative_path"),
		sha256: readString(row, "sha256"),
		bytes: readNumber(row, "bytes"),
		sourceUrl: readString(row, "source_url"),
		finalUrl: readString(row, "final_url"),
		...(license === undefined ? {} : { license }),
		downloadedAt: readString(row, "downloaded_at"),
		...(deletedAt === undefined ? {} : { deletedAt }),
	};
}
