// Query and page types shared by the service, providers, and the tool adapter.

import type { Paper } from "./paper.ts";

export type SearchSort = "relevance" | "citationCount" | "publicationDate";

export interface YearRange {
	readonly from?: number;
	readonly to?: number;
}

export interface SearchQuery {
	readonly text: string;
	/** Results per page. Providers clamp this to their own maximum. */
	readonly limit?: number;
	/** Zero-based result offset. */
	readonly offset?: number;
	readonly year?: YearRange;
	readonly venue?: string;
	readonly fieldsOfStudy?: readonly string[];
	readonly openAccessOnly?: boolean;
	readonly minCitationCount?: number;
	readonly sort?: SearchSort;
}

export interface SearchPage {
	readonly papers: readonly Paper[];
	/** Total matching papers reported by the provider, when it reports one. */
	readonly total?: number;
	/** Offset of the next page, when the provider reports one. */
	readonly nextOffset?: number;
}

export const DEFAULT_SEARCH_LIMIT = 10;
export const MAX_SEARCH_LIMIT = 100;

/** Clamp a requested limit into the range every provider accepts. */
export function clampLimit(limit: number | undefined): number {
	if (limit === undefined || !Number.isFinite(limit)) return DEFAULT_SEARCH_LIMIT;
	return Math.min(MAX_SEARCH_LIMIT, Math.max(1, Math.trunc(limit)));
}

/** A non-negative offset, or 0. */
export function clampOffset(offset: number | undefined): number {
	if (offset === undefined || !Number.isFinite(offset)) return 0;
	return Math.max(0, Math.trunc(offset));
}
