import { describe, expect, it } from "vitest";
import { AnswerService } from "../src/answer/answer-service.ts";
import type {
	ChatMessage,
	ChatModel,
	ChatStreamEvent,
	ChatStreamOptions,
} from "../src/answer/model.ts";
import { KnowledgeBaseService } from "../src/knowledge/knowledge-base-service.ts";
import { HybridRetriever } from "../src/rag/hybrid-retriever.ts";
import { addPaper, setupStore } from "./rag-fixtures.ts";

class FakeChatModel implements ChatModel {
	readonly provider = "fake";
	readonly model = "fake-answer";
	readonly calls: Array<{
		messages: readonly ChatMessage[];
		options?: ChatStreamOptions;
	}> = [];
	readonly response: string;

	constructor(response: string) {
		this.response = response;
	}

	async *stream(
		messages: readonly ChatMessage[],
		options?: ChatStreamOptions,
	): AsyncIterable<ChatStreamEvent> {
		this.calls.push({ messages, options });
		for (let offset = 0; offset < this.response.length; offset += 12) {
			if (options?.signal?.aborted) throw new Error("aborted");
			yield { type: "delta", text: this.response.slice(offset, offset + 12) };
		}
		yield { type: "done", usage: { inputTokens: 10, outputTokens: 5 } };
	}
}

function fixture(answer = "It uses a diffusion model [1].") {
	const store = setupStore();
	const paper = addPaper(store, "doi:10.1/ipv6", [
		{
			text: "The diffusion model generates IPv6 target addresses with global-local attention.",
			sectionPath: "2 Method",
			pageStart: 3,
			pageEnd: 3,
		},
	]);
	const knowledgeBases = new KnowledgeBaseService({
		knowledgeBases: store.knowledgeBases,
		papers: store.papers,
		documents: store.documents,
	});
	knowledgeBases.addToDefault(paper.paperKey);
	const retrieval = new HybridRetriever({
		retrieval: store.retrieval,
		embeddings: store.embeddings,
		documents: store.documents,
		papers: store.papers,
	});
	const model = new FakeChatModel(answer);
	const service = new AnswerService({
		retrieval,
		knowledgeBases,
		conversations: store.conversations,
		model,
	});
	return { store, paper, knowledgeBases, model, service };
}

describe("AnswerService", () => {
	it("answers with a validated chunk citation and persists it", async () => {
		const { store, service, model, paper } = fixture();
		const result = await service.answer({
			scope: { kind: "library" },
			question: "How does the paper generate IPv6 addresses?",
		});

		expect(result.status).toBe("answered");
		expect(result.answer).toContain("[1]");
		expect(result.citations).toHaveLength(1);
		expect(result.citations[0]?.paperId).toBe(paper.paperId);
		expect(result.citations[0]?.pageStart).toBe(3);
		expect(result.citations[0]?.sectionPath).toBe("2 Method");
		expect(result.usage).toEqual({ inputTokens: 10, outputTokens: 5 });
		expect(model.calls).toHaveLength(1);
		expect(model.calls[0]?.options?.sessionId).toBe(result.conversationId);

		const detail = service.getConversation(result.conversationId);
		expect(detail?.messages).toHaveLength(2);
		expect(detail?.messages[0]?.role).toBe("user");
		expect(detail?.messages[1]?.status).toBe("complete");
		expect(detail?.messages[1]?.citations[0]?.chunkId).toBe(
			result.citations[0]?.chunkId,
		);
		store.database.close();
	});

	it("does not call the model when retrieval returns nothing", async () => {
		const emptyStore = setupStore();
		const knowledgeBases = new KnowledgeBaseService({
			knowledgeBases: emptyStore.knowledgeBases,
			papers: emptyStore.papers,
			documents: emptyStore.documents,
		});
		const retrieval = new HybridRetriever({
			retrieval: emptyStore.retrieval,
			embeddings: emptyStore.embeddings,
			documents: emptyStore.documents,
			papers: emptyStore.papers,
		});
		const emptyModel = new FakeChatModel("should not be called");
		const emptyService = new AnswerService({
			retrieval,
			knowledgeBases,
			conversations: emptyStore.conversations,
			model: emptyModel,
		});

		const result = await emptyService.answer({
			scope: { kind: "library" },
			question: "Anything?",
		});

		expect(result.status).toBe("insufficient_evidence");
		expect(result.citations).toEqual([]);
		expect(emptyModel.calls).toHaveLength(0);
		emptyStore.database.close();
	});

	it("rejects citations that were not retrieved", async () => {
		const { store, service } = fixture("A claim without a matching source [9].");
		const result = await service.answer({
			scope: { kind: "library" },
			question: "What does the paper claim?",
		});

		expect(result.status).toBe("insufficient_evidence");
		expect(result.citations).toEqual([]);
		expect(result.reason).toContain("not retrieved");
		const detail = service.getConversation(result.conversationId);
		expect(detail?.messages[1]?.status).toBe("insufficient_evidence");
		store.database.close();
	});

	it("turns the insufficient-evidence sentinel into a refusal", async () => {
		const { store, service, model } = fixture("INSUFFICIENT_EVIDENCE");
		const result = await service.answer({
			scope: { kind: "library" },
			question: "How does diffusion work?",
		});

		expect(result.status).toBe("insufficient_evidence");
		expect(result.citations).toEqual([]);
		expect(result.answer).toContain("insufficient");
		expect(model.calls).toHaveLength(1);
		store.database.close();
	});

	it("streams start, deltas and a done event, then reuses the conversation", async () => {
		const { store, service, model } = fixture("It uses attention [1].");
		const events = [];
		for await (const event of service.stream({
			scope: { kind: "library" },
			question: "How does the diffusion model work?",
		})) {
			events.push(event);
		}

		expect(events[0]?.type).toBe("start");
		expect(events.some((event) => event.type === "delta")).toBe(true);
		const done = events.find((event) => event.type === "done");
		expect(done).toMatchObject({ type: "done", result: { status: "answered" } });
		const conversationId = (events[0] as { conversationId: string }).conversationId;

		const secondEvents = [];
		for await (const event of service.stream({
			conversationId,
			scope: { kind: "library" },
			question: "What does the diffusion method use?",
		})) {
			secondEvents.push(event);
		}

		expect(secondEvents[0]?.type).toBe("start");
		expect(model.calls).toHaveLength(2);
		const secondPrompt = model.calls[1]?.messages.map((message) => message.content).join("\n");
		expect(secondPrompt).toContain("Recent conversation");
		expect(secondPrompt).toContain("How does the diffusion model work?");
		store.database.close();
	});

	it("rejects a conversation used with a different scope", async () => {
		const { store, service } = fixture();
		const result = await service.answer({
			scope: { kind: "library" },
			question: "First question",
		});
		const other = store.knowledgeBases.create({ name: "Other" });

		await expect(
			service.answer({
				conversationId: result.conversationId,
				scope: { kind: "collection", knowledgeBaseId: other.id },
				question: "Second question",
			}),
		).rejects.toMatchObject({ code: "scope_mismatch", status: 409 });
		store.database.close();
	});
});
