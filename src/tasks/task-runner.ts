// A small in-process task runner. It persists every state transition in SQLite, bounds concurrency
// and can cancel handlers through an AbortSignal. It is deliberately not a distributed queue.

import type { CreateTaskInput, TaskKind, TaskRecord } from "../domain/task.ts";
import type { TaskRepository } from "../store/task-repository.ts";

export interface TaskContext {
	readonly signal: AbortSignal;
	readonly report: (progress: unknown) => void;
}

export type TaskHandler = (task: TaskRecord, context: TaskContext) => Promise<unknown>;

export interface TaskRunnerOptions {
	readonly tasks: TaskRepository;
	readonly handlers: Partial<Record<TaskKind, TaskHandler>>;
	readonly concurrency?: number;
}

export class TaskRunner {
	readonly #tasks: TaskRepository;
	readonly #handlers: Partial<Record<TaskKind, TaskHandler>>;
	readonly #concurrency: number;
	readonly #queue: string[] = [];
	readonly #running = new Set<string>();
	readonly #controllers = new Map<string, AbortController>();
	#closed = false;

	constructor(options: TaskRunnerOptions) {
		this.#tasks = options.tasks;
		this.#handlers = options.handlers;
		this.#concurrency = Math.max(1, Math.trunc(options.concurrency ?? 2));
	}

	enqueue(input: CreateTaskInput): TaskRecord {
		const task = this.#tasks.create(input);
		if (task.status === "queued" || task.status === "interrupted") {
			this.#schedule(task.id);
		}
		return task;
	}

	cancel(id: string): TaskRecord | undefined {
		const task = this.#tasks.requestCancel(id);
		this.#controllers.get(id)?.abort();
		return task;
	}

	/** Requeue tasks left running or queued when the previous process stopped. */
	recover(): number {
		const pending = [
			...this.#tasks.list({ status: "interrupted", limit: 1_000 }),
			...this.#tasks.list({ status: "queued", limit: 1_000 }),
		];
		const ids = new Set(pending.map((task) => task.id));
		for (const id of ids) this.#schedule(id);
		return ids.size;
	}

	shutdown(): void {
		this.#closed = true;
		for (const controller of this.#controllers.values()) controller.abort();
	}

	async waitForIdle(): Promise<void> {
		while (this.#running.size > 0 || this.#queue.length > 0) {
			await new Promise((resolve) => setTimeout(resolve, 5));
		}
	}

	#schedule(id: string): void {
		if (!this.#queue.includes(id) && !this.#running.has(id)) this.#queue.push(id);
		this.#pump();
	}

	#pump(): void {
		while (
			!this.#closed &&
			this.#running.size < this.#concurrency &&
			this.#queue.length > 0
		) {
			const id = this.#queue.shift();
			if (id === undefined) return;
			if (this.#running.has(id)) continue;
			void this.#run(id);
		}
	}

	async #run(id: string): Promise<void> {
		this.#running.add(id);
		const controller = new AbortController();
		this.#controllers.set(id, controller);
		try {
			const task = this.#tasks.markRunning(id);
			if (task === undefined || task.status !== "running") return;
			if (task.cancelRequested) {
				this.#tasks.markCanceled(id);
				return;
			}
			const handler = this.#handlers[task.kind];
			if (handler === undefined) {
				throw new Error(`No handler registered for task kind "${task.kind}"`);
			}
			const result = await handler(task, {
				signal: controller.signal,
				report: (progress) => {
					this.#tasks.updateProgress(id, progress);
				},
			});
			if (controller.signal.aborted || this.#tasks.isCancelRequested(id)) {
				this.#tasks.markCanceled(id);
			} else {
				this.#tasks.succeed(id, result);
			}
		} catch (error) {
			if (controller.signal.aborted || this.#tasks.isCancelRequested(id)) {
				this.#tasks.markCanceled(id);
			} else {
				const detail = error as { code?: unknown; retryable?: unknown };
				this.#tasks.fail(id, {
					code: typeof detail.code === "string" ? detail.code : "task_failed",
					message: error instanceof Error ? error.message : String(error),
					...(typeof detail.retryable === "boolean"
						? { retryable: detail.retryable }
						: {}),
				});
			}
		} finally {
			this.#running.delete(id);
			this.#controllers.delete(id);
			this.#pump();
		}
	}
}
