// Production ChatModel backed by Pi's OpenCode Go provider. The provider owns the base URL,
// authentication and the required x-opencode-session header; this adapter only normalizes the
// stream events AnswerService understands.

import { createModels, type Api, type Model } from "@earendil-works/pi-ai";
import { opencodeGoProvider } from "@earendil-works/pi-ai/providers/opencode-go";
import {
	ChatModelError,
	type ChatMessage,
	type ChatModel,
	type ChatStreamEvent,
	type ChatStreamOptions,
	type ChatUsage,
} from "./model.ts";

export interface PiChatModelOptions {
	readonly providerId?: string;
	readonly modelId?: string;
}

const DEFAULT_PROVIDER_ID = "opencode-go";
const DEFAULT_MODEL_ID = "deepseek-v4.1-flash";

export class PiChatModel implements ChatModel {
	readonly provider: string;
	readonly model: string;
	readonly #models: ReturnType<typeof createModels>;
	readonly #model: Model<Api>;

	constructor(options: PiChatModelOptions = {}) {
		this.provider = options.providerId ?? DEFAULT_PROVIDER_ID;
		this.model = options.modelId ?? DEFAULT_MODEL_ID;
		if (this.provider !== "opencode-go") {
			throw new ChatModelError(
				"llm_failed",
				`Unsupported answer provider: ${this.provider}`,
			);
		}
		this.#models = createModels();
		this.#models.setProvider(opencodeGoProvider());
		const model = this.#models.getModel(this.provider, this.model);
		if (model === undefined) {
			throw new ChatModelError(
				"llm_failed",
				`Model ${this.provider}/${this.model} is not in the Pi catalog`,
			);
		}
		this.#model = model;
	}

	async *stream(
		messages: readonly ChatMessage[],
		options: ChatStreamOptions = {},
	): AsyncIterable<ChatStreamEvent> {
		const systemPrompt = messages
			.filter((message) => message.role === "system")
			.map((message) => message.content)
			.join("\n\n");
		const contextMessages = messages
			.filter((message) => message.role === "user")
			.map((message) => ({
				role: "user" as const,
				content: message.content,
				timestamp: Date.now(),
			}));
		if (contextMessages.length === 0) {
			throw new ChatModelError("llm_invalid_output", "The answer prompt is empty");
		}

		let stream: AsyncIterable<unknown>;
		try {
			stream = this.#models.streamSimple(
				this.#model,
				{
					...(systemPrompt.length === 0 ? {} : { systemPrompt }),
					messages: contextMessages,
				},
				{
					...(options.maxTokens === undefined ? {} : { maxTokens: options.maxTokens }),
					...(options.temperature === undefined
						? {}
						: { temperature: options.temperature }),
					...(options.signal === undefined ? {} : { signal: options.signal }),
					...(options.sessionId === undefined ? {} : { sessionId: options.sessionId }),
				},
			);
		} catch (error) {
			throw mapModelError(error);
		}

		try {
			for await (const raw of stream) {
				const event = raw as {
					readonly type?: unknown;
					readonly delta?: unknown;
					readonly reason?: unknown;
					readonly message?: { readonly usage?: unknown };
				};
				if (event.type === "text_delta") {
					if (typeof event.delta === "string" && event.delta.length > 0) {
						yield { type: "delta", text: event.delta };
					}
					continue;
				}
				if (event.type === "done") {
					yield {
						type: "done",
						...(toUsage(event.message?.usage) === undefined
							? {}
							: { usage: toUsage(event.message?.usage) }),
					};
					return;
				}
				if (event.type === "error") {
					throw mapModelError(event);
				}
			}
		} catch (error) {
			if (options.signal?.aborted === true) throw error;
			throw mapModelError(error);
		}
	}
}

function toUsage(value: unknown): ChatUsage | undefined {
	if (typeof value !== "object" || value === null) return undefined;
	const record = value as Record<string, unknown>;
	const input = typeof record.input === "number" ? record.input : undefined;
	const output = typeof record.output === "number" ? record.output : undefined;
	if (input === undefined && output === undefined) return undefined;
	return {
		...(input === undefined ? {} : { inputTokens: input }),
		...(output === undefined ? {} : { outputTokens: output }),
	};
}

function mapModelError(error: unknown): ChatModelError {
	if (error instanceof ChatModelError) return error;
	if (error instanceof DOMException && error.name === "AbortError") {
		return new ChatModelError("llm_failed", "The answer was canceled");
	}
	const message = error instanceof Error ? error.message : String(error);
	const lower = message.toLowerCase();
	if (lower.includes("401") || lower.includes("403") || lower.includes("unauthorized")) {
		return new ChatModelError("llm_unauthorized", message, false);
	}
	if (lower.includes("429") || lower.includes("rate limit")) {
		return new ChatModelError("llm_rate_limited", message, true);
	}
	if (lower.includes("timeout") || lower.includes("timed out")) {
		return new ChatModelError("llm_timeout", message, true);
	}
	if (lower.includes("missing x-opencode-session") || lower.includes("entitlement")) {
		return new ChatModelError("llm_unauthorized", message, false);
	}
	return new ChatModelError("llm_unavailable", message, true);
}
