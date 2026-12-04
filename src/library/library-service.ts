// Library use cases. Search creates paper records; a download adds a file; this service joins the
// two so a paper is visible in the library even before its PDF is fetched.

import type { LibraryItem } from "../domain/library.ts";
import { identifiersFromPaperKey } from "../domain/identifiers.ts";
import type { Paper, PaperAuthor, PaperIdentifiers } from "../domain/paper.ts";
import type { FileRepository } from "../store/file-repository.ts";
import type { LibraryRepository } from "../store/library-repository.ts";
import type { PaperRepository, StoredPaper } from "../store/paper-repository.ts";

export interface EnsurePaperInput {
	readonly paperKey: string;
	readonly title: string;
	readonly authors?: readonly PaperAuthor[];
	readonly year?: number;
	readonly venue?: string;
	readonly identifiers?: PaperIdentifiers;
	readonly url?: string;
	readonly license?: string;
}

export interface RegisterDownloadInput extends EnsurePaperInput {
	readonly relativePath: string;
	readonly sha256: string;
	readonly bytes: number;
	readonly sourceUrl: string;
	readonly finalUrl: string;
	readonly downloadedAt?: string;
}

export interface RegisterUploadInput extends EnsurePaperInput {
	readonly relativePath: string;
	readonly sha256: string;
	readonly bytes: number;
	readonly uploadedAt?: string;
}

export interface LibraryServiceOptions {
	readonly papers: PaperRepository;
	readonly files: FileRepository;
	readonly library: LibraryRepository;
	/** Called after an item becomes visible; the UI uses it to add the paper to My Library's index. */
	readonly onRegistered?: (item: LibraryItem) => void;
	/** Called after a soft delete; the UI uses it to drop the paper from My Library's index. */
	readonly onRemoved?: (paperKey: string) => void;
}

export class LibraryService {
	readonly #papers: PaperRepository;
	readonly #files: FileRepository;
	readonly #library: LibraryRepository;
	readonly #onRegistered: ((item: LibraryItem) => void) | undefined;
	readonly #onRemoved: ((paperKey: string) => void) | undefined;

	constructor(options: LibraryServiceOptions) {
		this.#papers = options.papers;
		this.#files = options.files;
		this.#library = options.library;
		this.#onRegistered = options.onRegistered;
		this.#onRemoved = options.onRemoved;
	}

	/** Find or create the paper record, without changing an existing record's richer metadata. */
	ensurePaper(input: EnsurePaperInput): StoredPaper {
		const existing = this.#papers.findStoredByKey(input.paperKey);
		if (existing !== undefined) return existing;
		const paper: Paper = {
			key: input.paperKey,
			title: input.title,
			authors: input.authors ?? [],
			identifiers: input.identifiers ?? identifiersFromPaperKey(input.paperKey),
			pdfCandidates:
				input.url === undefined
					? []
					: [
							{
								url: input.url,
								source: "download",
								...(input.license === undefined ? {} : { license: input.license }),
							},
						],
			fieldsOfStudy: [],
			provenance: [{ provider: "library", rawId: input.paperKey }],
			...(input.year === undefined ? {} : { year: input.year }),
			...(input.venue === undefined ? {} : { venue: input.venue }),
		};
		return this.#papers.upsert(paper);
	}

	/** Add a paper to the library without recording a file. */
	registerPaper(input: EnsurePaperInput): LibraryItem {
		const stored = this.ensurePaper(input);
		const item = this.#library.add(stored.id);
		this.#notifyRegistered(item);
		return item;
	}

	/** Add a paper and its downloaded file to the library. Idempotent by path. */
	registerDownloaded(input: RegisterDownloadInput): LibraryItem {
		const stored = this.ensurePaper(input);
		this.#files.record({
			paperId: stored.id,
			relativePath: input.relativePath,
			sha256: input.sha256,
			bytes: input.bytes,
			sourceUrl: input.sourceUrl,
			finalUrl: input.finalUrl,
			...(input.license === undefined ? {} : { license: input.license }),
			downloadedAt: input.downloadedAt ?? new Date().toISOString(),
		});
		const item = this.#library.add(stored.id);
		this.#notifyRegistered(item);
		return item;
	}

	/** Add a paper and a locally uploaded PDF to the library. Idempotent by path. */
	registerUpload(input: RegisterUploadInput): LibraryItem {
		const stored = this.ensurePaper(input);
		this.#files.record({
			paperId: stored.id,
			relativePath: input.relativePath,
			sha256: input.sha256,
			bytes: input.bytes,
			sourceUrl: "upload://local",
			finalUrl: "upload://local",
			downloadedAt: input.uploadedAt ?? new Date().toISOString(),
		});
		const item = this.#library.add(stored.id);
		this.#notifyRegistered(item);
		return item;
	}

	list(limit = 500): LibraryItem[] {
		return this.#library.list({ limit });
	}

	#notifyRegistered(item: LibraryItem): void {
		if (this.#onRegistered === undefined) return;
		try {
			this.#onRegistered(item);
		} catch {
			// Index bookkeeping must not make a visible library item fail to register.
		}
	}

	get(paperKey: string): LibraryItem | undefined {
		const stored = this.#papers.findStoredByKey(paperKey);
		return stored === undefined ? undefined : this.#library.getByPaperId(stored.id);
	}

	/** Find a visible library item that already contains these exact bytes. */
	findBySha256(sha256: string): LibraryItem | undefined {
		const file = this.#files
			.findBySha256(sha256)
			.find((candidate) => candidate.deletedAt === undefined);
		return file === undefined ? undefined : this.#library.getByPaperId(file.paperId);
	}

	/** Soft delete: the paper leaves the library, but the file on disk is left for the caller. */
	remove(paperKey: string): boolean {
		const stored = this.#papers.findStoredByKey(paperKey);
		if (stored === undefined) return false;
		const removed = this.#library.remove(stored.id);
		if (removed) {
			try {
				this.#onRemoved?.(paperKey);
			} catch {
				// Index bookkeeping must not undo a completed soft delete.
			}
		}
		return removed;
	}
}
