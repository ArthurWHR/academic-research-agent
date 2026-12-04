// Provider wiring. Adding a provider is a new entry in this file; the service and tool stay unchanged.

import type { AppConfig } from "../config.ts";
import { FetchHttpClient, type HttpClient } from "../transport/http.ts";
import { OPENALEX_ID, OpenAlexProvider } from "./providers/openalex.ts";
import {
	SEMANTIC_SCHOLAR_ID,
	SemanticScholarProvider,
} from "./providers/semantic-scholar.ts";
import type { SearchProvider } from "./provider.ts";
import { SearchService } from "./service.ts";

export function createSearchService(
	config: AppConfig,
	http: HttpClient = new FetchHttpClient({
		timeoutMs: config.httpTimeoutMs,
		maxAttempts: config.httpMaxAttempts,
	}),
): SearchService {
	const providers: SearchProvider[] = [
		new OpenAlexProvider({
			baseUrl: config.openAlexBaseUrl,
			priority: 0,
			...(config.openAlexMailto === undefined ? {} : { mailto: config.openAlexMailto }),
		}),
	];
	const apiKeys: Record<string, string> = {};
	if (config.openAlexApiKey !== undefined) apiKeys[OPENALEX_ID] = config.openAlexApiKey;
	// Semantic Scholar is an optional second source. Without a key it is usually rate limited by
	// the shared pool, so it only joins when a key is configured.
	if (config.semanticScholarApiKey !== undefined) {
		providers.push(
			new SemanticScholarProvider({
				baseUrl: config.semanticScholarBaseUrl,
				priority: 1,
			}),
		);
		apiKeys[SEMANTIC_SCHOLAR_ID] = config.semanticScholarApiKey;
	}
	return new SearchService({
		providers,
		http,
		...(Object.keys(apiKeys).length === 0 ? {} : { apiKeys }),
	});
}
