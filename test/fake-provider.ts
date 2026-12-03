// Shared test doubles and paper builders. Tests never touch the network.

import type { Paper } from "../src/domain/paper.ts";
import type { SearchPage, SearchQuery } from "../src/domain/query.ts";
import type { SearchContext, SearchProvider } from "../src/search/provider.ts";
import type { HttpClient } from "../src/transport/http.ts";

export function makePaper(overrides: Partial<Paper> = {}): Paper {
	return {
		key: "doi:10.1000/test",
		title: "A Sufficiently Long Paper Title For Testing",
		authors: [{ name: "Ada Lovelace" }],
		identifiers: { doi: "10.1000/test" },
		pdfCandidates: [],
		fieldsOfStudy: [],
		provenance: [{ provider: "fake", rawId: "1" }],
		...overrides,
	};
}

export class FakeProvider implements SearchProvider {
	readonly id: string;
	readonly priority: number;
	readonly queries: SearchQuery[] = [];
	readonly contexts: SearchContext[] = [];
	readonly #result: SearchPage | Error;

	constructor(id: string, result: SearchPage | Error, priority = 0) {
		this.id = id;
		this.#result = result;
		this.priority = priority;
	}

	async search(query: SearchQuery, context: SearchContext): Promise<SearchPage> {
		this.queries.push(query);
		this.contexts.push(context);
		if (this.#result instanceof Error) throw this.#result;
		return this.#result;
	}
}

export const unusedHttp: HttpClient = {
	async get() {
		throw new Error("HTTP must not be called in this test");
	},
};
