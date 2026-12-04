// A server-held search result. URLs live only here; clients and the model see opaque candidate
// ids and can never submit a URL of their own.

import type { Paper } from "./paper.ts";
import type { SearchQuery } from "./query.ts";

export interface PersistedCandidate {
	readonly id: string;
	readonly searchId: string;
	readonly paperId: string;
	readonly paperKey: string;
	readonly title: string;
	readonly url: string;
	readonly source: string;
	readonly license?: string;
	readonly version?: "published" | "preprint" | "unknown";
	readonly displayOrder: number;
}

export interface SearchSnapshot {
	readonly id: string;
	readonly query: SearchQuery;
	readonly createdAt: string;
	readonly expiresAt: string;
	readonly papers: readonly Paper[];
	readonly candidates: readonly PersistedCandidate[];
}

export interface CreateSearchSnapshotInput {
	readonly query: SearchQuery;
	readonly papers: readonly Paper[];
	readonly ttlMs?: number;
}
