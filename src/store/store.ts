// Composition for the SQLite store. Callers receive repositories, never raw SQL.

import type { DatabaseSync } from "node:sqlite";
import { openDatabase, type OpenDatabaseOptions } from "./database.ts";
import { DocumentRepository } from "./document-repository.ts";
import { EmbeddingRepository } from "./embedding-repository.ts";
import { FileRepository } from "./file-repository.ts";
import { KnowledgeBaseRepository } from "./knowledge-base-repository.ts";
import { LibraryRepository } from "./library-repository.ts";
import { ConversationRepository } from "./conversation-repository.ts";
import { migrate } from "./migrations.ts";
import { PaperRepository } from "./paper-repository.ts";
import { RetrievalRepository } from "./retrieval-repository.ts";
import { SearchRepository } from "./search-repository.ts";
import { TaskRepository } from "./task-repository.ts";

export interface Repositories {
	readonly papers: PaperRepository;
	readonly files: FileRepository;
	readonly library: LibraryRepository;
	readonly documents: DocumentRepository;
	readonly searches: SearchRepository;
	readonly tasks: TaskRepository;
	readonly knowledgeBases: KnowledgeBaseRepository;
	readonly embeddings: EmbeddingRepository;
	readonly retrieval: RetrievalRepository;
	readonly conversations: ConversationRepository;
}

export interface ResearchStore extends Repositories {
	readonly database: DatabaseSync;
}

export function createRepositories(database: DatabaseSync): Repositories {
	const papers = new PaperRepository(database);
	return {
		papers,
		files: new FileRepository(database),
		library: new LibraryRepository(database),
		documents: new DocumentRepository(database),
		searches: new SearchRepository(database, papers),
		tasks: new TaskRepository(database),
		knowledgeBases: new KnowledgeBaseRepository(database),
		embeddings: new EmbeddingRepository(database),
		retrieval: new RetrievalRepository(database),
		conversations: new ConversationRepository(database),
	};
}

/** Open, migrate and compose the store. The caller owns `close()` on the database. */
export function openStore(options: OpenDatabaseOptions): ResearchStore {
	const database = openDatabase(options);
	migrate(database);
	return { database, ...createRepositories(database) };
}
