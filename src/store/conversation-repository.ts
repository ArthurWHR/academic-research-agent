// Conversations and cited answers. Messages are append-only except for the assistant row's final
// status/content; citations are immutable snapshots written once when the answer completes.

import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
	AnswerCitation,
	AnswerErrorInfo,
	AnswerUsage,
	Conversation,
	ConversationDetail,
	ConversationScopeKind,
	ConversationSummary,
	MessageRole,
	MessageStatus,
	StoredMessage,
} from "../domain/answer.ts";
import { withTransaction } from "./database.ts";
import {
	parseJson,
	readNumber,
	readOptionalNumber,
	readOptionalString,
	readString,
	toJson,
} from "./rows.ts";

export interface CreateConversationInput {
	readonly title: string;
	readonly scopeKind: ConversationScopeKind;
	readonly scopeId?: string;
}

export interface AppendMessageInput {
	readonly conversationId: string;
	readonly role: MessageRole;
	readonly content: string;
	readonly status: MessageStatus;
	readonly model?: string;
	readonly usage?: AnswerUsage;
	readonly latencyMs?: number;
	readonly error?: AnswerErrorInfo;
}

export interface UpdateMessageInput {
	readonly content?: string;
	readonly status: MessageStatus;
	readonly model?: string;
	readonly usage?: AnswerUsage;
	readonly latencyMs?: number;
	readonly error?: AnswerErrorInfo;
}

export class ConversationRepository {
	readonly #database: DatabaseSync;

	constructor(database: DatabaseSync) {
		this.#database = database;
	}

	create(input: CreateConversationInput): Conversation {
		const id = randomUUID();
		const now = new Date().toISOString();
		this.#database
			.prepare(
				`INSERT INTO conversations
				 (id, title, scope_kind, scope_id, created_at, updated_at)
				 VALUES (?, ?, ?, ?, ?, ?)`,
			)
			.run(
				id,
				input.title,
				input.scopeKind,
				input.scopeId ?? null,
				now,
				now,
			);
		const conversation = this.get(id);
		if (conversation === undefined) {
			throw new Error("Conversation disappeared after insert");
		}
		return conversation;
	}

	get(id: string): Conversation | undefined {
		const row = this.#database.prepare("SELECT * FROM conversations WHERE id = ?").get(id);
		return row === undefined ? undefined : rowToConversation(row);
	}

	list(limit = 50): ConversationSummary[] {
		const rows = this.#database
			.prepare(
				`SELECT
					c.*,
					(SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS message_count,
					(SELECT substr(m.content, 1, 160) FROM messages m
					 WHERE m.conversation_id = c.id
					 ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1) AS last_message
				 FROM conversations c
				 ORDER BY c.updated_at DESC, c.id ASC
				 LIMIT ?`,
			)
			.all(limit);
		return rows.map((row) => ({
			...rowToConversation(row),
			messageCount: readNumber(row, "message_count"),
			...(readOptionalString(row, "last_message") === undefined
				? {}
				: { lastMessage: readOptionalString(row, "last_message") }),
		}));
	}

	detail(id: string): ConversationDetail | undefined {
		const conversation = this.get(id);
		if (conversation === undefined) return undefined;
		const messages = this.#database
			.prepare(
				`SELECT * FROM messages
				 WHERE conversation_id = ?
				 ORDER BY created_at ASC, rowid ASC`,
			)
			.all(id)
			.map((row) => rowToMessage(row));
		const citations = this.#citationsByMessage(id);
		return {
			...conversation,
			messages: messages.map((message) => ({
				...message,
				citations: citations.get(message.id) ?? [],
			})),
		};
	}

