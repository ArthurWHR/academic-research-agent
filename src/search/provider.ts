// The provider contract. A provider turns one SearchQuery into provider-neutral Papers and reports
// failures as typed values instead of transport-specific exceptions.

import type { Paper } from "../domain/paper.ts";
import type { SearchPage, SearchQuery } from "../domain/query.ts";
import type { HttpClient } from "../transport/http.ts";

export interface SearchContext {
	readonly http: HttpClient;
	readonly signal?: AbortSignal;
	readonly apiKey?: string;
}

export interface SearchProvider {
	readonly id: string;
	/** Lower runs first. Used for merge precedence and result order. */
	readonly priority: number;
	search(query: SearchQuery, context: SearchContext): Promise<SearchPage>;
}

export type SearchErrorKind =
	| "rate_limited"
	| "unauthorized"
	| "invalid_query"
	| "network"
	| "protocol";

export interface SearchError {
	readonly kind: SearchErrorKind;
	readonly provider: string;
	readonly message: string;
	readonly retryAfterMs?: number;
}

/** A failure a provider understands; transport errors and unknown failures are mapped by the service. */
export class ProviderError extends Error {
	readonly kind: SearchErrorKind;
	readonly retryAfterMs: number | undefined;

	constructor(kind: SearchErrorKind, message: string, retryAfterMs?: number) {
		super(message);
		this.name = "ProviderError";
		this.kind = kind;
		this.retryAfterMs = retryAfterMs;
	}
}
