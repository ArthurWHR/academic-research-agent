// Durable task state. A task is created before work starts, so a restart can show what was queued,
// what was interrupted, and what the user already asked to cancel.

import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
	CreateTaskInput,
	TaskKind,
	TaskRecord,
	TaskStatus,
} from "../domain/task.ts";
import { withTransaction } from "./database.ts";
import {
	parseJson,
	readNumber,
	readOptionalString,
	readString,
	toJson,
} from "./rows.ts";

export interface TaskFilter {
	readonly kind?: TaskKind;
	readonly status?: TaskStatus;
	readonly parentId?: string;
	readonly limit?: number;
}

export class TaskRepository {
	readonly #database: DatabaseSync;

	constructor(database: DatabaseSync) {
		this.#database = database;
	}

	create(input: CreateTaskInput): TaskRecord {
		return withTransaction(this.#database, () => {
			if (input.idempotencyKey !== undefined) {
				const existing = this.findByIdempotencyKey(input.idempotencyKey);
				if (existing !== undefined) return existing;
			}
			const id = randomUUID();
			this.#database
				.prepare(
					`INSERT INTO tasks (
						id, kind, status, title, payload_json, progress_json, result_json,
						error_json, parent_id, idempotency_key, cancel_requested, attempts,
						created_at, started_at, finished_at
					) VALUES (?, ?, 'queued', ?, ?, NULL, NULL, NULL, ?, ?, 0, 0, ?, NULL, NULL)`,
				)
				.run(
					id,
					input.kind,
					input.title,
					toJson(input.payload),
					input.parentId ?? null,
					input.idempotencyKey ?? null,
					new Date().toISOString(),
				);
			const task = this.get(id);
			if (task === undefined) throw new Error("Task disappeared after insert");
			return task;
		});
	}

	get(id: string): TaskRecord | undefined {
		const row = this.#database.prepare("SELECT * FROM tasks WHERE id = ?").get(id);
		return row === undefined ? undefined : rowToTask(row);
	}

	findByIdempotencyKey(key: string): TaskRecord | undefined {
		const row = this.#database
			.prepare("SELECT * FROM tasks WHERE idempotency_key = ?")
			.get(key);
		return row === undefined ? undefined : rowToTask(row);
	}

	list(filter: TaskFilter = {}): TaskRecord[] {
		const clauses: string[] = [];
		const parameters: (string | number)[] = [];
		if (filter.kind !== undefined) {
			clauses.push("kind = ?");
			parameters.push(filter.kind);
		}
		if (filter.status !== undefined) {
			clauses.push("status = ?");
			parameters.push(filter.status);
		}
		if (filter.parentId !== undefined) {
			clauses.push("parent_id = ?");
			parameters.push(filter.parentId);
		}
		const where = clauses.length === 0 ? "" : `WHERE ${clauses.join(" AND ")}`;
		const rows = this.#database
			.prepare(`SELECT * FROM tasks ${where} ORDER BY created_at DESC, id ASC LIMIT ?`)
			.all(...parameters, filter.limit ?? 100);
		return rows.map(rowToTask);
	}

	markRunning(id: string): TaskRecord | undefined {
		const now = new Date().toISOString();
		this.#database
			.prepare(
				`UPDATE tasks SET
					status = 'running',
					started_at = COALESCE(started_at, ?),
					finished_at = NULL,
					attempts = attempts + 1
				 WHERE id = ? AND status IN ('queued', 'interrupted')`,
			)
			.run(now, id);
		return this.get(id);
	}

	updateProgress(id: string, progress: unknown): TaskRecord | undefined {
		this.#database
			.prepare("UPDATE tasks SET progress_json = ? WHERE id = ?")
			.run(toJson(progress), id);
		return this.get(id);
	}

	succeed(id: string, result: unknown): TaskRecord | undefined {
		const now = new Date().toISOString();
		this.#database
			.prepare(
				`UPDATE tasks SET
					status = 'succeeded',
					result_json = ?,
					error_json = NULL,
					finished_at = ?,
					progress_json = NULL
				 WHERE id = ? AND status IN ('queued', 'running', 'interrupted')`,
			)
			.run(toJson(result), now, id);
		return this.get(id);
	}

	fail(id: string, error: unknown): TaskRecord | undefined {
		const now = new Date().toISOString();
		this.#database
			.prepare(
				`UPDATE tasks SET
					status = CASE WHEN cancel_requested = 1 THEN 'canceled' ELSE 'failed' END,
					error_json = ?,
					finished_at = ?,
					progress_json = NULL
				 WHERE id = ? AND status IN ('queued', 'running', 'interrupted')`,
			)
			.run(toJson(error), now, id);
		return this.get(id);
	}

	/** Ask a running task to stop. Queued work is canceled immediately. */
	requestCancel(id: string): TaskRecord | undefined {
		const now = new Date().toISOString();
		this.#database
			.prepare(
				`UPDATE tasks SET
					cancel_requested = 1,
					status = CASE WHEN status IN ('queued', 'interrupted') THEN 'canceled' ELSE status END,
					finished_at = CASE WHEN status IN ('queued', 'interrupted') THEN ? ELSE finished_at END
				 WHERE id = ?`,
			)
			.run(now, id);
		return this.get(id);
	}

	markCanceled(id: string): TaskRecord | undefined {
		const now = new Date().toISOString();
		this.#database
			.prepare(
				`UPDATE tasks SET status = 'canceled', finished_at = ?, progress_json = NULL
				 WHERE id = ? AND status IN ('queued', 'running', 'interrupted')`,
			)
			.run(now, id);
		return this.get(id);
	}

	isCancelRequested(id: string): boolean {
		const row = this.#database
			.prepare("SELECT cancel_requested FROM tasks WHERE id = ?")
			.get(id);
		return row !== undefined && readNumber(row, "cancel_requested") !== 0;
	}

	/** Mark work that was running when the process stopped so it can be requeued explicitly. */
	recoverInterrupted(now = new Date().toISOString()): number {
		const result = this.#database
			.prepare(
				"UPDATE tasks SET status = 'interrupted', finished_at = ? WHERE status = 'running'",
			)
			.run(now);
		return Number(result.changes);
	}
}

