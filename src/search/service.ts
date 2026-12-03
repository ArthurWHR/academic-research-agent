// Orchestration over providers: fan out, keep partial results, de-duplicate, rank, then slice. The
// service never downloads a PDF and never imports pi.

import type { Paper } from "../domain/paper.ts";
import {
	clampLimit,
	type SearchPage,
	type SearchQuery,
} from "../domain/query.ts";
import type { HttpClient } from "../transport/http.ts";
import { dedupePapers } from "./dedupe.ts";
import { ProviderError, type SearchContext, type SearchError, type SearchProvider } from "./provider.ts";
import { providerOrderRanker, type Ranker } from "./rank.ts";

export interface SearchOutcome {
	readonly papers: readonly Paper[];
	/** Provider failures that did not prevent the remaining providers from answering. */
	readonly errors: readonly SearchError[];
	/** The largest total reported by any provider. Approximate when several providers answer. */
	readonly total?: number;
	/** The furthest next offset reported by any provider. */
	readonly nextOffset?: number;
}

/** The narrow surface the tool adapter needs, so tests do not have to construct a full service. */
export interface PaperSearcher {
	search(query: SearchQuery, options?: { readonly signal?: AbortSignal }): Promise<SearchOutcome>;
}

export interface SearchServiceOptions {
	readonly providers: readonly SearchProvider[];
	readonly http: HttpClient;
	/** API keys by provider id. Providers without a key still run. */
	readonly apiKeys?: Readonly<Record<string, string | undefined>>;
	readonly ranker?: Ranker;
}

export class InvalidSearchQueryError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "InvalidSearchQueryError";
	}
}

export class SearchService implements PaperSearcher {
	readonly #providers: readonly SearchProvider[];
	readonly #http: HttpClient;
	readonly #apiKeys: Readonly<Record<string, string | undefined>>;
	readonly #ranker: Ranker;

	constructor(options: SearchServiceOptions) {
		this.#providers = [...options.providers].sort((left, right) => left.priority - right.priority);
		this.#http = options.http;
		this.#apiKeys = options.apiKeys ?? {};
		this.#ranker = options.ranker ?? providerOrderRanker;
	}

	async search(
		query: SearchQuery,
		options: { readonly signal?: AbortSignal } = {},
	): Promise<SearchOutcome> {
		const text = query.text.trim();
		if (text.length === 0) throw new InvalidSearchQueryError("query.text must not be empty");
		const normalized: SearchQuery = { ...query, text };
		const results = await Promise.all(
			this.#providers.map(async (provider) => {
				try {
					const page = await provider.search(
						normalized,
						this.#contextFor(provider, options.signal),
					);
					return { kind: "page", page } as const;
				} catch (error) {
					if (options.signal?.aborted === true) throw error;
					return { kind: "error", error: toSearchError(provider, error) } as const;
				}
			}),
		);
		if (options.signal?.aborted === true) {
			throw options.signal.reason ?? new Error("aborted");
		}
		const pages: SearchPage[] = [];
		const errors: SearchError[] = [];
		for (const result of results) {
			if (result.kind === "page") pages.push(result.page);
			else errors.push(result.error);
		}
		const merged = dedupePapers(pages.flatMap((page) => page.papers));
		const ranked = this.#ranker.rank(merged, normalized);
		const papers = ranked.slice(0, clampLimit(normalized.limit));
		const total = aggregateTotal(pages);
		const nextOffset = aggregateNextOffset(pages);
		return {
			papers,
			errors,
			...(total === undefined ? {} : { total }),
			...(nextOffset === undefined ? {} : { nextOffset }),
		};
	}

	#contextFor(provider: SearchProvider, signal: AbortSignal | undefined): SearchContext {
		const apiKey = this.#apiKeys[provider.id];
		return {
			http: this.#http,
			...(signal === undefined ? {} : { signal }),
			...(apiKey === undefined ? {} : { apiKey }),
		};
	}
}

function aggregateTotal(pages: readonly SearchPage[]): number | undefined {
	let total: number | undefined;
	for (const page of pages) {
		if (page.total === undefined) continue;
		total = total === undefined ? page.total : Math.max(total, page.total);
	}
	return total;
}

function aggregateNextOffset(pages: readonly SearchPage[]): number | undefined {
	let next: number | undefined;
	for (const page of pages) {
		if (page.nextOffset === undefined) continue;
		next = next === undefined ? page.nextOffset : Math.max(next, page.nextOffset);
	}
	return next;
}

function toSearchError(provider: SearchProvider, error: unknown): SearchError {
	if (error instanceof ProviderError) {
		return {
			kind: error.kind,
			provider: provider.id,
			message: error.message,
			...(error.retryAfterMs === undefined ? {} : { retryAfterMs: error.retryAfterMs }),
		};
	}
	return {
		kind: "protocol",
		provider: provider.id,
		message: error instanceof Error ? error.message : String(error),
	};
}
