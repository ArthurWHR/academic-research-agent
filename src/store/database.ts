// One SQLite connection per process. Repositories share it; long-running CPU work must run in a
// worker instead of blocking the event loop here.

import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export const IN_MEMORY_DATABASE = ":memory:";

export interface OpenDatabaseOptions {
	readonly path: string;
	readonly busyTimeoutMs?: number;
}

export function openDatabase(options: OpenDatabaseOptions): DatabaseSync {
	const location = options.path;
	if (location !== IN_MEMORY_DATABASE) {
		mkdirSync(path.dirname(path.resolve(location)), { recursive: true });
	}
	const database = new DatabaseSync(location, {
		enableForeignKeyConstraints: true,
		timeout: options.busyTimeoutMs ?? 5_000,
	});
	database.exec("PRAGMA foreign_keys = ON");
	database.exec(`PRAGMA busy_timeout = ${Math.trunc(options.busyTimeoutMs ?? 5_000)}`);
	database.exec("PRAGMA temp_store = MEMORY");
	if (location !== IN_MEMORY_DATABASE) {
		database.exec("PRAGMA journal_mode = WAL");
		database.exec("PRAGMA synchronous = NORMAL");
	}
	return database;
}

const depths = new WeakMap<DatabaseSync, number>();

/**
 * Run `work` inside a savepoint. Savepoints nest, so a repository can wrap several writes while a
 * caller wraps the whole use case without starting a second transaction.
 */
export function withTransaction<T>(database: DatabaseSync, work: () => T): T {
	const depth = depths.get(database) ?? 0;
	const name = `sp_${depth}`;
	database.exec(`SAVEPOINT ${name}`);
	depths.set(database, depth + 1);
	try {
		const result = work();
		database.exec(`RELEASE ${name}`);
		return result;
	} catch (error) {
		try {
			database.exec(`ROLLBACK TO ${name}`);
			database.exec(`RELEASE ${name}`);
		} catch {
			// The outer transaction may already have failed; preserve the original error.
		}
		throw error;
	} finally {
		depths.set(database, depth);
	}
}
