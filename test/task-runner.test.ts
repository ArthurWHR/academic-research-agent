import { afterEach, describe, expect, it } from "vitest";
import { TaskRunner, type TaskHandler } from "../src/tasks/task-runner.ts";
import { openStore, type ResearchStore } from "../src/store/store.ts";

const stores: ResearchStore[] = [];

afterEach(() => {
	for (const store of stores.splice(0)) store.database.close();
});

function setup(handler: TaskHandler | undefined): { store: ResearchStore; runner: TaskRunner } {
	const store = openStore({ path: ":memory:" });
	stores.push(store);
	const runner = new TaskRunner({
		tasks: store.tasks,
		handlers: handler === undefined ? {} : { parse: handler },
		concurrency: 1,
	});
	return { store, runner };
}

describe("TaskRunner", () => {
	it("runs a task and records its result", async () => {
		const { store, runner } = setup(async () => ({ chunks: 3 }));
		const task = runner.enqueue({ kind: "parse", title: "Parse", payload: { fileId: "f1" } });
		await runner.waitForIdle();
		const finished = store.tasks.get(task.id);
		expect(finished?.status).toBe("succeeded");
		expect(finished?.result).toEqual({ chunks: 3 });
		expect(finished?.attempts).toBe(1);
	});

	it("does not run an idempotent task twice", async () => {
		let calls = 0;
		const { store, runner } = setup(async () => {
			calls += 1;
			return { ok: true };
		});
		const first = runner.enqueue({
			kind: "parse",
			title: "Parse",
			idempotencyKey: "parse:f1",
		});
		const second = runner.enqueue({
			kind: "parse",
			title: "Parse again",
			idempotencyKey: "parse:f1",
		});
		await runner.waitForIdle();
		expect(second.id).toBe(first.id);
		expect(calls).toBe(1);
		expect(store.tasks.list({ kind: "parse" })).toHaveLength(1);
	});

	it("records a typed failure", async () => {
		const { store, runner } = setup(async () => {
			throw Object.assign(new Error("boom"), { code: "no_text", retryable: false });
		});
		const task = runner.enqueue({ kind: "parse", title: "Parse" });
		await runner.waitForIdle();
		const finished = store.tasks.get(task.id);
		expect(finished?.status).toBe("failed");
		expect(finished?.error).toEqual({
			code: "no_text",
			message: "boom",
			retryable: false,
		});
	});

	it("cancels a running task through its abort signal", async () => {
		const { store, runner } = setup(
			async (_task, context) =>
				new Promise((resolve, reject) => {
					const timer = setTimeout(resolve, 2_000);
					context.signal.addEventListener(
						"abort",
						() => {
							clearTimeout(timer);
							reject(new Error("aborted"));
						},
						{ once: true },
					);
				}),
		);
		const task = runner.enqueue({ kind: "parse", title: "Slow parse" });
		await waitFor(() => store.tasks.get(task.id)?.status === "running");
		runner.cancel(task.id);
		await runner.waitForIdle();
		expect(store.tasks.get(task.id)?.status).toBe("canceled");
	});

	it("requeues tasks interrupted by a restart", async () => {
		const { store, runner } = setup(async () => ({ ok: true }));
		const task = store.tasks.create({ kind: "parse", title: "Interrupted" });
		store.tasks.markRunning(task.id);
		store.tasks.recoverInterrupted();
		expect(runner.recover()).toBe(1);
		await runner.waitForIdle();
		expect(store.tasks.get(task.id)?.status).toBe("succeeded");
	});
});

async function waitFor(predicate: () => boolean): Promise<void> {
	for (let attempt = 0; attempt < 200; attempt += 1) {
		if (predicate()) return;
		await new Promise((resolve) => setTimeout(resolve, 5));
	}
	throw new Error("Condition was not met");
}
