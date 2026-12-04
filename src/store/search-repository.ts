// Durable search snapshots. Candidate ids are opaque; the URLs stay in this table and are never
// returned to a browser or a model.

import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
	CreateSearchSnapshotInput,
	PersistedCandidate,
	SearchSnapshot,
} from "../domain/search-snapshot.ts";
import { parseJson, readNumber, readOptionalString, readString } from "./rows.ts";
import type { PaperRepository } from "./paper-repository.ts";
import { withTransaction } from "./database.ts";

export const DEFAULT_SEARCH_SNAPSHOT_TTL_MS = 24 * 60 * 60 * 1000;

export class SearchRepository {
	readonly #database: DatabaseSync;
	readonly #papers: PaperRepository;

	constructor(database: DatabaseSync, papers: PaperRepository) {
		this.#database = database;
		this.#papers = papers;
	}

	create(input: CreateSearchSnapshotInput): SearchSnapshot {
		return withTransaction(this.#database, () => {
			const id = randomUUID();
			const now = Date.now();
			const createdAt = new Date(now).toISOString();
			const expiresAt = new Date(
				now + (input.ttlMs ?? DEFAULT_SEARCH_SNAPSHOT_TTL_MS),
			).toISOString();
			this.#database
				.prepare(
					"INSERT INTO searches (id, query_json, created_at, expires_at) VALUES (?, ?, ?, ?)",
				)
				.run(id, JSON.stringify(input.query), createdAt, expiresAt);

			let displayOrder = 0;
			for (const paper of input.papers) {
				const stored = this.#papers.upsert(paper);
				this.#database
					.prepare(
						"INSERT INTO search_papers (search_id, paper_id, display_order) VALUES (?, ?, ?)",
					)
					.run(id, stored.id, displayOrder);
				displayOrder += 1;
				for (const candidate of paper.pdfCandidates) {
					this.#database
						.prepare(
							`INSERT INTO search_candidates (
								id, search_id, paper_id, url, source, license, version, display_order
							) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
						)
						.run(
							randomUUID(),
							id,
							stored.id,
							candidate.url,
							candidate.source,
							candidate.license ?? null,
							candidate.version ?? null,
							displayOrder,
						);
					displayOrder += 1;
				}
			}

			const snapshot = this.#load(id, true);
			if (snapshot === undefined) throw new Error("Search snapshot disappeared after insert");
			return snapshot;
		});
	}

	get(id: string): SearchSnapshot | undefined {
		return this.#load(id, false);
	}

	candidate(id: string): PersistedCandidate | undefined {
		const row = this.#database
			.prepare(
				`${CANDIDATE_SELECT}
				 JOIN searches s ON s.id = c.search_id
				 WHERE c.id = ? AND s.expires_at > ?`,
			)
			.get(id, new Date().toISOString());
		return row === undefined ? undefined : rowToCandidate(row);
	}

	deleteExpired(now = new Date().toISOString()): number {
		const result = this.#database
			.prepare("DELETE FROM searches WHERE expires_at <= ?")
			.run(now);
		return Number(result.changes);
	}

	#load(id: string, includeExpired: boolean): SearchSnapshot | undefined {
		const search = this.#database
			.prepare("SELECT * FROM searches WHERE id = ?")
			.get(id);
		if (search === undefined) return undefined;
		const expiresAt = readString(search, "expires_at");
		if (!includeExpired && expiresAt <= new Date().toISOString()) return undefined;

		const paperIds = this.#database
			.prepare(
				`SELECT paper_id
				 FROM search_papers
				 WHERE search_id = ?
				 ORDER BY display_order ASC`,
			)
			.all(id)
			.map((row) => readString(row, "paper_id"));

		const candidates = this.#database
			.prepare(`${CANDIDATE_SELECT} WHERE c.search_id = ? ORDER BY c.display_order ASC`)
			.all(id)
			.map(rowToCandidate);

		return {
			id,
			query: parseJson(readString(search, "query_json"), { text: "" }),
			createdAt: readString(search, "created_at"),
			expiresAt,
			papers: this.#papers.getManyByIds(paperIds),
			candidates,
		};
	}
}

const CANDIDATE_SELECT = `
	SELECT
		c.id, c.search_id, c.paper_id, c.url, c.source, c.license, c.version, c.display_order,
		p.paper_key, p.title AS paper_title
	FROM search_candidates c
	JOIN papers p ON p.id = c.paper_id
`;

function rowToCandidate(row: Record<string, unknown>): PersistedCandidate {
	const license = readOptionalString(row, "license");
	const version = readOptionalString(row, "version");
	return {
		id: readString(row, "id"),
		searchId: readString(row, "search_id"),
		paperId: readString(row, "paper_id"),
		paperKey: readString(row, "paper_key"),
		title: readString(row, "paper_title"),
		url: readString(row, "url"),
		source: readString(row, "source"),
		...(license === undefined ? {} : { license }),
		...(version === "published" || version === "preprint" || version === "unknown"
			? { version }
			: {}),
		displayOrder: readNumber(row, "display_order"),
	};
}
