// Tolerant readers for `node:sqlite` rows. Values arrive as SQL scalars, never as the domain types.

export function readString(row: Record<string, unknown>, key: string): string {
	const value = row[key];
	if (typeof value !== "string") throw new Error(`Column ${key} is not a string`);
	return value;
}

export function readOptionalString(
	row: Record<string, unknown>,
	key: string,
): string | undefined {
	const value = row[key];
	return typeof value === "string" ? value : undefined;
}

export function readNumber(row: Record<string, unknown>, key: string): number {
	const value = row[key];
	if (typeof value === "number") return value;
	if (typeof value === "bigint") return Number(value);
	throw new Error(`Column ${key} is not a number`);
}

export function readOptionalNumber(
	row: Record<string, unknown>,
	key: string,
): number | undefined {
	const value = row[key];
	if (typeof value === "number") return value;
	if (typeof value === "bigint") return Number(value);
	return undefined;
}

export function readOptionalBoolean(
	row: Record<string, unknown>,
	key: string,
): boolean | undefined {
	const value = row[key];
	if (value === null || value === undefined) return undefined;
	if (typeof value === "number") return value !== 0;
	if (typeof value === "bigint") return value !== 0n;
	return undefined;
}

export function parseJson<T>(value: unknown, fallback: T): T {
	if (typeof value !== "string") return fallback;
	try {
		return JSON.parse(value) as T;
	} catch {
		return fallback;
	}
}

/** `undefined` becomes SQL NULL; everything else is JSON encoded. */
export function toJson(value: unknown): string | null {
	return value === undefined ? null : JSON.stringify(value);
}

export function toSqlBoolean(value: boolean | undefined): number | null {
	return value === undefined ? null : value ? 1 : 0;
}