	appendMessage(input: AppendMessageInput): StoredMessage {
		return withTransaction(this.#database, () => {
			const id = randomUUID();
			const now = new Date().toISOString();
			this.#database
				.prepare(
					`INSERT INTO messages (
						id, conversation_id, role, content, status, model,
						usage_json, error_json, latency_ms, created_at
					) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				)
				.run(
					id,
					input.conversationId,
					input.role,
					input.content,
					input.status,
					input.model ?? null,
					toJson(input.usage),
					toJson(input.error),
					input.latencyMs ?? null,
					now,
				);
			this.touch(input.conversationId, now);
			const message = this.getMessage(id);
			if (message === undefined) throw new Error("Message disappeared after insert");
			return message;
		});
	}

	getMessage(id: string): StoredMessage | undefined {
		const row = this.#database.prepare("SELECT * FROM messages WHERE id = ?").get(id);
		return row === undefined ? undefined : rowToMessage(row);
	}

	updateMessage(id: string, input: UpdateMessageInput): StoredMessage {
		return withTransaction(this.#database, () => {
			const existing = this.getMessage(id);
			if (existing === undefined) throw new Error(`Unknown message: ${id}`);
			this.#database
				.prepare(
					`UPDATE messages SET
						content = ?, status = ?, model = ?, usage_json = ?,
						error_json = ?, latency_ms = ?
					 WHERE id = ?`,
				)
				.run(
					input.content ?? existing.content,
					input.status,
					input.model ?? existing.model ?? null,
					toJson(input.usage ?? existing.usage),
					toJson(input.error ?? existing.error),
					input.latencyMs ?? existing.latencyMs ?? null,
					id,
				);
			const updated = this.getMessage(id);
			if (updated === undefined) throw new Error("Message disappeared after update");
			return updated;
		});
	}

	appendCitations(messageId: string, citations: readonly AnswerCitation[]): void {
		withTransaction(this.#database, () => {
			this.#database.prepare("DELETE FROM message_citations WHERE message_id = ?").run(messageId);
			const statement = this.#database.prepare(
				`INSERT INTO message_citations (
					message_id, ordinal, chunk_id, paper_id, document_id, paper_key,
					title, file_id, page_start, page_end, section_path, quote, score
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			);
			for (const citation of citations) {
				statement.run(
					messageId,
					citation.ordinal,
					citation.chunkId,
					citation.paperId,
					citation.documentId,
					citation.paperKey,
					citation.title,
					citation.fileId ?? null,
					citation.pageStart,
					citation.pageEnd,
					citation.sectionPath ?? null,
					citation.quote,
					citation.score,
				);
			}
		});
	}

	touch(conversationId: string, at = new Date().toISOString()): void {
		this.#database
			.prepare("UPDATE conversations SET updated_at = ? WHERE id = ?")
			.run(at, conversationId);
	}

	remove(id: string): boolean {
		const result = this.#database.prepare("DELETE FROM conversations WHERE id = ?").run(id);
		return Number(result.changes) > 0;
	}

	/** Called once at startup so a crash cannot leave a message stuck in "running". */
	markRunningInterrupted(): number {
		const result = this.#database
			.prepare("UPDATE messages SET status = 'interrupted' WHERE status = 'running'")
			.run();
		return Number(result.changes);
	}

	#citationsByMessage(conversationId: string): Map<string, AnswerCitation[]> {
		const rows = this.#database
			.prepare(
				`SELECT mc.*
				 FROM message_citations mc
				 JOIN messages m ON m.id = mc.message_id
				 WHERE m.conversation_id = ?
				 ORDER BY mc.message_id ASC, mc.ordinal ASC`,
			)
			.all(conversationId);
		const result = new Map<string, AnswerCitation[]>();
		for (const row of rows) {
			const messageId = readString(row, "message_id");
			const list = result.get(messageId) ?? [];
			list.push(rowToCitation(row));
			result.set(messageId, list);
		}
		return result;
	}
}

function rowToConversation(row: Record<string, unknown>): Conversation {
	const scopeId = readOptionalString(row, "scope_id");
	return {
		id: readString(row, "id"),
		title: readString(row, "title"),
		scopeKind: readString(row, "scope_kind") as ConversationScopeKind,
		...(scopeId === undefined ? {} : { scopeId }),
		createdAt: readString(row, "created_at"),
		updatedAt: readString(row, "updated_at"),
	};
}

function rowToMessage(row: Record<string, unknown>): StoredMessage {
	const model = readOptionalString(row, "model");
	const usage = parseJson<AnswerUsage | undefined>(row.usage_json, undefined);
	const error = parseJson<AnswerErrorInfo | undefined>(row.error_json, undefined);
	const latencyMs = readOptionalNumber(row, "latency_ms");
	return {
		id: readString(row, "id"),
		conversationId: readString(row, "conversation_id"),
		role: readString(row, "role") as MessageRole,
		content: readString(row, "content"),
		status: readString(row, "status") as MessageStatus,
		...(model === undefined ? {} : { model }),
		...(usage === undefined ? {} : { usage }),
		...(latencyMs === undefined ? {} : { latencyMs }),
		...(error === undefined ? {} : { error }),
		createdAt: readString(row, "created_at"),
		citations: [],
	};
}

function rowToCitation(row: Record<string, unknown>): AnswerCitation {
	const fileId = readOptionalString(row, "file_id");
	const sectionPath = readOptionalString(row, "section_path");
	return {
		ordinal: readNumber(row, "ordinal"),
		chunkId: readString(row, "chunk_id"),
		paperId: readString(row, "paper_id"),
		documentId: readString(row, "document_id"),
		paperKey: readString(row, "paper_key"),
		title: readString(row, "title"),
		...(fileId === undefined ? {} : { fileId }),
		pageStart: readNumber(row, "page_start"),
		pageEnd: readNumber(row, "page_end"),
		...(sectionPath === undefined ? {} : { sectionPath }),
		quote: readString(row, "quote"),
		score: readNumber(row, "score"),
	};
}
