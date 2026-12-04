// Knowledge base use cases. Membership never owns chunks or vectors; it only decides what a
// retrieval may see. Removing a paper from one base leaves every other base untouched.

import type {
	KnowledgeBase,
	KnowledgeBaseDetail,
	KnowledgeBasePaper,
	KnowledgeBasePaperState,
	KnowledgeBaseSummary,
} from "../domain/knowledge-base.ts";
import type { EmbeddingProvider } from "../embedding/provider.ts";
import type { DocumentRepository } from "../store/document-repository.ts";
import type {
	KnowledgeBasePaperRecord,
	KnowledgeBaseRepository,
} from "../store/knowledge-base-repository.ts";
import type { PaperRepository } from "../store/paper-repository.ts";

export type KnowledgeBaseErrorCode =
	| "not_found"
	| "invalid_name"
	| "duplicate_name"
	| "unknown_paper"
	| "default_knowledge_base";

/** The hidden knowledge base that backs "My Library" search and automatic indexing. */
export const DEFAULT_KNOWLEDGE_BASE_NAME = "My Library";

export class KnowledgeBaseError extends Error {
	readonly code: KnowledgeBaseErrorCode;
	readonly status: number;

	constructor(code: KnowledgeBaseErrorCode, message: string, status: number) {
		super(message);
		this.name = "KnowledgeBaseError";
		this.code = code;
		this.status = status;
	}
}

export interface AddPapersResult {
	readonly added: number;
	readonly already: number;
	readonly enqueued: number;
}

export interface ReindexResult {
	readonly enqueued: number;
	readonly textOnly: boolean;
}

export interface KnowledgeBaseServiceOptions {
	readonly knowledgeBases: KnowledgeBaseRepository;
	readonly papers: PaperRepository;
	readonly documents: DocumentRepository;
	readonly provider?: EmbeddingProvider;
	readonly enqueueIndexPaper?: (
		paperId: string,
		options?: { readonly force?: boolean },
	) => void;
}

export class KnowledgeBaseService {
	readonly #knowledgeBases: KnowledgeBaseRepository;
	readonly #papers: PaperRepository;
	readonly #documents: DocumentRepository;
	readonly #provider: EmbeddingProvider | undefined;
	readonly #enqueueIndexPaper:
		| ((paperId: string, options?: { readonly force?: boolean }) => void)
		| undefined;

	constructor(options: KnowledgeBaseServiceOptions) {
		this.#knowledgeBases = options.knowledgeBases;
		this.#papers = options.papers;
		this.#documents = options.documents;
		this.#provider = options.provider;
		this.#enqueueIndexPaper = options.enqueueIndexPaper;
	}

	get embeddingEnabled(): boolean {
		return this.#provider !== undefined;
	}

	get embeddingModel(): string | undefined {
		return this.#provider?.model;
	}

