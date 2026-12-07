// The only place that assembles a pi-agent-core Agent. Search itself is model-agnostic; this file
// chooses the provider, the model, the system prompt, and the tools.

import { randomUUID } from "node:crypto";
import { Agent } from "@earendil-works/pi-agent-core";
import { createModels, type Provider } from "@earendil-works/pi-ai";
import { anthropicProvider } from "@earendil-works/pi-ai/providers/anthropic";
import { deepseekProvider } from "@earendil-works/pi-ai/providers/deepseek";
import { opencodeGoProvider } from "@earendil-works/pi-ai/providers/opencode-go";
import type { PaperSearcher } from "./search/service.ts";
import { createPaperSearchTool } from "./tools/paper-search.ts";

export const DEFAULT_PROVIDER_ID = "anthropic";

/** Default model per provider id. `RESEARCH_MODEL` or `modelId` overrides it. */
export const DEFAULT_MODEL_IDS: Readonly<Record<string, string>> = {
	anthropic: "claude-sonnet-5-5",
	deepseek: "deepseek-flash",
	"opencode-go": "deepseek-v4.1-flash",
};

const PROVIDER_FACTORIES: Readonly<Record<string, () => Provider>> = {
	anthropic: anthropicProvider,
	deepseek: deepseekProvider,
	"opencode-go": opencodeGoProvider,
};

export const DEFAULT_SYSTEM_PROMPT = `You are an academic research assistant.

Use paper_search to find papers. Ground every claim in a paper returned by the tool and cite its Key.
Never invent titles, authors, DOIs, or PDF URLs. If a search returns nothing, say so and suggest a
broader query or different filters.

This version can search academic metadata but cannot download or parse PDFs. When the user wants a
full text, give the candidate PDF URLs from the search result and ask them to confirm before any
later download step is added.`;

export interface ResearchAgentOptions {
	readonly searcher: PaperSearcher;
	readonly providerId?: string;
	readonly modelId?: string;
	readonly systemPrompt?: string;
	/** Stable per conversation; OpenCode Go uses it as x-opencode-session. */
	readonly sessionId?: string;
}

export function createResearchAgent(options: ResearchAgentOptions): Agent {
	const providerId = options.providerId ?? process.env.RESEARCH_PROVIDER ?? DEFAULT_PROVIDER_ID;
	const providerFactory = PROVIDER_FACTORIES[providerId];
	if (providerFactory === undefined) {
		throw new Error(
			`Unknown provider "${providerId}". Known providers: ${Object.keys(PROVIDER_FACTORIES).join(", ")}`,
		);
	}
	const models = createModels();
	models.setProvider(providerFactory());
	const modelId = options.modelId ?? process.env.RESEARCH_MODEL ?? DEFAULT_MODEL_IDS[providerId];
	if (modelId === undefined) {
		throw new Error(`No default model for provider "${providerId}"; set RESEARCH_MODEL`);
	}
	const model = models.getModel(providerId, modelId);
	if (model === undefined) {
		throw new Error(`Model ${providerId}/${modelId} is not in the catalog`);
	}
	return new Agent({
		initialState: {
			systemPrompt: options.systemPrompt ?? DEFAULT_SYSTEM_PROMPT,
			model,
			tools: [createPaperSearchTool(options.searcher)],
		},
		sessionId: options.sessionId ?? randomUUID(),
		streamFn: models.streamSimple.bind(models),
	});
}
