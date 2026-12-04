// Durable long-running work. Tasks are the single status surface for downloads, parsing,
// embedding, indexing and agent runs.

export type TaskKind = "download" | "parse" | "embed" | "index" | "agent_run";

export type TaskStatus =
	| "queued"
	| "running"
	| "succeeded"
	| "failed"
	| "canceled"
	| "interrupted";

export interface TaskRecord {
	readonly id: string;
	readonly kind: TaskKind;
	readonly status: TaskStatus;
	readonly title: string;
	readonly payload?: unknown;
	readonly progress?: unknown;
	readonly result?: unknown;
	readonly error?: unknown;
	readonly parentId?: string;
	readonly idempotencyKey?: string;
	readonly cancelRequested: boolean;
	readonly attempts: number;
	readonly createdAt: string;
	readonly startedAt?: string;
	readonly finishedAt?: string;
}

export interface CreateTaskInput {
	readonly kind: TaskKind;
	readonly title: string;
	readonly payload?: unknown;
	readonly parentId?: string;
	readonly idempotencyKey?: string;
}
