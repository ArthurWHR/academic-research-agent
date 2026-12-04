// Hybrid retrieval: BM25 candidates + cosine candidates fused with RRF. The vector scan is
// deliberately brute force for Phase 4; metrics are returned and logged so a future ANN index can
// be justified with real numbers.

import type { Document } from "../domain/document.ts";
import type { Paper } from "../domain/paper.ts";
import type {
	RetrievalHit,
	RetrievalMetrics,
	RetrievalQuery,
	RetrievalResult,
	VectorScanMetrics,
} from "../domain/retrieval.ts";
import { normalizeVector, type EmbeddingProvider } from "../embedding/provider.ts";
import type { DocumentRepository } from "../store/document-repository.ts";
import type { EmbeddingRepository } from "../store/embedding-repository.ts";
import type { PaperRepository } from "../store/paper-repository.ts";
import type { RetrievalRepository } from "../store/retrieval-repository.ts";
import { buildFtsMatch } from "./fts-query.ts";
import { reciprocalRankFusion } from "./rrf.ts";

const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50;
const DEFAULT_CANDIDATE_LIMIT = 40;
const DEFAULT_RRF_K = 60;

export interface HybridRetrieverOptions {
	readonly retrieval: RetrievalRepository;
	readonly embeddings: EmbeddingRepository;
	readonly documents: DocumentRepository;
	readonly papers: PaperRepository;
	readonly provider?: EmbeddingProvider;
	readonly candidateLimit?: number;
	readonly rrfK?: number;
	/** Observability hook; the CLI logs these numbers. */
	readonly onVectorScan?: (metrics: VectorScanMetrics) => void;
}

interface VectorCandidate {
	readonly chunkId: string;
	readonly cosine: number;
}

export class HybridRetriever {
	readonly #retrieval: RetrievalRepository;
	readonly #embeddings: EmbeddingRepository;
	readonly #documents: DocumentRepository;
	readonly #papers: PaperRepository;
	readonly #provider: EmbeddingProvider | undefined;
	readonly #candidateLimit: number;
	readonly #rrfK: number;
	readonly #onVectorScan: ((metrics: VectorScanMetrics) => void) | undefined;

	constructor(options: HybridRetrieverOptions) {
		this.#retrieval = options.retrieval;
		this.#embeddings = options.embeddings;
		this.#documents = options.documents;
		this.#papers = options.papers;
		this.#provider = options.provider;
		this.#candidateLimit = positiveInteger(options.candidateLimit, DEFAULT_CANDIDATE_LIMIT);
		this.#rrfK = positiveInteger(options.rrfK, DEFAULT_RRF_K);
		this.#onVectorScan = options.onVectorScan;
	}

	async search(query: RetrievalQuery): Promise<RetrievalResult> {
		const text = query.text.trim();
		const limit = Math.min(MAX_LIMIT, Math.max(1, Math.trunc(query.limit ?? DEFAULT_LIMIT)));
		const warnings: string[] = [];
		if (text.length === 0) {
			return {
				mode: "fts",
				hits: [],
				warnings,
				metrics: { ftsCandidates: 0, ftsDurationMs: 0 },
			};
		}

		const match = buildFtsMatch(text);
		const ftsStarted = performance.now();
		let ftsCandidates: ReturnType<RetrievalRepository["searchFts"]> = [];
		if (match !== undefined) {
			try {
				ftsCandidates = this.#retrieval.searchFts(
					query.knowledgeBaseId,
					match,
					this.#candidateLimit,
				);
			} catch (error) {
				warnings.push(`fts_failed: ${errorMessage(error)}`);
			}
		}
		const ftsDurationMs = performance.now() - ftsStarted;

