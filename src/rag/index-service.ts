// Embed one paper's active document in batches. Writes happen per batch so an interruption keeps
// completed work; before every write the document is re-checked, so a reparse can never receive
// vectors computed for the superseded chunk set.

import type { Chunk } from "../domain/chunk.ts";
import type { Document } from "../domain/document.ts";
import { EmbeddingError, normalizeVector, type EmbeddingProvider } from "../embedding/provider.ts";
import type { DocumentRepository } from "../store/document-repository.ts";
import type { EmbeddingRepository } from "../store/embedding-repository.ts";
import type { KnowledgeBaseRepository } from "../store/knowledge-base-repository.ts";

const DEFAULT_BATCH_SIZE = 16;

export type IndexErrorCode = "no_parsed_document" | "index_failed" | "canceled";

export class IndexError extends Error {
	readonly code: IndexErrorCode;
	readonly retryable: boolean;

	constructor(code: IndexErrorCode, message: string, retryable = false) {
		super(message);
		this.name = "IndexError";
		this.code = code;
		this.retryable = retryable;
	}
}

export interface IndexProgress {
	readonly embedded: number;
	readonly total: number;
	readonly batches: number;
}

export interface IndexPaperInput {
	readonly paperId: string;
	readonly force?: boolean;
	readonly signal?: AbortSignal;
	readonly onProgress?: (progress: IndexProgress) => void;
}

export interface IndexResult {
	readonly modelKey: string;
	readonly documentId?: string;
	readonly chunks: number;
	readonly embedded: number;
	readonly skipped: number;
	/** The document changed while embedding; unfinished work was abandoned on purpose. */
	readonly superseded: boolean;
	readonly reason?: "not_in_knowledge_base";
}

export interface IndexServiceOptions {
	readonly documents: DocumentRepository;
	readonly embeddings: EmbeddingRepository;
	readonly knowledgeBases: KnowledgeBaseRepository;
	readonly provider: EmbeddingProvider;
	readonly batchSize?: number;
}

export class IndexService {
	readonly #documents: DocumentRepository;
	readonly #embeddings: EmbeddingRepository;
	readonly #knowledgeBases: KnowledgeBaseRepository;
	readonly #provider: EmbeddingProvider;
	readonly #batchSize: number;

	constructor(options: IndexServiceOptions) {
		this.#documents = options.documents;
		this.#embeddings = options.embeddings;
		this.#knowledgeBases = options.knowledgeBases;
		this.#provider = options.provider;
		this.#batchSize = clampBatchSize(options.batchSize);
	}

	async indexPaper(input: IndexPaperInput): Promise<IndexResult> {
		const modelKey = this.#provider.modelKey;
		if (!this.#knowledgeBases.containsPaper(input.paperId)) {
			return {
				modelKey,
				chunks: 0,
				embedded: 0,
				skipped: 0,
				superseded: false,
				reason: "not_in_knowledge_base",
			};
		}
		const document = this.#documents.findByPaperId(input.paperId);
		if (document === undefined || document.status !== "ready") {
			throw new IndexError(
				"no_parsed_document",
				"This paper has no ready parsed document to index",
			);
		}
		const chunks = this.#documents.getChunks(document.id);
		const base: Omit<IndexResult, "embedded" | "skipped" | "superseded"> = {
			modelKey,
			documentId: document.id,
			chunks: chunks.length,
		};
		if (chunks.length === 0) {
			return { ...base, embedded: 0, skipped: 0, superseded: false };
		}

		const existing =
			input.force === true
				? new Set<string>()
				: this.#embeddings.embeddedChunkIds(modelKey, document.id);
		const missing = chunks.filter((chunk) => !existing.has(chunk.id));
		const skipped = chunks.length - missing.length;
		if (missing.length === 0) {
			return { ...base, embedded: 0, skipped, superseded: false };
		}

		let embedded = 0;
		let batches = 0;
		let dimensions: number | undefined = this.#provider.dimensions;
		for (let offset = 0; offset < missing.length; offset += this.#batchSize) {
			if (input.signal?.aborted) {
				throw new IndexError("canceled", "Indexing was canceled");
			}
			if (!this.#isCurrent(document)) {
				return { ...base, embedded, skipped, superseded: true };
			}
			const batch = missing.slice(offset, offset + this.#batchSize);
			const vectors = await this.#provider.embed(
				batch.map((chunk) => chunk.text),
				input.signal === undefined ? {} : { signal: input.signal },
			);
			if (vectors.length !== batch.length) {
				throw new EmbeddingError(
					"embedding_invalid_response",
					`Embedding provider returned ${vectors.length} vectors for ${batch.length} chunks`,
				);
			}
			const normalized = vectors.map((vector, index) => {
				if (dimensions !== undefined && vector.length !== dimensions) {
					throw new EmbeddingError(
						"embedding_dimension_mismatch",
						`Expected ${dimensions} dimensions but the provider returned ${vector.length}`,
					);
				}
				dimensions = vector.length;
				const chunk = batch[index];
				if (chunk === undefined) throw new Error("Embedding batch index is out of range");
				return {
					chunkId: chunk.id,
					paperId: document.paperId,
					documentId: document.id,
					modelKey,
					vector: normalizeVector(vector),
				};
			});
			// Reparse can land while the provider is working; never write vectors for a chunk set
			// that is no longer active. The chunk-id check also covers a same-millisecond reparse
			// where parsedAt did not change observably.
			if (!this.#stillCurrent(document, batch)) {
				return { ...base, embedded, skipped, superseded: true };
			}
			try {
				this.#embeddings.upsertMany(normalized);
			} catch (error) {
				if (!this.#isCurrent(document)) {
					return { ...base, embedded, skipped, superseded: true };
				}
				throw error;
			}
			embedded += batch.length;
			batches += 1;
			input.onProgress?.({ embedded, total: missing.length, batches });
		}

		return { ...base, embedded, skipped, superseded: false };
	}

	#isCurrent(document: Document): boolean {
		const active = this.#documents.findByPaperId(document.paperId);
		return (
			active !== undefined &&
			active.id === document.id &&
			active.status === "ready" &&
			active.parsedAt === document.parsedAt &&
			active.chunkCount === document.chunkCount
		);
	}

	#stillCurrent(document: Document, batch: readonly Chunk[]): boolean {
		if (!this.#isCurrent(document)) return false;
		const present = this.#documents.getChunksByIds(batch.map((chunk) => chunk.id));
		if (present.length !== batch.length) return false;
		return present.every((chunk) => chunk.documentId === document.id);
	}
}

function clampBatchSize(value: number | undefined): number {
	if (value === undefined || !Number.isFinite(value) || value <= 0) return DEFAULT_BATCH_SIZE;
	return Math.min(128, Math.max(1, Math.trunc(value)));
}
