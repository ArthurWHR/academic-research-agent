// One-time (and repeatable) import of the Phase 2 JSONL manifest into the database. The manifest
// stays a compatibility/export format; after this import the database is the query source.

import type { DatabaseSync } from "node:sqlite";
import type { DownloadManifest, ManifestEntry } from "../download/manifest.ts";
import { identifiersFromPaperKey } from "../domain/identifiers.ts";
import type { Paper } from "../domain/paper.ts";
import { withTransaction } from "./database.ts";
import type { FileRepository } from "./file-repository.ts";
import type { LibraryRepository } from "./library-repository.ts";
import type { PaperRepository } from "./paper-repository.ts";

export interface ManifestImportResult {
	readonly entries: number;
	readonly papersCreated: number;
}

export async function importManifest(options: {
	readonly database: DatabaseSync;
	readonly manifest: DownloadManifest;
	readonly papers: PaperRepository;
	readonly files: FileRepository;
	readonly library: LibraryRepository;
}): Promise<ManifestImportResult> {
	await options.manifest.load();
	const entries = options.manifest.entries();
	let papersCreated = 0;
	withTransaction(options.database, () => {
		for (const entry of entries) {
			const stored = options.papers.upsert(entryToPaper(entry));
			if (stored.created) papersCreated += 1;
			options.files.record({
				paperId: stored.id,
				relativePath: entry.path,
				sha256: entry.sha256,
				bytes: entry.bytes,
				sourceUrl: entry.url,
				finalUrl: entry.finalUrl,
				...(entry.license === undefined ? {} : { license: entry.license }),
				downloadedAt: entry.downloadedAt,
			});
			options.library.add(stored.id);
		}
	});
	return { entries: entries.length, papersCreated };
}

function entryToPaper(entry: ManifestEntry): Paper {
	return {
		key: entry.paperKey,
		title: entry.title,
		authors: [],
		identifiers: identifiersFromPaperKey(entry.paperKey),
		pdfCandidates: [
			{
				url: entry.url,
				source: "manifest",
				...(entry.license === undefined ? {} : { license: entry.license }),
			},
		],
		fieldsOfStudy: [],
		provenance: [{ provider: "manifest", rawId: entry.paperKey }],
	};
}
