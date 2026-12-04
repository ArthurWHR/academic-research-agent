// A paper the user keeps. Library membership is independent of whether a PDF has been
// downloaded, so search results can be saved before any file is fetched.

import type { DocumentError, DocumentStatus } from "./document.ts";
import type { PaperAuthor } from "./paper.ts";

export interface LibraryFileInfo {
	readonly id: string;
	readonly relativePath: string;
	readonly sha256: string;
	readonly bytes: number;
	readonly downloadedAt: string;
}

export interface LibraryDocumentInfo {
	readonly id: string;
	readonly status: DocumentStatus;
	readonly pageCount?: number;
	readonly chunkCount: number;
	readonly error?: DocumentError;
}

export interface LibraryItem {
	readonly id: string;
	readonly paperId: string;
	readonly paperKey: string;
	readonly title: string;
	readonly authors: readonly PaperAuthor[];
	readonly year?: number;
	readonly venue?: string;
	readonly tags: readonly string[];
	readonly notes?: string;
	readonly addedAt: string;
	/** The newest active file for this paper, when one has been downloaded. */
	readonly file?: LibraryFileInfo;
	/** The newest parse attempt for this paper, when one exists. */
	readonly document?: LibraryDocumentInfo;
}
