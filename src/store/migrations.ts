// Ordered schema migrations. SQL lives in TypeScript so the build needs no asset copying; adding a
// migration means appending one entry, never editing an applied one.

import type { DatabaseSync } from "node:sqlite";
import { withTransaction } from "./database.ts";

export interface Migration {
	readonly version: number;
	readonly name: string;
	readonly sql: string;
}

const MIGRATIONS: readonly Migration[] = [
	{
		version: 1,
		name: "init",
		sql: `
CREATE TABLE papers (
	id TEXT PRIMARY KEY,
	paper_key TEXT NOT NULL UNIQUE,
	title TEXT NOT NULL,
	abstract TEXT,
	year INTEGER,
	venue TEXT,
	publication_date TEXT,
	citation_count INTEGER,
	reference_count INTEGER,
	influential_citation_count INTEGER,
	is_open_access INTEGER,
	identifiers_json TEXT NOT NULL,
	authors_json TEXT NOT NULL,
	pdf_candidates_json TEXT NOT NULL,
	fields_json TEXT NOT NULL,
	provenance_json TEXT NOT NULL,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
) STRICT;

CREATE TABLE paper_keys (
	key TEXT PRIMARY KEY,
	paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
	kind TEXT NOT NULL
) STRICT;

CREATE INDEX paper_keys_paper_id ON paper_keys(paper_id);

CREATE TABLE searches (
	id TEXT PRIMARY KEY,
	query_json TEXT NOT NULL,
	created_at TEXT NOT NULL,
	expires_at TEXT NOT NULL
) STRICT;

CREATE TABLE search_papers (
	search_id TEXT NOT NULL REFERENCES searches(id) ON DELETE CASCADE,
	paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
	display_order INTEGER NOT NULL,
	PRIMARY KEY (search_id, paper_id)
) STRICT;

CREATE INDEX search_papers_search
	ON search_papers(search_id, display_order);

CREATE TABLE search_candidates (
	id TEXT PRIMARY KEY,
	search_id TEXT NOT NULL REFERENCES searches(id) ON DELETE CASCADE,
	paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
	url TEXT NOT NULL,
	source TEXT NOT NULL,
	license TEXT,
	version TEXT,
	display_order INTEGER NOT NULL
) STRICT;

CREATE INDEX search_candidates_search
	ON search_candidates(search_id, display_order);
CREATE INDEX search_candidates_paper
	ON search_candidates(paper_id);

CREATE TABLE files (
	id TEXT PRIMARY KEY,
	paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
	relative_path TEXT NOT NULL UNIQUE,
	sha256 TEXT NOT NULL,
	bytes INTEGER NOT NULL,
	source_url TEXT NOT NULL,
	final_url TEXT NOT NULL,
	license TEXT,
	downloaded_at TEXT NOT NULL,
	deleted_at TEXT
) STRICT;

CREATE INDEX files_paper_id ON files(paper_id);
CREATE INDEX files_sha256 ON files(sha256);

CREATE TABLE library_items (
	id TEXT PRIMARY KEY,
	paper_id TEXT NOT NULL UNIQUE REFERENCES papers(id) ON DELETE CASCADE,
	notes TEXT,
	tags_json TEXT NOT NULL DEFAULT '[]',
	added_at TEXT NOT NULL,
	removed_at TEXT
) STRICT;

CREATE TABLE tasks (
	id TEXT PRIMARY KEY,
	kind TEXT NOT NULL,
	status TEXT NOT NULL,
	title TEXT NOT NULL,
	payload_json TEXT,
	progress_json TEXT,
	result_json TEXT,
	error_json TEXT,
	parent_id TEXT REFERENCES tasks(id) ON DELETE CASCADE,
	idempotency_key TEXT UNIQUE,
	cancel_requested INTEGER NOT NULL DEFAULT 0,
	attempts INTEGER NOT NULL DEFAULT 0,
	created_at TEXT NOT NULL,
	started_at TEXT,
	finished_at TEXT
) STRICT;

CREATE INDEX tasks_status ON tasks(status, created_at);
CREATE INDEX tasks_kind ON tasks(kind, created_at);
`,
	},
	{
		version: 2,
		name: "documents",
		sql: `
CREATE TABLE documents (
	id TEXT PRIMARY KEY,
	paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
	file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
	sha256 TEXT NOT NULL,
	parser TEXT NOT NULL,
	parser_version TEXT NOT NULL,
	chunker_version TEXT NOT NULL,
	status TEXT NOT NULL,
	page_count INTEGER,
	chunk_count INTEGER NOT NULL DEFAULT 0,
	warnings_json TEXT NOT NULL DEFAULT '[]',
	error_json TEXT,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL,
	parsed_at TEXT,
	UNIQUE (paper_id, sha256, parser_version, chunker_version)
) STRICT;

CREATE INDEX documents_paper ON documents(paper_id, updated_at);
CREATE INDEX documents_file ON documents(file_id);

CREATE TABLE document_pages (
	document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
	page_number INTEGER NOT NULL,
	text TEXT NOT NULL,
	PRIMARY KEY (document_id, page_number)
) STRICT;

CREATE TABLE sections (
	id TEXT PRIMARY KEY,
	document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
	heading TEXT NOT NULL,
	level INTEGER NOT NULL,
	page_start INTEGER NOT NULL,
	page_end INTEGER NOT NULL,
	ordinal INTEGER NOT NULL
) STRICT;

CREATE INDEX sections_document ON sections(document_id, ordinal);

CREATE TABLE chunks (
	pk INTEGER PRIMARY KEY,
	id TEXT NOT NULL UNIQUE,
	document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
	paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
	ordinal INTEGER NOT NULL,
	text TEXT NOT NULL,
	token_count INTEGER NOT NULL,
	page_start INTEGER NOT NULL,
	page_end INTEGER NOT NULL,
	section_path TEXT,
	char_start INTEGER NOT NULL,
	char_end INTEGER NOT NULL,
	content_hash TEXT NOT NULL,
	UNIQUE (document_id, ordinal)
) STRICT;

CREATE INDEX chunks_document ON chunks(document_id, ordinal);
CREATE INDEX chunks_paper ON chunks(paper_id);

CREATE VIRTUAL TABLE chunks_fts USING fts5(
	text,
	content = 'chunks',
	content_rowid = 'pk'
);

CREATE TRIGGER chunks_after_insert AFTER INSERT ON chunks BEGIN
	INSERT INTO chunks_fts(rowid, text) VALUES (new.pk, new.text);
END;

CREATE TRIGGER chunks_after_delete AFTER DELETE ON chunks BEGIN
	INSERT INTO chunks_fts(chunks_fts, rowid, text) VALUES ('delete', old.pk, old.text);
END;

CREATE TRIGGER chunks_after_update AFTER UPDATE ON chunks BEGIN
	INSERT INTO chunks_fts(chunks_fts, rowid, text) VALUES ('delete', old.pk, old.text);
	INSERT INTO chunks_fts(rowid, text) VALUES (new.pk, new.text);
END;
`,
	},
	{
		version: 3,
		name: "knowledge-base",
		sql: `
CREATE TABLE knowledge_bases (
	id TEXT PRIMARY KEY,
	name TEXT NOT NULL COLLATE NOCASE UNIQUE,
	description TEXT,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
) STRICT;

CREATE TABLE knowledge_base_papers (
	knowledge_base_id TEXT NOT NULL REFERENCES knowledge_bases(id) ON DELETE CASCADE,
	paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
	added_at TEXT NOT NULL,
	PRIMARY KEY (knowledge_base_id, paper_id)
) STRICT;

CREATE INDEX knowledge_base_papers_paper
	ON knowledge_base_papers(paper_id);

CREATE TABLE embeddings (
	chunk_id TEXT NOT NULL REFERENCES chunks(id) ON DELETE CASCADE,
	paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
	document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
	model_key TEXT NOT NULL,
	dimensions INTEGER NOT NULL,
	vector BLOB NOT NULL,
	created_at TEXT NOT NULL,
	PRIMARY KEY (chunk_id, model_key)
) STRICT;

CREATE INDEX embeddings_model_paper
	ON embeddings(model_key, paper_id);
CREATE INDEX embeddings_model_document
	ON embeddings(model_key, document_id);

-- The active document per paper. Mirrors DocumentRepository.findByPaperId(): prefer a ready
-- parse, then the most recently updated row. Retrieval joins this so old parse versions never
-- contribute chunks.
CREATE VIEW active_documents AS
SELECT document_id, paper_id
FROM (
	SELECT
		id AS document_id,
		paper_id,
		ROW_NUMBER() OVER (
			PARTITION BY paper_id
			ORDER BY
				CASE WHEN status = 'ready' THEN 0 ELSE 1 END,
				created_at DESC,
				rowid DESC
		) AS position
	FROM documents
)
WHERE position = 1;
`,
	},
	{
		version: 4,
		name: "conversations",
		sql: `
CREATE TABLE conversations (
	id TEXT PRIMARY KEY,
	title TEXT NOT NULL,
	scope_kind TEXT NOT NULL CHECK (scope_kind IN ('library', 'collection')),
	scope_id TEXT,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
) STRICT;

CREATE TABLE messages (
	id TEXT PRIMARY KEY,
	conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
	role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
	content TEXT NOT NULL,
	status TEXT NOT NULL CHECK (
		status IN ('running', 'complete', 'insufficient_evidence', 'failed', 'canceled', 'interrupted')
	),
	model TEXT,
	usage_json TEXT,
	error_json TEXT,
	latency_ms INTEGER,
	created_at TEXT NOT NULL
) STRICT;

CREATE INDEX messages_conversation
	ON messages(conversation_id, created_at, id);

-- Citations are snapshots taken at answer time. Deliberately no foreign key to chunks:
-- reparsing may delete old chunks, but historical answers must keep their page, section and quote.
CREATE TABLE message_citations (
	message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
	ordinal INTEGER NOT NULL,
	chunk_id TEXT NOT NULL,
	paper_id TEXT NOT NULL,
	document_id TEXT NOT NULL,
	paper_key TEXT NOT NULL,
	title TEXT NOT NULL,
	file_id TEXT,
	page_start INTEGER NOT NULL,
	page_end INTEGER NOT NULL,
	section_path TEXT,
	quote TEXT NOT NULL,
	score REAL NOT NULL,
	PRIMARY KEY (message_id, ordinal)
) STRICT;
`,
	},
];

export function migrate(database: DatabaseSync): number {
	database.exec(`
		CREATE TABLE IF NOT EXISTS schema_migrations (
			version INTEGER PRIMARY KEY,
			name TEXT NOT NULL,
			applied_at TEXT NOT NULL
		) STRICT;
	`);
	const applied = new Set<number>();
	for (const row of database.prepare("SELECT version FROM schema_migrations").all()) {
		applied.add(Number(row.version));
	}
	const pending = MIGRATIONS.filter((migration) => !applied.has(migration.version)).sort(
		(left, right) => left.version - right.version,
	);
	for (const migration of pending) {
		withTransaction(database, () => {
			database.exec(migration.sql);
			database
				.prepare(
					"INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
				)
				.run(migration.version, migration.name, new Date().toISOString());
		});
	}
	return MIGRATIONS.length;
}

export function latestSchemaVersion(): number {
	return MIGRATIONS.at(-1)?.version ?? 0;
}
