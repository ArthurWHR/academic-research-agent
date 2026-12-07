// RAG answer service: retrieve, prompt, stream, validate citations, persist. The LLM is a port so
// all of this can be tested offline with a scripted model.

import type {
	AnswerCitation,
	AnswerErrorInfo,
	AnswerRequest,
	AnswerResult,
	AnswerScope,
	AnswerSource,
	AnswerStatus,
	AnswerStreamEvent,
	ConversationDetail,
	ConversationSummary,
	StoredMessage,
} from "../domain/answer.ts";
import type { KnowledgeBaseService } from "../knowledge/knowledge-base-service.ts";
import type { HybridRetriever } from "../rag/hybrid-retriever.ts";
import type { ConversationRepository } from "../store/conversation-repository.ts";
import { isInsufficientEvidence, validateAnswer } from "./citations.ts";
import { buildAnswerMessages } from "./prompt.ts";
import {
	ChatModelError,
	type ChatMessage,
	type ChatModel,
	type ChatUsage,
} from "./model.ts";

const DEFAULT_TOP_K = 10;
const DEFAULT_MAX_CONTEXT_CHARS = 12_000;
const DEFAULT_MAX_TOKENS = 1_200;
const DEFAULT_TIMEOUT_MS = 60_000;
const DEFAULT_TEMPERATURE = 0.2;
const MAX_HISTORY_MESSAGES = 6;
const MAX_QUESTION_CHARS = 2_000;
const MAX_ANSWER_CONTEXT_CHARS = 50_000;

export type AnswerErrorCode =
	| "invalid_question"
	| "conversation_not_found"
	| "scope_mismatch"
	| "invalid_scope"
	| "answer_canceled"
	| "answer_timeout"
	| "answer_failed";

export class AnswerError extends Error {
	readonly code: AnswerErrorCode;
	readonly status: number;
	readonly retryable: boolean;

	constructor(code: AnswerErrorCode, message: string, status: number, retryable = false) {
		super(message);
		this.name = "AnswerError";
		this.code = code;
		this.status = status;
		this.retryable = retryable;
	}
}

export interface AnswerServiceOptions {
	readonly retrieval: HybridRetriever;
	readonly knowledgeBases: KnowledgeBaseService;
	readonly conversations: ConversationRepository;
	readonly model: ChatModel;
	readonly topK?: number;
	readonly maxContextChars?: number;
	readonly maxTokens?: number;
	readonly timeoutMs?: number;
	readonly temperature?: number;
}

export class AnswerService {
	readonly #retrieval: HybridRetriever;
	readonly #knowledgeBases: KnowledgeBaseService;
	readonly #conversations: ConversationRepository;
	readonly #model: ChatModel;
	readonly #topK: number;
	readonly #maxContextChars: number;
	readonly #maxTokens: number;
	readonly #timeoutMs: number;
	readonly #temperature: number;

