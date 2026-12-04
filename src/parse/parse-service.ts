// Parse use case: read a downloaded file, extract pages, chunk, and persist a document version.
// Parsing itself is injected so tests can use a fake and production can use a worker.

import { readFile } from "node:fs/promises";
import type { Document } from "../domain/document.ts";
import { fromPosixRelative } from "../domain/download-path.ts";
import type { Chunk } from "../domain/chunk.ts";
import type { DocumentRepository } from "../store/document-repository.ts";
import type { FileRepository } from "../store/file-repository.ts";
import { chunkDocument, type ChunkOptions } from "./chunker.ts";
import { PdfParseError, type PdfParser } from "./parser.ts";

export const CHUNKER_VERSION = "chunker-v1";

export interface ParseServiceOptions {
	readonly documents: DocumentRepository;
	readonly files: FileRepository;
	readonly parser: PdfParser;
	readonly root: string;
	readonly chunkerVersion?: string;
	readonly maxPages?: number;
	readonly chunkOptions?: ChunkOptions;
	/** Test seam. Defaults to `node:fs/promises.readFile`. */
	readonly readFile?: (absolutePath: string) => Promise<Uint8Array>;
}

export interface ParseFileOptions {
	readonly force?: boolean;
	readonly signal?: AbortSignal;
}

export class ParseService {
	readonly #documents: DocumentRepository;
	readonly #files: FileRepository;
	readonly #parser: PdfParser;
	readonly #root: string;
	readonly #chunkerVersion: string;
	readonly #maxPages: number | undefined;
	readonly #chunkOptions: ChunkOptions | undefined;
	readonly #readFile: (absolutePath: string) => Promise<Uint8Array>;

	constructor(options: ParseServiceOptions) {
		this.#documents = options.documents;
		this.#files = options.files;
		this.#parser = options.parser;
		this.#root = options.root;
		this.#chunkerVersion = options.chunkerVersion ?? CHUNKER_VERSION;
		this.#maxPages = options.maxPages;
		this.#chunkOptions = options.chunkOptions;
		this.#readFile = options.readFile ?? defaultReadFile;
	}

	get parser(): PdfParser {
		return this.#parser;
	}

	get chunkerVersion(): string {
		return this.#chunkerVersion;
	}

	async parseFile(fileId: string, options: ParseFileOptions = {}): Promise<Document> {
		const file = this.#files.getById(fileId);
		if (file === undefined) {
			throw new PdfParseError("parser_failure", `File not found: ${fileId}`);
		}
		if (options.force !== true) {
			const existing = this.#documents.findByKey(
				file.paperId,
				file.sha256,
				this.#parser.version,
				this.#chunkerVersion,
			);
			if (existing?.status === "ready") return existing;
		}

		this.#documents.markRunning({
			paperId: file.paperId,
			fileId: file.id,
			sha256: file.sha256,
			parser: this.#parser.id,
			parserVersion: this.#parser.version,
			chunkerVersion: this.#chunkerVersion,
		});

		let data: Uint8Array;
		try {
			data = await this.#readFile(fromPosixRelative(this.#root, file.relativePath));
		} catch (error) {
			throw new PdfParseError(
				"parser_failure",
				`Cannot read PDF: ${error instanceof Error ? error.message : String(error)}`,
			);
		}

		try {
			const parsed = await this.#parser.parse({
				data,
				...(this.#maxPages === undefined ? {} : { maxPages: this.#maxPages }),
				...(options.signal === undefined ? {} : { signal: options.signal }),
			});
			const chunks = chunkDocument(parsed, this.#chunkOptions);
			return this.#documents.replaceParsed({
				paperId: file.paperId,
				fileId: file.id,
				sha256: file.sha256,
				parser: this.#parser.id,
				parserVersion: this.#parser.version,
				chunkerVersion: this.#chunkerVersion,
				pageCount: parsed.pageCount,
				pages: parsed.pages.map((page) => ({
					pageNumber: page.pageNumber,
					text: page.text,
				})),
				sections: parsed.sections,
				chunks,
				warnings: parsed.warnings,
			});
		} catch (error) {
			const parseError =
				error instanceof PdfParseError
					? error
					: new PdfParseError(
							"parser_failure",
							error instanceof Error ? error.message : String(error),
							true,
						);
			try {
				this.#documents.markFailed({
					paperId: file.paperId,
					fileId: file.id,
					sha256: file.sha256,
					parser: this.#parser.id,
					parserVersion: this.#parser.version,
					chunkerVersion: this.#chunkerVersion,
					error: {
						code: parseError.code,
						message: parseError.message,
						retryable: parseError.retryable,
					},
				});
			} catch {
				// Preserve the parse error; a DB failure is reported by the task layer.
			}
			throw parseError;
		}
	}

	getDocument(paperId: string): Document | undefined {
		return this.#documents.findByPaperId(paperId);
	}

	getChunks(documentId: string): Chunk[] {
		return this.#documents.getChunks(documentId);
	}
}

async function defaultReadFile(absolutePath: string): Promise<Uint8Array> {
	return new Uint8Array(await readFile(absolutePath));
}
