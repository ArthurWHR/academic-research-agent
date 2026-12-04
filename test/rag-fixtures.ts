// Shared fixtures for RAG tests. Everything is in-memory and offline.

import type { Document } from "../src/domain/document.ts";
import type { EmbeddingOptions, EmbeddingProvider } from "../src/embedding/provider.ts";
import { openStore, type ResearchStore } from "../src/store/store.ts";
import { makePaper } from "./fake-provider.ts";

export interface ChunkFixture {
	readonly text: string;
	readonly sectionPath?: string;
	readonly pageStart?: number;
	readonly pageEnd?: number;
}

export interface PaperFixture {
	readonly paperId: string;
	readonly fileId: string;
	readonly paperKey: string;
	readonly document: Document;
}

export function setupStore(): ResearchStore {
	return openStore({ path: ":memory:" });
}

export function addPaper(
	store: ResearchStore,
	key: string,
	chunks: readonly ChunkFixture[],
	options: { readonly parserVersion?: string } = {},
): PaperFixture {
	const stored = store.papers.upsert(
		makePaper({
			key,
			title: `Paper ${key}`,
			identifiers: { doi: key.replace(/^doi:/, "") },
		}),
	);
	const file = store.files.record({
		paperId: stored.id,
		relativePath: `papers/${key.replace(/[^a-z0-9]+/gi, "-")}.pdf`,
		sha256: `sha-${key}`,
		bytes: 42,
		sourceUrl: "https://example.org/paper.pdf",
		finalUrl: "https://example.org/paper.pdf",
		downloadedAt: "2026-01-01T00:00:00.000Z",
	});
	store.library.add(stored.id);
	const document = replaceDocument(store, stored.id, file.id, key, chunks, options);
	return { paperId: stored.id, fileId: file.id, paperKey: key, document };
}

export function replaceDocument(
	store: ResearchStore,
	paperId: string,
	fileId: string,
	key: string,
	chunks: readonly ChunkFixture[],
	options: { readonly parserVersion?: string } = {},
): Document {
	return store.documents.replaceParsed({
		paperId,
		fileId,
		sha256: `sha-${key}`,
		parser: "fake",
		parserVersion: options.parserVersion ?? "1",
		chunkerVersion: "1",
		pageCount: chunks.length,
		pages: chunks.map((chunk, index) => ({
			pageNumber: chunk.pageStart ?? index + 1,
			text: chunk.text,
		})),
		sections: [],
		chunks: chunks.map((chunk, index) => ({
			ordinal: index,
			text: chunk.text,
			tokenCount: chunk.text.split(/\s+/).length,
			pageStart: chunk.pageStart ?? index + 1,
			pageEnd: chunk.pageEnd ?? chunk.pageStart ?? index + 1,
			...(chunk.sectionPath === undefined ? {} : { sectionPath: chunk.sectionPath }),
			charStart: index * 100,
			charEnd: index * 100 + chunk.text.length,
			contentHash: `hash-${options.parserVersion ?? "1"}-${index}`,
		})),
		warnings: [],
	});
}

export function addBase(
	store: ResearchStore,
	name: string,
	papers: readonly PaperFixture[] = [],
): string {
	const base = store.knowledgeBases.create({ name });
	for (const paper of papers) store.knowledgeBases.addPaper(base.id, paper.paperId);
	return base.id;
}

export interface FakeEmbeddingOptions {
	readonly vectors?: ReadonlyMap<string, readonly number[]>;
	readonly vector?: (text: string) => readonly number[];
	readonly onCall?: (
		texts: readonly string[],
		index: number,
	) => void | Promise<void>;
	readonly fail?: (texts: readonly string[]) => Error | undefined;
}

export class FakeEmbeddingProvider implements EmbeddingProvider {
	readonly id = "fake";
	readonly model = "fake-embed";
	readonly modelKey = "openai-compatible:v1:https://fake.test/v1:fake-embed@2";
	readonly dimensions = 2;
	readonly calls: string[][] = [];
	readonly #options: FakeEmbeddingOptions;

	constructor(options: FakeEmbeddingOptions = {}) {
		this.#options = options;
	}

	async embed(
		texts: readonly string[],
		_options?: EmbeddingOptions,
	): Promise<Float32Array[]> {
		const index = this.calls.length;
		this.calls.push([...texts]);
		await this.#options.onCall?.(texts, index);
		const failure = this.#options.fail?.(texts);
		if (failure !== undefined) throw failure;
		return texts.map((text) => new Float32Array(this.#vectorFor(text)));
	}

	#vectorFor(text: string): readonly number[] {
		const explicit = this.#options.vectors?.get(text);
		if (explicit !== undefined) return explicit;
		if (this.#options.vector !== undefined) return this.#options.vector(text);
		return [text.length, 1];
	}
}