	create(input: { readonly name: string; readonly description?: string }): KnowledgeBaseSummary {
		const name = input.name.trim();
		if (name.length === 0 || name.length > 120) {
			throw new KnowledgeBaseError(
				"invalid_name",
				"Knowledge base name must be 1-120 characters",
				400,
			);
		}
		const description = input.description?.trim();
		let created;
		try {
			created = this.#knowledgeBases.create({
				name,
				...(description === undefined || description.length === 0 ? {} : { description }),
			});
		} catch (error) {
			if (isUniqueViolation(error)) {
				throw new KnowledgeBaseError(
					"duplicate_name",
					`A knowledge base named "${name}" already exists`,
					409,
				);
			}
			throw error;
		}
		return {
			...created,
			isDefault: isDefaultName(created.name),
			paperCount: 0,
			indexedPaperCount: 0,
			pendingPaperCount: 0,
		};
	}

	list(): KnowledgeBaseSummary[] {
		return this.#knowledgeBases.list().map((base) => this.#summary(base));
	}

	/** The built-in "My Library" index. Created on demand and protected from deletion. */
	ensureDefault(): KnowledgeBaseSummary {
		const existing = this.#knowledgeBases.findByName(DEFAULT_KNOWLEDGE_BASE_NAME);
		if (existing !== undefined) return this.#summary(existing);
		try {
			return this.create({ name: DEFAULT_KNOWLEDGE_BASE_NAME });
		} catch (error) {
			if (error instanceof KnowledgeBaseError && error.code === "duplicate_name") {
				const raced = this.#knowledgeBases.findByName(DEFAULT_KNOWLEDGE_BASE_NAME);
				if (raced !== undefined) return this.#summary(raced);
			}
			throw error;
		}
	}

	/** Adds a paper to the built-in library index; used after uploads and downloads. */
	addToDefault(paperKey: string): AddPapersResult {
		return this.addToDefaultMany([paperKey]);
	}

	/** Backfills the built-in library index from the existing Library table at startup. */
	addToDefaultMany(paperKeys: readonly string[]): AddPapersResult {
		if (paperKeys.length === 0) return { added: 0, already: 0, enqueued: 0 };
		return this.addPapers(this.ensureDefault().id, paperKeys);
	}

	/** Removing a paper from My Library must also remove it from the built-in index. */
	removeFromDefault(paperKey: string): boolean {
		const base = this.#knowledgeBases.findByName(DEFAULT_KNOWLEDGE_BASE_NAME);
		if (base === undefined) return false;
		const paper = this.#papers.findStoredByKey(paperKey);
		if (paper === undefined) return false;
		return this.#knowledgeBases.removePaper(base.id, paper.id);
	}

	get(id: string): KnowledgeBaseDetail | undefined {
		const base = this.#knowledgeBases.get(id);
		if (base === undefined) return undefined;
		const records = this.#knowledgeBases.listPapers(id, this.#provider?.modelKey);
		const papers: KnowledgeBasePaper[] = records.map((record) => ({
			...record,
			state: this.#state(record),
		}));
		const indexed = papers.filter(
			(paper) => paper.state === "indexed" || paper.state === "text_only",
		).length;
		return {
			...base,
			isDefault: isDefaultName(base.name),
			papers,
			paperCount: papers.length,
			indexedPaperCount: indexed,
			pendingPaperCount: papers.length - indexed,
			embeddingEnabled: this.#provider !== undefined,
			...(this.#provider === undefined ? {} : { embeddingModel: this.#provider.model }),
		};
	}

	remove(id: string): boolean {
		const base = this.#knowledgeBases.get(id);
		if (base === undefined) return false;
		if (isDefaultName(base.name)) {
			throw new KnowledgeBaseError(
				"default_knowledge_base",
				"The built-in My Library index cannot be deleted",
				409,
			);
		}
		return this.#knowledgeBases.remove(id);
	}

	/**
	 * Adds papers by their canonical key. Unknown keys reject the whole request so the caller never
	 * gets a partial surprise. Re-adding an existing member is a no-op but still heals missing
	 * vectors by enqueueing indexing.
	 */
	addPapers(
		knowledgeBaseId: string,
		paperKeys: readonly string[],
	): AddPapersResult {
		this.#requireBase(knowledgeBaseId);
		const stored: Array<{ readonly paperId: string }> = [];
		for (const key of paperKeys) {
			const paper = this.#papers.findStoredByKey(key);
			if (paper === undefined) {
				throw new KnowledgeBaseError("unknown_paper", `Unknown paper: ${key}`, 400);
			}
			stored.push({ paperId: paper.id });
		}

		let added = 0;
		let already = 0;
		let enqueued = 0;
		for (const paper of stored) {
			const inserted = this.#knowledgeBases.addPaper(knowledgeBaseId, paper.paperId);
			if (inserted) added += 1;
			else already += 1;
			if (this.#enqueueIfReady(paper.paperId)) enqueued += 1;
		}
		return { added, already, enqueued };
	}

	removePaper(knowledgeBaseId: string, paperKey: string): boolean {
		this.#requireBase(knowledgeBaseId);
		const paper = this.#papers.findStoredByKey(paperKey);
		if (paper === undefined) return false;
		// Only this membership row is deleted. Other knowledge bases and any queued index tasks
		// continue to see the paper, and shared vectors stay in place.
		return this.#knowledgeBases.removePaper(knowledgeBaseId, paper.id);
	}

	reindex(knowledgeBaseId: string, options: { readonly force?: boolean } = {}): ReindexResult {
		this.#requireBase(knowledgeBaseId);
		if (this.#enqueueIndexPaper === undefined || this.#provider === undefined) {
			return { enqueued: 0, textOnly: true };
		}
		let enqueued = 0;
		for (const paperId of this.#knowledgeBases.paperIds(knowledgeBaseId)) {
			const document = this.#documents.findByPaperId(paperId);
			if (document === undefined || document.status !== "ready") continue;
			this.#enqueueIndexPaper(paperId, { force: options.force === true });
			enqueued += 1;
		}
		return { enqueued, textOnly: false };
	}

	/** Called after a successful parse so papers already in a base pick up the new chunks. */
	enqueueForPaper(paperId: string): boolean {
		return this.#enqueueIfReady(paperId);
	}

	#enqueueIfReady(paperId: string): boolean {
		if (this.#provider === undefined || this.#enqueueIndexPaper === undefined) return false;
		if (!this.#knowledgeBases.containsPaper(paperId)) return false;
		const document = this.#documents.findByPaperId(paperId);
		if (document === undefined || document.status !== "ready") return false;
		this.#enqueueIndexPaper(paperId);
		return true;
	}

	#requireBase(id: string): void {
		if (this.#knowledgeBases.get(id) === undefined) {
			throw new KnowledgeBaseError("not_found", "Knowledge base not found", 404);
		}
	}

	#summary(base: KnowledgeBase): KnowledgeBaseSummary {
		const records = this.#knowledgeBases.listPapers(base.id, this.#provider?.modelKey);
		const indexed = records.filter((record) => {
			const state = this.#state(record);
			return state === "indexed" || state === "text_only";
		}).length;
		return {
			...base,
			isDefault: isDefaultName(base.name),
			paperCount: records.length,
			indexedPaperCount: indexed,
			pendingPaperCount: records.length - indexed,
		};
	}

	#state(record: KnowledgeBasePaperRecord): KnowledgeBasePaperState {
		if (record.documentId === undefined) return "no_document";
		if (this.#provider === undefined) return "text_only";
		if (record.chunkCount === 0) return "pending";
		if (record.embeddedChunkCount >= record.chunkCount) return "indexed";
		if (record.embeddedChunkCount > 0) return "partial";
		return "pending";
	}
}

function isDefaultName(name: string): boolean {
	return name.trim().toLowerCase() === DEFAULT_KNOWLEDGE_BASE_NAME.toLowerCase();
}

function isUniqueViolation(error: unknown): boolean {
	const message = (error as { message?: unknown } | undefined)?.message;
	if (typeof message !== "string") return false;
	return /UNIQUE constraint failed/i.test(message) || message.includes("unique");
}
