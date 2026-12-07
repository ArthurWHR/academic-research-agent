// The LLM boundary. AnswerService depends on this tiny streaming port; production uses Pi's
// OpenCode Go adapter and tests inject a scripted model.

export interface ChatMessage {
	readonly role: "system" | "user" | "assistant";
	readonly content: string;
}

export interface ChatUsage {
	readonly inputTokens?: number;
	readonly outputTokens?: number;
}

export type ChatStreamEvent =
	| { readonly type: "delta"; readonly text: string }
	| { readonly type: "done"; readonly usage?: ChatUsage };

export interface ChatStreamOptions {
	readonly maxTokens?: number;
	readonly temperature?: number;
	readonly signal?: AbortSignal;
	/** Stable per conversation; OpenCode Go forwards it as x-opencode-session. */
	readonly sessionId?: string;
}

export interface ChatModel {
	readonly provider: string;
	readonly model: string;
	stream(
		messages: readonly ChatMessage[],
		options?: ChatStreamOptions,
	): AsyncIterable<ChatStreamEvent>;
}

export type ChatModelErrorCode =
	| "llm_unauthorized"
	| "llm_rate_limited"
	| "llm_timeout"
	| "llm_unavailable"
	| "llm_invalid_output"
	| "llm_failed";

export class ChatModelError extends Error {
	readonly code: ChatModelErrorCode;
	readonly retryable: boolean;

	constructor(code: ChatModelErrorCode, message: string, retryable = false) {
		super(message);
		this.name = "ChatModelError";
		this.code = code;
		this.retryable = retryable;
	}
}