function rowToTask(row: Record<string, unknown>): TaskRecord {
	const parentId = readOptionalString(row, "parent_id");
	const idempotencyKey = readOptionalString(row, "idempotency_key");
	const startedAt = readOptionalString(row, "started_at");
	const finishedAt = readOptionalString(row, "finished_at");
	const payload = parseOptionalJson(row.payload_json);
	const progress = parseOptionalJson(row.progress_json);
	const result = parseOptionalJson(row.result_json);
	const error = parseOptionalJson(row.error_json);
	return {
		id: readString(row, "id"),
		kind: readString(row, "kind") as TaskKind,
		status: readString(row, "status") as TaskStatus,
		title: readString(row, "title"),
		...(payload === undefined ? {} : { payload }),
		...(progress === undefined ? {} : { progress }),
		...(result === undefined ? {} : { result }),
		...(error === undefined ? {} : { error }),
		...(parentId === undefined ? {} : { parentId }),
		...(idempotencyKey === undefined ? {} : { idempotencyKey }),
		cancelRequested: readNumber(row, "cancel_requested") !== 0,
		attempts: readNumber(row, "attempts"),
		createdAt: readString(row, "created_at"),
		...(startedAt === undefined ? {} : { startedAt }),
		...(finishedAt === undefined ? {} : { finishedAt }),
	};
}

function parseOptionalJson(value: unknown): unknown {
	if (typeof value !== "string") return undefined;
	try {
		return JSON.parse(value) as unknown;
	} catch {
		return undefined;
	}
}