	constructor(options: AnswerServiceOptions) {
		this.#retrieval = options.retrieval;
		this.#knowledgeBases = options.knowledgeBases;
		this.#conversations = options.conversations;
		this.#model = options.model;
		this.#topK = clamp(options.topK, DEFAULT_TOP_K, 1, 20);
		this.#maxContextChars = clamp(
			options.maxContextChars,
			DEFAULT_MAX_CONTEXT_CHARS,
			2_000,
			MAX_ANSWER_CONTEXT_CHARS,
		);
		this.#maxTokens = clamp(options.maxTokens, DEFAULT_MAX_TOKENS, 256, 8_192);
		this.#timeoutMs = clamp(options.timeoutMs, DEFAULT_TIMEOUT_MS, 10_000, 300_000);
		this.#temperature = Math.min(2, Math.max(0, options.temperature ?? DEFAULT_TEMPERATURE));
	}

	get modelName(): string {
		return this.#model.model;
	}

	listConversations(limit = 50): ConversationSummary[] {
		return this.#conversations.list(limit);
	}

	getConversation(id: string): ConversationDetail | undefined {
		return this.#conversations.detail(id);
	}

	removeConversation(id: string): boolean {
		return this.#conversations.remove(id);
	}

	/** Consume the stream and return only the final answer (used by /api/chat and tests). */
	async answer(request: AnswerRequest): Promise<AnswerResult> {
		let result: AnswerResult | undefined;
		for await (const event of this.stream(request)) {
			if (event.type === "done") result = event.result;
			if (event.type === "error") {
				throw new AnswerError(
					mapStreamErrorCode(event.error.code),
					event.error.message,
					statusForCode(event.error.code),
					event.error.retryable === true,
				);
			}
		}
		if (result === undefined) {
			throw new AnswerError("answer_failed", "The answer did not complete", 502, true);
		}
		return result;
	}

	async *stream(request: AnswerRequest): AsyncIterable<AnswerStreamEvent> {
		const question = request.question.trim();
		if (question.length === 0 || question.length > MAX_QUESTION_CHARS) {
			throw new AnswerError(
				"invalid_question",
				`Question must be 1-${MAX_QUESTION_CHARS} characters`,
				400,
			);
		}
		const scope = this.#resolveScope(request.scope);
		const conversation = this.#conversationFor(request.conversationId, scope, question);
		const previous = this.#conversations.detail(conversation.id);
		const history = (previous?.messages ?? [])
			.filter(
				(message) =>
					message.status === "complete" ||
					message.status === "insufficient_evidence",
			)
			.slice(-MAX_HISTORY_MESSAGES)
			.map((message) => ({ role: message.role, content: message.content }));

		this.#conversations.appendMessage({
			conversationId: conversation.id,
			role: "user",
			content: question,
			status: "complete",
		});

		const started = performance.now();
		const retrievalText = this.#retrievalText(question, history);
		const retrieval = await this.#retrieval.search({
			knowledgeBaseId: scope.knowledgeBaseId,
			text: retrievalText,
			limit: this.#topK,
			...(request.signal === undefined ? {} : { signal: request.signal }),
		});
		const sources = this.#sourcesFromHits(retrieval.hits);
		if (sources.length === 0) {
			const reason = "No passages in this library matched the question.";
			const message = this.#conversations.appendMessage({
				conversationId: conversation.id,
				role: "assistant",
				content: reason,
				status: "insufficient_evidence",
				model: this.#model.model,
				latencyMs: Math.round(performance.now() - started),
				error: { code: "insufficient_evidence", message: reason },
			});
			yield {
				type: "start",
				conversationId: conversation.id,
				messageId: message.id,
				sources,
			};
			yield {
				type: "done",
				result: {
					conversationId: conversation.id,
					messageId: message.id,
					status: "insufficient_evidence",
					answer: reason,
					citations: [],
					model: this.#model.model,
					latencyMs: message.latencyMs ?? 0,
					reason,
				},
			};
			return;
		}

		const assistant = this.#conversations.appendMessage({
			conversationId: conversation.id,
			role: "assistant",
			content: "",
			status: "running",
			model: this.#model.model,
		});
		yield {
			type: "start",
			conversationId: conversation.id,
			messageId: assistant.id,
			sources,
		};

		const promptMessages = buildAnswerMessages({ question, history, sources });
		const { signal, cleanup, timedOut } = composeAnswerSignal(
			request.signal,
			this.#timeoutMs,
		);
		let answerText = "";
		let usage: ChatUsage | undefined;
		try {
			for await (const event of this.#model.stream(promptMessages, {
				maxTokens: this.#maxTokens,
				temperature: this.#temperature,
				signal,
				sessionId: conversation.id,
			})) {
				if (event.type === "delta") {
					answerText += event.text;
					yield { type: "delta", text: event.text };
				} else if (event.type === "done") {
					usage = event.usage;
				}
			}
			const latencyMs = Math.round(performance.now() - started);
			if (timedOut()) {
				throw new ChatModelError("llm_timeout", "The answer timed out", true);
			}
			if (request.signal?.aborted === true) {
				throw new ChatModelError("llm_failed", "The answer was canceled");
			}
			const validation = validateAnswer(answerText, sources);
			const status: MessageStatusForAnswer =
				validation.status === "answered" ? "complete" : "insufficient_evidence";
			const content =
				validation.status === "answered"
					? answerText.trim()
					: isInsufficientEvidence(answerText)
						? validation.reason ?? "Not enough evidence in the library."
						: answerText.trim();
			const citations =
				validation.status === "answered" ? validation.citations : [];
			const error: AnswerErrorInfo | undefined =
				validation.status === "answered"
					? undefined
					: {
							code:
								validation.invalidOrdinals.length > 0
									? "invalid_citations"
									: "insufficient_evidence",
							message: validation.reason ?? "Not enough evidence in the library.",
							retryable: false,
						};
			const updated = this.#conversations.updateMessage(assistant.id, {
				content,
				status,
				...(usage === undefined ? {} : { usage }),
				latencyMs,
				...(error === undefined ? {} : { error }),
			});
			if (citations.length > 0) {
				this.#conversations.appendCitations(assistant.id, citations);
			}
			const result: AnswerResult = {
				conversationId: conversation.id,
				messageId: assistant.id,
				status: validation.status,
				answer: updated.content,
				citations,
				model: this.#model.model,
				...(usage === undefined ? {} : { usage }),
				latencyMs,
				...(validation.reason === undefined ? {} : { reason: validation.reason }),
			};
			yield { type: "done", result };
		} catch (error) {
			const latencyMs = Math.round(performance.now() - started);
			const failure = this.#failureFor(error, request.signal, timedOut());
			this.#conversations.updateMessage(assistant.id, {
				content: answerText.trim(),
				status: failure.status,
				...(failure.usage === undefined ? {} : { usage: failure.usage }),
				latencyMs,
				error: failure.error,
			});
			yield { type: "error", error: failure.error };
		} finally {
			cleanup();
		}
	}

	#failureFor(
		error: unknown,
		signal: AbortSignal | undefined,
		timedOut: boolean,
	): {
		status: "failed" | "canceled";
		error: AnswerErrorInfo;
		usage?: ChatUsage;
	} {
		if (timedOut || (error instanceof ChatModelError && error.code === "llm_timeout")) {
			return {
				status: "failed",
				error: {
					code: "answer_timeout",
					message: "The answer timed out.",
					retryable: true,
				},
			};
		}
		if (signal?.aborted === true) {
			return {
				status: "canceled",
				error: {
					code: "answer_canceled",
					message: "The answer was canceled.",
					retryable: true,
				},
			};
		}
		if (error instanceof ChatModelError) {
			return {
				status: "failed",
				error: {
					code: error.code,
					message: error.message,
					retryable: error.retryable,
				},
			};
		}
		return {
			status: "failed",
			error: {
				code: "answer_failed",
				message: error instanceof Error ? error.message : String(error),
				retryable: true,
			},
		};
	}

	#resolveScope(scope: AnswerScope): {
		kind: "library" | "collection";
		knowledgeBaseId: string;
		scopeId?: string;
	} {
		if (scope.kind === "library") {
			return {
				kind: "library",
				knowledgeBaseId: this.#knowledgeBases.ensureDefault().id,
			};
		}
		if (scope.knowledgeBaseId === undefined || scope.knowledgeBaseId.length === 0) {
			throw new AnswerError(
				"invalid_scope",
				"A collection id is required for collection-scoped answers",
				400,
			);
		}
		const base = this.#knowledgeBases.get(scope.knowledgeBaseId);
		if (base === undefined) {
			throw new AnswerError("invalid_scope", "Collection not found", 404);
		}
		return {
			kind: "collection",
			knowledgeBaseId: base.id,
			scopeId: base.id,
		};
	}

	#conversationFor(
		conversationId: string | undefined,
		scope: { kind: "library" | "collection"; scopeId?: string },
		question: string,
	) {
		if (conversationId === undefined) {
			return this.#conversations.create({
				title: question.replace(/\s+/g, " ").slice(0, 60),
				scopeKind: scope.kind,
				...(scope.scopeId === undefined ? {} : { scopeId: scope.scopeId }),
			});
		}
		const conversation = this.#conversations.get(conversationId);
		if (conversation === undefined) {
			throw new AnswerError("conversation_not_found", "Conversation not found", 404);
		}
		if (
			conversation.scopeKind !== scope.kind ||
			(conversation.scopeId ?? undefined) !== scope.scopeId
		) {
			throw new AnswerError(
				"scope_mismatch",
				"This conversation belongs to a different library or collection",
				409,
			);
		}
		return conversation;
	}

	#retrievalText(
		question: string,
		history: readonly { readonly role: "user" | "assistant"; readonly content: string }[],
	): string {
		if (question.length >= 60) return question;
		const lastUser = [...history].reverse().find((message) => message.role === "user");
		if (lastUser === undefined) return question;
		return `${lastUser.content.slice(-500)} ${question}`;
	}

	#sourcesFromHits(
		hits: readonly {
			readonly chunkId: string;
			readonly paperId: string;
			readonly documentId: string;
			readonly fileId?: string;
			readonly paperKey: string;
			readonly title: string;
			readonly pageStart: number;
			readonly pageEnd: number;
			readonly sectionPath?: string;
			readonly text: string;
			readonly score: number;
		}[],
	): AnswerSource[] {
		const sources: AnswerSource[] = [];
		let used = 0;
		for (const hit of hits) {
			const text = hit.text.trim();
			if (text.length === 0) continue;
			const remaining = this.#maxContextChars - used;
			if (remaining <= 0 && sources.length > 0) break;
			const slice = text.length > remaining ? text.slice(0, Math.max(0, remaining)) : text;
			if (slice.length === 0) continue;
			sources.push({
				ordinal: sources.length + 1,
				chunkId: hit.chunkId,
				paperId: hit.paperId,
				documentId: hit.documentId,
				paperKey: hit.paperKey,
				title: hit.title,
				...(hit.fileId === undefined ? {} : { fileId: hit.fileId }),
				pageStart: hit.pageStart,
				pageEnd: hit.pageEnd,
				...(hit.sectionPath === undefined ? {} : { sectionPath: hit.sectionPath }),
				text: slice,
				score: hit.score,
			});
			used += slice.length;
		}
		return sources;
	}
}

