// Storage for paper metadata. `papers.paper_key` is the canonical key; `paper_keys` keeps every
// alias so a paper that later gains a DOI is still found by its old title key.

import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { paperKey, paperStrongKeys, paperTitleKey } from "../domain/identifiers.ts";
import type {
	Paper,
	PaperAuthor,
	PaperIdentifiers,
	PaperProvenance,
	PdfCandidate,
} from "../domain/paper.ts";
import { withTransaction } from "./database.ts";
import {
	parseJson,
	readNumber,
	readOptionalBoolean,
	readOptionalNumber,
	readOptionalString,
	readString,
	toSqlBoolean,
} from "./rows.ts";

export interface StoredPaper {
	readonly id: string;
	readonly paperKey: string;
	readonly created: boolean;
}

export class PaperRepository {
	readonly #database: DatabaseSync;

	constructor(database: DatabaseSync) {
		this.#database = database;
	}

	upsert(paper: Paper): StoredPaper {
		return withTransaction(this.#database, () => this.#upsert(paper));
	}

	findByKey(key: string): Paper | undefined {
		const row = this.#database
			.prepare(
				`SELECT p.* FROM papers p
				 JOIN paper_keys k ON k.paper_id = p.id
				 WHERE k.key = ?
				 LIMIT 1`,
			)
			.get(key);
		return row === undefined ? undefined : rowToPaper(row);
	}

	getById(id: string): Paper | undefined {
		const row = this.#database.prepare("SELECT * FROM papers WHERE id = ?").get(id);
		return row === undefined ? undefined : rowToPaper(row);
	}

	findStoredByKey(key: string): StoredPaper | undefined {
		const row = this.#database
			.prepare(
				`SELECT p.id, p.paper_key FROM papers p
				 JOIN paper_keys k ON k.paper_id = p.id
				 WHERE k.key = ?
				 LIMIT 1`,
			)
			.get(key);
		return row === undefined
			? undefined
			: { id: readString(row, "id"), paperKey: readString(row, "paper_key"), created: false };
	}

	getManyByIds(ids: readonly string[]): Paper[] {
		if (ids.length === 0) return [];
		const uniqueIds = [...new Set(ids)];
		const placeholders = uniqueIds.map(() => "?").join(", ");
		const rows = this.#database
			.prepare(`SELECT * FROM papers WHERE id IN (${placeholders})`)
			.all(...uniqueIds);
		const byId = new Map(rows.map((row) => [readString(row, "id"), rowToPaper(row)]));
		return uniqueIds.flatMap((id) => {
			const paper = byId.get(id);
			return paper === undefined ? [] : [paper];
		});
	}

	list(limit = 100): Paper[] {
		const rows = this.#database
			.prepare("SELECT * FROM papers ORDER BY updated_at DESC, id ASC LIMIT ?")
			.all(limit);
		return rows.map(rowToPaper);
	}

	count(): number {
		const row = this.#database.prepare("SELECT COUNT(*) AS count FROM papers").get();
		return row === undefined ? 0 : readNumber(row, "count");
	}

	#upsert(paper: Paper): StoredPaper {
		const now = new Date().toISOString();
		const incomingKeys = uniqueKeys([paper.key, ...paperStrongKeys(paper)]);
		let existingRow: Record<string, unknown> | undefined =
			incomingKeys.length === 0
				? undefined
				: this.#database
						.prepare(
							`SELECT p.* FROM papers p
							 JOIN paper_keys k ON k.paper_id = p.id
							 WHERE k.key IN (${incomingKeys.map(() => "?").join(", ")})
							 LIMIT 1`,
						)
						.get(...incomingKeys);
		// A record that now has a DOI may still be the same paper that was stored earlier by title.
		// Only match an existing record that has no strong identifier of its own, so two papers that
		// merely share a title stay separate.
		if (existingRow === undefined) {
			const titleKeys = titleKeysFor(paper);
			if (titleKeys.length > 0) existingRow = this.#findUnidentifiedByTitleKey(titleKeys);
		}
		const existing = existingRow === undefined ? undefined : rowToPaper(existingRow);
		const merged = existing === undefined ? paper : mergePaper(existing, paper);
		const id =
			existing === undefined || existingRow === undefined
				? randomUUID()
				: readString(existingRow, "id");
		let canonicalKey = merged.key;

		if (existing === undefined || existingRow === undefined) {
			this.#database
				.prepare(
					`INSERT INTO papers (
						id, paper_key, title, abstract, year, venue, publication_date,
						citation_count, reference_count, influential_citation_count,
						is_open_access, identifiers_json, authors_json, pdf_candidates_json,
						fields_json, provenance_json, created_at, updated_at
					) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				)
				.run(
					id,
					merged.key,
					merged.title,
					nullable(merged.abstract),
					nullable(merged.year),
					nullable(merged.venue),
					nullable(merged.publicationDate),
					nullable(merged.citationCount),
					nullable(merged.referenceCount),
					nullable(merged.influentialCitationCount),
					toSqlBoolean(merged.isOpenAccess),
					JSON.stringify(merged.identifiers),
					JSON.stringify(merged.authors),
					JSON.stringify(merged.pdfCandidates),
					JSON.stringify(merged.fieldsOfStudy),
					JSON.stringify(merged.provenance),
					now,
					now,
				);
		} else {
			canonicalKey = this.#updateCanonicalKey(id, readString(existingRow, "paper_key"), merged.key);
			this.#database
				.prepare(
					`UPDATE papers SET
						paper_key = ?, title = ?, abstract = ?, year = ?, venue = ?,
						publication_date = ?, citation_count = ?, reference_count = ?,
						influential_citation_count = ?, is_open_access = ?, identifiers_json = ?,
						authors_json = ?, pdf_candidates_json = ?, fields_json = ?,
						provenance_json = ?, updated_at = ?
					 WHERE id = ?`,
				)
				.run(
					canonicalKey,
					merged.title,
					nullable(merged.abstract),
					nullable(merged.year),
					nullable(merged.venue),
					nullable(merged.publicationDate),
					nullable(merged.citationCount),
					nullable(merged.referenceCount),
					nullable(merged.influentialCitationCount),
					toSqlBoolean(merged.isOpenAccess),
					JSON.stringify(merged.identifiers),
					JSON.stringify(merged.authors),
					JSON.stringify(merged.pdfCandidates),
					JSON.stringify(merged.fieldsOfStudy),
					JSON.stringify(merged.provenance),
					now,
					id,
				);
		}

		for (const key of uniqueKeys([
			...incomingKeys,
			...paperStrongKeys(merged),
			canonicalKey,
			...(paperStrongKeys(merged).length === 0 ? titleKeysFor(merged) : []),
		])) {
			this.#database
				.prepare(
					"INSERT OR IGNORE INTO paper_keys (key, paper_id, kind) VALUES (?, ?, ?)",
				)
				.run(key, id, keyKind(key));
		}

		return { id, paperKey: canonicalKey, created: existing === undefined };
	}

	#findUnidentifiedByTitleKey(titleKeys: readonly string[]): Record<string, unknown> | undefined {
		return this.#database
			.prepare(
				`SELECT p.* FROM papers p
				 JOIN paper_keys k ON k.paper_id = p.id
				 WHERE k.key IN (${titleKeys.map(() => "?").join(", ")})
				   AND NOT EXISTS (
						SELECT 1 FROM paper_keys s
						WHERE s.paper_id = p.id
						  AND (s.key LIKE 'doi:%'
							OR s.key LIKE 'arxiv:%'
							OR s.key LIKE 's2:%'
							OR s.key LIKE 'openalex:%'
							OR s.key LIKE 'pubmed:%')
				   )
				 LIMIT 1`,
			)
			.get(...titleKeys);
	}

	#updateCanonicalKey(id: string, current: string, candidate: string): string {
		if (candidate === current) return current;
		const paperConflict = this.#database
			.prepare("SELECT id FROM papers WHERE paper_key = ? AND id <> ?")
			.get(candidate, id);
		const aliasConflict = this.#database
			.prepare("SELECT paper_id FROM paper_keys WHERE key = ? AND paper_id <> ?")
			.get(candidate, id);
		if (paperConflict !== undefined || aliasConflict !== undefined) return current;
		this.#database.prepare("UPDATE papers SET paper_key = ? WHERE id = ?").run(candidate, id);
		return candidate;
	}
}

function rowToPaper(row: Record<string, unknown>): Paper {
	const identifiers = parseJson<PaperIdentifiers>(row.identifiers_json, {});
	const authors = parseJson<PaperAuthor[]>(row.authors_json, []);
	const pdfCandidates = parseJson<PdfCandidate[]>(row.pdf_candidates_json, []);
	const fieldsOfStudy = parseJson<string[]>(row.fields_json, []);
	const provenance = parseJson<PaperProvenance[]>(row.provenance_json, []);
	const abstract = readOptionalString(row, "abstract");
	const year = readOptionalNumber(row, "year");
	const venue = readOptionalString(row, "venue");
	const publicationDate = readOptionalString(row, "publication_date");
	const citationCount = readOptionalNumber(row, "citation_count");
	const referenceCount = readOptionalNumber(row, "reference_count");
	const influentialCitationCount = readOptionalNumber(row, "influential_citation_count");
	const isOpenAccess = readOptionalBoolean(row, "is_open_access");
	return {
		key: readString(row, "paper_key"),
		title: readString(row, "title"),
		...(abstract === undefined ? {} : { abstract }),
		authors,
		...(year === undefined ? {} : { year }),
		...(venue === undefined ? {} : { venue }),
		...(publicationDate === undefined ? {} : { publicationDate }),
		identifiers,
		pdfCandidates,
		...(citationCount === undefined ? {} : { citationCount }),
		...(referenceCount === undefined ? {} : { referenceCount }),
		...(influentialCitationCount === undefined
			? {}
			: { influentialCitationCount }),
		...(isOpenAccess === undefined ? {} : { isOpenAccess }),
		fieldsOfStudy,
		provenance,
	};
}

/** Merge a new observation into the stored record without erasing richer existing fields. */
function mergePaper(existing: Paper, incoming: Paper): Paper {
	const title = incoming.title.trim().length > 0 ? incoming.title : existing.title;
	const abstract = pick(incoming.abstract, existing.abstract);
	const year = pick(incoming.year, existing.year);
	const venue = pick(incoming.venue, existing.venue);
	const publicationDate = pick(incoming.publicationDate, existing.publicationDate);
	const authors = incoming.authors.length > 0 ? incoming.authors : existing.authors;
	const identifiers = mergeIdentifiers(existing.identifiers, incoming.identifiers);
	const pdfCandidates = mergePdfCandidates(existing.pdfCandidates, incoming.pdfCandidates);
	const fieldsOfStudy = unique([...existing.fieldsOfStudy, ...incoming.fieldsOfStudy]);
	const provenance = uniqueBy(
		[...existing.provenance, ...incoming.provenance],
		(entry) => `${entry.provider}:${entry.rawId}`,
	);
	const citationCount = maxDefined(existing.citationCount, incoming.citationCount);
	const referenceCount = maxDefined(existing.referenceCount, incoming.referenceCount);
	const influentialCitationCount = maxDefined(
		existing.influentialCitationCount,
		incoming.influentialCitationCount,
	);
	const isOpenAccess = pick(incoming.isOpenAccess, existing.isOpenAccess);
	return {
		key: paperKey(identifiers, title, year),
		title,
		...(abstract === undefined ? {} : { abstract }),
		authors,
		...(year === undefined ? {} : { year }),
		...(venue === undefined ? {} : { venue }),
		...(publicationDate === undefined ? {} : { publicationDate }),
		identifiers,
		pdfCandidates,
		...(citationCount === undefined ? {} : { citationCount }),
		...(referenceCount === undefined ? {} : { referenceCount }),
		...(influentialCitationCount === undefined ? {} : { influentialCitationCount }),
		...(isOpenAccess === undefined ? {} : { isOpenAccess }),
		fieldsOfStudy,
		provenance,
	};
}

function mergePdfCandidates(
	existing: readonly PdfCandidate[],
	incoming: readonly PdfCandidate[],
): PdfCandidate[] {
	const byUrl = new Map<string, PdfCandidate>();
	for (const candidate of existing) byUrl.set(candidate.url, candidate);
	for (const candidate of incoming) byUrl.set(candidate.url, candidate);
	return [...byUrl.values()];
}

function mergeIdentifiers(
	existing: PaperIdentifiers,
	incoming: PaperIdentifiers,
): PaperIdentifiers {
	const merged: { -readonly [K in keyof PaperIdentifiers]: string | undefined } = {
		doi: incoming.doi ?? existing.doi,
		arxivId: incoming.arxivId ?? existing.arxivId,
		semanticScholarId: incoming.semanticScholarId ?? existing.semanticScholarId,
		openAlexId: incoming.openAlexId ?? existing.openAlexId,
		pubmedId: incoming.pubmedId ?? existing.pubmedId,
		url: incoming.url ?? existing.url,
	};
	return Object.fromEntries(
		Object.entries(merged).filter(([, value]) => value !== undefined),
	) as PaperIdentifiers;
}

function uniqueKeys(keys: readonly string[]): string[] {
	return [...new Set(keys.filter((key) => key.length > 0))];
}

/** Both title key formats used by the search layer: normalized text and the slug form. */
function titleKeysFor(paper: Paper): string[] {
	const normalized = paperTitleKey(paper);
	if (normalized === undefined) return [];
	return uniqueKeys([normalized, paperKey({}, paper.title, paper.year)]);
}

function keyKind(key: string): string {
	const index = key.indexOf(":");
	return index > 0 ? key.slice(0, index) : "unknown";
}

function pick<T>(incoming: T | undefined, existing: T | undefined): T | undefined {
	return incoming !== undefined ? incoming : existing;
}

function maxDefined(left: number | undefined, right: number | undefined): number | undefined {
	if (left === undefined) return right;
	if (right === undefined) return left;
	return Math.max(left, right);
}

function nullable<T>(value: T | undefined): T | null {
	return value === undefined ? null : value;
}

function unique<T>(values: readonly T[]): T[] {
	return [...new Set(values)];
}

function uniqueBy<T>(values: readonly T[], keyOf: (value: T) => string): T[] {
	const seen = new Set<string>();
	const result: T[] = [];
	for (const value of values) {
		const key = keyOf(value);
		if (seen.has(key)) continue;
		seen.add(key);
		result.push(value);
	}
	return result;
}
