// Phase 5 domain types: a cited answer is a message plus snapshot citations that point back into
// the library. Nothing here knows about HTTP, SQLite or a specific LLM.

export type ConversationScopeKind = "library" | "collection";

export interface AnswerScope {
	readonly kind: ConversationScopeKind;
	readonly knowledgeBaseId?: string;
}

export interface ConversationScope extends AnswerScope {}

export interface Conversation {
	readonly id: string;
	readonly title: string;
	readonly scopeKind: ConversationScopeKind;
	readonly scopeId?: string;
	readonly createdAt: string;
	readonly updatedAt: string;
}

export interface ConversationSummary extends Conversation {
	readonly messageCount: number;
	readonly lastMessage?: string;
}

export type MessageRole = "user" | "assistant";

export type MessageStatus =
	| "running"
	| "complete"
	| "insufficient_evidence"
	| "failed"
	| "canceled"
	| "interrupted";

export interface AnswerCitation {
	/** The [n] marker used in the answer. */
	readonly ordinal: number;
	readonly chunkId: string;
	readonly paperId: string;
	readonly documentId: string;
	readonly paperKey: string;
	readonly title: string;
	readonly fileId?: string;
	readonly pageStart: number;
	readonly pageEnd: number;
	readonly sectionPath?: string;
	readonly quote: string;
	readonly score: number;
}

export interface AnswerUsage {
	readonly inputTokens?: number;
	readonly outputTokens?: number;
}

export interface AnswerErrorInfo {
	readonly code: string;
	readonly message: string;
	readonly retryable?: boolean;
}

export interface StoredMessage {
	readonly id: string;
	readonly conversationId: string;
	readonly role: MessageRole;
	readonly content: string;
	readonly status: MessageStatus;
	readonly model?: string;
	readonly usage?: AnswerUsage;
	readonly latencyMs?: number;
	readonly error?: AnswerErrorInfo;
	readonly createdAt: string;
	readonly citations: readonly AnswerCitation[];
}

export interface ConversationDetail extends Conversation {
	readonly messages: readonly StoredMessage[];
}

export type AnswerStatus = "answered" | "insufficient_evidence";

export interface AnswerRequest {
	readonly conversationId?: string;
	readonly scope: AnswerScope;
	readonly question: string;
	readonly signal?: AbortSignal;
}

export interface AnswerResult {
	readonly conversationId: string;
	readonly messageId: string;
	readonly status: AnswerStatus;
	readonly answer: string;
	readonly citations: readonly AnswerCitation[];
	readonly model: string;
	readonly usage?: AnswerUsage;
	readonly latencyMs: number;
	readonly reason?: string;
}

export type AnswerStreamEvent =
	| {
			readonly type: "start";
			readonly conversationId: string;
			readonly messageId: string;
			readonly sources: readonly AnswerSource[];
	  }
	| { readonly type: "delta"; readonly text: string }
	| { readonly type: "done"; readonly result: AnswerResult }
	| { readonly type: "error"; readonly error: AnswerErrorInfo };

/** A retrieved source before the model decides which ones to cite. */
export interface AnswerSource {
	readonly ordinal: number;
	readonly chunkId: string;
	readonly paperId: string;
	readonly documentId: string;
	readonly paperKey: string;
	readonly title: string;
	readonly fileId?: string;
	readonly pageStart: number;
	readonly pageEnd: number;
	readonly sectionPath?: string;
	readonly text: string;
	readonly score: number;
}