		let queryVector: Float32Array | undefined;
		let vectorCandidates: VectorCandidate[] = [];
		let vectorMetrics: VectorScanMetrics | undefined;
		const provider = this.#provider;
		if (provider !== undefined) {
			const available = this.#embeddings.countForKnowledgeBase(
				provider.modelKey,
				query.knowledgeBaseId,
			);
			if (available > 0) {
				try {
					const vectors = await provider.embed(
						[text],
						query.signal === undefined ? {} : { signal: query.signal },
					);
					const vector = vectors[0];
					if (vector === undefined || vector.length === 0) {
						throw new Error("The provider returned an empty query vector");
					}
					queryVector = normalizeVector(vector);
				} catch (error) {
					if (query.signal?.aborted) throw error;
					warnings.push(`query_embedding_failed: ${errorMessage(error)}`);
				}
			}
		}

		if (queryVector !== undefined) {
			const scanStarted = performance.now();
			let scanned = 0;
			let scored = 0;
			let skipped = 0;
			const ranked: VectorCandidate[] = [];
			try {
				for (const row of this.#embeddings.iterateForKnowledgeBase(
					this.#provider?.modelKey ?? "",
					query.knowledgeBaseId,
				)) {
					scanned += 1;
					if (row.dimensions !== queryVector.length) {
						skipped += 1;
						continue;
					}
					const cosine = dotProduct(queryVector, row.vector);
					if (!Number.isFinite(cosine)) {
						skipped += 1;
						continue;
					}
					scored += 1;
					ranked.push({ chunkId: row.chunkId, cosine });
				}
			} catch (error) {
				if (query.signal?.aborted) throw error;
				warnings.push(`vector_scan_failed: ${errorMessage(error)}`);
				queryVector = undefined;
			}
			if (queryVector !== undefined) {
				ranked.sort((left, right) => right.cosine - left.cosine);
				vectorCandidates = ranked.slice(0, this.#candidateLimit);
				vectorMetrics = {
					scanned,
					scored,
					skipped,
					durationMs: performance.now() - scanStarted,
					candidates: vectorCandidates.length,
				};
				if (skipped > 0) warnings.push(`vector_dimension_mismatch:${skipped}`);
				this.#onVectorScan?.(vectorMetrics);
			}
		}

		const ftsIds = ftsCandidates.map((candidate) => candidate.chunkId);
		const vectorIds = vectorCandidates.map((candidate) => candidate.chunkId);
		const rankings: string[][] = [];
		if (ftsIds.length > 0) rankings.push(ftsIds);
		if (vectorIds.length > 0) rankings.push(vectorIds);
		const fused = reciprocalRankFusion(rankings, this.#rrfK);
		const ordered = [...fused.entries()].sort((left, right) => right[1] - left[1]);

		const bm25ById = new Map(ftsCandidates.map((candidate) => [candidate.chunkId, candidate.rank]));
		const cosineById = new Map(
			vectorCandidates.map((candidate) => [candidate.chunkId, candidate.cosine]),
		);
		const hits = this.#hydrate(
			ordered,
			bm25ById,
			cosineById,
			query.paperIds === undefined ? undefined : new Set(query.paperIds),
			limit,
		);

		const mode: RetrievalResult["mode"] =
			queryVector !== undefined ? (match === undefined ? "vector" : "hybrid") : "fts";
		const metrics: RetrievalMetrics = {
			ftsCandidates: ftsCandidates.length,
			ftsDurationMs,
			...(vectorMetrics === undefined ? {} : { vector: vectorMetrics }),
		};
		return { mode, hits, warnings, metrics };
	}

	#hydrate(
		ordered: ReadonlyArray<readonly [string, number]>,
		bm25ById: ReadonlyMap<string, number>,
		cosineById: ReadonlyMap<string, number>,
		paperFilter: ReadonlySet<string> | undefined,
		limit: number,
	): RetrievalHit[] {
		const ids = ordered.map(([chunkId]) => chunkId);
		const chunkById = new Map(
			this.#documents.getChunksByIds(ids).map((chunk) => [chunk.id, chunk]),
		);
		const paperById = new Map<string, Paper>();
		const documentById = new Map<string, Document>();
		for (const chunk of chunkById.values()) {
			if (!paperById.has(chunk.paperId)) {
				const paper = this.#papers.getById(chunk.paperId);
				if (paper !== undefined) paperById.set(chunk.paperId, paper);
			}
			if (!documentById.has(chunk.documentId)) {
				const document = this.#documents.getById(chunk.documentId);
				if (document !== undefined) documentById.set(chunk.documentId, document);
			}
		}

		const hits: RetrievalHit[] = [];
		for (const [chunkId, score] of ordered) {
			if (hits.length >= limit) break;
			const chunk = chunkById.get(chunkId);
			if (chunk === undefined) continue;
			if (paperFilter !== undefined && !paperFilter.has(chunk.paperId)) continue;
			const paper = paperById.get(chunk.paperId);
			if (paper === undefined) continue;
			const document = documentById.get(chunk.documentId);
			hits.push({
				chunkId: chunk.id,
				documentId: chunk.documentId,
				...(document === undefined ? {} : { fileId: document.fileId }),
				paperId: chunk.paperId,
				paperKey: paper.key,
				title: paper.title,
				authors: paper.authors,
				...(paper.year === undefined ? {} : { year: paper.year }),
				...(paper.venue === undefined ? {} : { venue: paper.venue }),
				text: chunk.text,
				pageStart: chunk.pageStart,
				pageEnd: chunk.pageEnd,
				...(chunk.sectionPath === undefined ? {} : { sectionPath: chunk.sectionPath }),
				charStart: chunk.charStart,
				charEnd: chunk.charEnd,
				score,
				...(bm25ById.get(chunkId) === undefined ? {} : { bm25: bm25ById.get(chunkId) }),
				...(cosineById.get(chunkId) === undefined
					? {}
					: { cosine: cosineById.get(chunkId) }),
			});
		}
		return hits;
	}
}

function dotProduct(left: Float32Array, right: Float32Array): number {
	if (left.length !== right.length) return Number.NaN;
	let sum = 0;
	for (let index = 0; index < left.length; index += 1) {
		sum += (left[index] ?? 0) * (right[index] ?? 0);
	}
	return sum;
}

function positiveInteger(value: number | undefined, fallback: number): number {
	if (value === undefined || !Number.isFinite(value) || value <= 0) return fallback;
	return Math.trunc(value);
}

function errorMessage(error: unknown): string {
	const message = error instanceof Error ? error.message : String(error);
	return message.length > 200 ? `${message.slice(0, 197)}...` : message;
}
