// Build the embedding provider from app config. Missing configuration is not an error: the
// knowledge base simply runs in keyword-only mode.

import type { EmbeddingSettings } from "../config.ts";
import { OpenAICompatibleEmbeddingProvider } from "./openai-compatible.ts";
import type { EmbeddingProvider } from "./provider.ts";

export function createEmbeddingProvider(
	settings: EmbeddingSettings | undefined,
	fetchImpl?: typeof fetch,
): EmbeddingProvider | undefined {
	if (settings === undefined) return undefined;
	return new OpenAICompatibleEmbeddingProvider({
		baseUrl: settings.baseUrl,
		model: settings.model,
		...(settings.apiKey === undefined ? {} : { apiKey: settings.apiKey }),
		...(settings.dimensions === undefined ? {} : { dimensions: settings.dimensions }),
		timeoutMs: settings.timeoutMs,
		maxAttempts: settings.maxAttempts,
		...(fetchImpl === undefined ? {} : { fetch: fetchImpl }),
	});
}
