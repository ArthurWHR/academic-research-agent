// Identifier normalization and the keys used for de-duplication. Providers normalize at their edge so
// the rest of the system compares one canonical form.

import type { Paper, PaperIdentifiers } from "./paper.ts";

const DOI_URL_PREFIX = /^https?:\/\/(?:dx\.)?doi\.org\//i;
const ARXIV_URL_PREFIX = /^https?:\/\/(?:www\.|export\.)?arxiv\.org\/(?:abs|pdf)\//i;
const ARXIV_PDF_SUFFIX = /\.pdf$/i;
const ARXIV_VERSION_SUFFIX = /v\d+$/i;

/** A bare, lower-case DOI, or undefined when the input has no usable identifier. */
export function normalizeDoi(value: string | undefined): string | undefined {
	if (value === undefined) return undefined;
	const trimmed = value.trim().replace(DOI_URL_PREFIX, "").toLowerCase();
	return trimmed.length > 0 ? trimmed : undefined;
}

/** An arXiv id without URL prefix, `.pdf` suffix, or version suffix. */
export function normalizeArxivId(value: string | undefined): string | undefined {
	if (value === undefined) return undefined;
	const trimmed = value
		.trim()
		.replace(ARXIV_URL_PREFIX, "")
		.replace(ARXIV_PDF_SUFFIX, "")
		.replace(ARXIV_VERSION_SUFFIX, "");
	return trimmed.length > 0 ? trimmed : undefined;
}

/** Lower-case, accent-folded text with punctuation and repeated whitespace collapsed. */
export function normalizeTitle(value: string): string {
	return value
		.toLowerCase()
		.normalize("NFKD")
		.replace(/\p{M}+/gu, "")
		.replace(/[^\p{L}\p{N}]+/gu, " ")
		.trim();
}

/** A URL-safe slug of a normalized title. */
export function titleSlug(value: string): string {
	return normalizeTitle(value).replace(/\s+/g, "-").slice(0, 80);
}

/**
 * The stable key for a paper. Identifiers win over the title so the same paper keeps the same key
 * when providers disagree on metadata.
 */
export function paperKey(identifiers: PaperIdentifiers, title: string, year: number | undefined): string {
	if (identifiers.doi !== undefined) return `doi:${identifiers.doi}`;
	if (identifiers.arxivId !== undefined) return `arxiv:${identifiers.arxivId}`;
	if (identifiers.semanticScholarId !== undefined) return `s2:${identifiers.semanticScholarId}`;
	if (identifiers.openAlexId !== undefined) return `openalex:${identifiers.openAlexId}`;
	if (identifiers.pubmedId !== undefined) return `pubmed:${identifiers.pubmedId}`;
	const suffix = year === undefined ? "" : `:${year}`;
	return `title:${titleSlug(title)}${suffix}`;
}

/**
 * Keys that identify a record independently of its title. A record with any of these does not
 * need title matching, which would otherwise merge different papers that share a common title.
 */
export function paperStrongKeys(paper: Paper): string[] {
	const keys: string[] = [];
	if (paper.identifiers.doi !== undefined) keys.push(`doi:${paper.identifiers.doi}`);
	if (paper.identifiers.arxivId !== undefined) keys.push(`arxiv:${paper.identifiers.arxivId}`);
	if (paper.identifiers.semanticScholarId !== undefined) {
		keys.push(`s2:${paper.identifiers.semanticScholarId}`);
	}
	if (paper.identifiers.openAlexId !== undefined) {
		keys.push(`openalex:${paper.identifiers.openAlexId}`);
	}
	if (paper.identifiers.pubmedId !== undefined) keys.push(`pubmed:${paper.identifiers.pubmedId}`);
	return keys;
}

/**
 * A title-plus-year key for distinctive titles. Only used when a record has no strong identifier:
 * short titles collide too easily, and identified records match by identifier instead.
 */
export function paperTitleKey(paper: Paper): string | undefined {
	const title = normalizeTitle(paper.title);
	return title.length >= 24 ? `title:${title}:${paper.year ?? "unknown"}` : undefined;
}

/** Every key a record can match another by, for inspection and tests. */
export function paperDedupKeys(paper: Paper): string[] {
	const keys = paperStrongKeys(paper);
	const title = paperTitleKey(paper);
	if (title !== undefined) keys.push(title);
	return keys;
}

/** Recover the identifier embedded in a canonical key such as `doi:10.1000/x`. */
export function identifiersFromPaperKey(key: string): PaperIdentifiers {
	if (key.startsWith("doi:")) return { doi: key.slice(4) };
	if (key.startsWith("arxiv:")) return { arxivId: key.slice(6) };
	if (key.startsWith("s2:")) return { semanticScholarId: key.slice(3) };
	if (key.startsWith("openalex:")) return { openAlexId: key.slice(9) };
	if (key.startsWith("pubmed:")) return { pubmedId: key.slice(7) };
	return {};
}
