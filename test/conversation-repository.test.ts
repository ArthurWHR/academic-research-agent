import { describe, expect, it } from "vitest";
import { openStore } from "../src/store/store.ts";

describe("ConversationRepository", () => {
	it("persists conversations, messages and citation snapshots", () => {
		const store = openStore({ path: ":memory:" });
		const conversation = store.conversations.create({
			title: "IPv6 methods",
			scopeKind: "library",
		});
		expect(conversation.scopeKind).toBe("library");
		expect(conversation.scopeId).toBeUndefined();

		store.conversations.appendMessage({
			conversationId: conversation.id,
			role: "user",
			content: "How does it work?",
			status: "complete",
		});
		const assistant = store.conversations.appendMessage({
			conversationId: conversation.id,
			role: "assistant",
			content: "",
			status: "running",
			model: "fake",
		});
		store.conversations.updateMessage(assistant.id, {
			content: "It uses diffusion [1].",
			status: "complete",
			model: "fake",
			usage: { inputTokens: 10, outputTokens: 5 },
			latencyMs: 12,
		});
		store.conversations.appendCitations(assistant.id, [
			{
				ordinal: 1,
				chunkId: "chunk-1",
				paperId: "paper-1",
				documentId: "doc-1",
				paperKey: "doi:10.1/a",
				title: "Paper A",
				fileId: "file-1",
				pageStart: 3,
				pageEnd: 4,
				sectionPath: "2 Method",
				quote: "The method uses diffusion.",
				score: 0.5,
			},
		]);

		const detail = store.conversations.detail(conversation.id);
		expect(detail?.messages).toHaveLength(2);
		expect(detail?.messages[1]).toMatchObject({
			role: "assistant",
			status: "complete",
			content: "It uses diffusion [1].",
			model: "fake",
			usage: { inputTokens: 10, outputTokens: 5 },
			latencyMs: 12,
		});
		expect(detail?.messages[1]?.citations[0]).toMatchObject({
			ordinal: 1,
			chunkId: "chunk-1",
			pageStart: 3,
			sectionPath: "2 Method",
		});

		const list = store.conversations.list();
		expect(list[0]).toMatchObject({
			id: conversation.id,
			messageCount: 2,
			lastMessage: "It uses diffusion [1].",
		});
		store.database.close();
	});

	it("marks running messages interrupted and deletes conversations", () => {
		const store = openStore({ path: ":memory:" });
		const conversation = store.conversations.create({
			title: "Interrupted",
			scopeKind: "collection",
			scopeId: "kb-1",
		});
		const message = store.conversations.appendMessage({
			conversationId: conversation.id,
			role: "assistant",
			content: "partial",
			status: "running",
		});

		expect(store.conversations.markRunningInterrupted()).toBe(1);
		expect(store.conversations.getMessage(message.id)?.status).toBe("interrupted");

		expect(store.conversations.remove(conversation.id)).toBe(true);
		expect(store.conversations.detail(conversation.id)).toBeUndefined();
		store.database.close();
	});
});
