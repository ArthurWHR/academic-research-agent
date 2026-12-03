// The provider-neutral paper shape every search provider must produce. Nothing here knows about HTTP,
// a specific catalog, or pi.

export interface PaperIdentifiers {
	readonly doi?: string;
	readonly arxivId?: string;
	readonly semanticScholarId?: string;
	readonly openAlexId?: string;
	readonly pubmedId?: string;
	readonly url?: string;
}

export interface PaperAuthor {
	readonly name: string;
	readonly authorId?: string;
}

export interface PdfCandidate {
	readonly url: string;
	readonly source: string;
	readonly license?: string;
	readonly version?: "published" | "preprint" | "unknown";
}

export interface PaperProvenance {
	readonly provider: string;
	readonly rawId: string;
}

export interface Paper {
	/** Stable de-duplication key: `doi:...`, `arxiv:...`, `s2:...`, or a title slug. */
	readonly key: string;
	readonly title: string;
	readonly abstract?: string;
	readonly authors: readonly PaperAuthor[];
	readonly year?: number;
	readonly venue?: string;
	readonly publicationDate?: string;
	readonly identifiers: PaperIdentifiers;
	/** Possible PDF locations. Search never downloads them. */
	readonly pdfCandidates: readonly PdfCandidate[];
	readonly citationCount?: number;
	readonly referenceCount?: number;
	readonly influentialCitationCount?: number;
	readonly isOpenAccess?: boolean;
	readonly fieldsOfStudy: readonly string[];
	/** Where this record came from, one entry per provider that contributed. */
	readonly provenance: readonly PaperProvenance[];
}