type MessageStatusForAnswer = "complete" | "insufficient_evidence";

function composeAnswerSignal(
	outer: AbortSignal | undefined,
	timeoutMs: number,
): {
	signal: AbortSignal;
	cleanup: () => void;
	timedOut: () => boolean;
} {
	const controller = new AbortController();
	let timedOut = false;
	const timer = setTimeout(() => {
		timedOut = true;
		controller.abort(new DOMException("Answer timed out", "TimeoutError"));
	}, timeoutMs);
	const onAbort = () => controller.abort(outer?.reason);
	if (outer?.aborted === true) controller.abort(outer.reason);
	else outer?.addEventListener("abort", onAbort, { once: true });
	return {
		signal: controller.signal,
		timedOut: () => timedOut,
		cleanup: () => {
			clearTimeout(timer);
			outer?.removeEventListener("abort", onAbort);
		},
	};
}

function clamp(value: number | undefined, fallback: number, min: number, max: number): number {
	if (value === undefined || !Number.isFinite(value)) return fallback;
	return Math.min(max, Math.max(min, Math.trunc(value)));
}

function mapStreamErrorCode(code: string): AnswerErrorCode {
	switch (code) {
		case "answer_canceled":
			return "answer_canceled";
		case "answer_timeout":
		case "llm_timeout":
			return "answer_timeout";
		default:
			return "answer_failed";
	}
}

function statusForCode(code: string): number {
	switch (code) {
		case "answer_canceled":
			return 499;
		case "answer_timeout":
			return 504;
		case "llm_unauthorized":
			return 502;
		case "llm_rate_limited":
			return 503;
		default:
			return 502;
	}
}
