// Remove `.part` files left by a crashed or killed download. Active downloads touch their temp file
// while streaming, so only files older than the grace period are removed.

import { readdir, stat, unlink } from "node:fs/promises";
import path from "node:path";

const PART_PATTERN = /^\.download-[0-9a-f-]+\.part$/i;
const DEFAULT_MAX_AGE_MS = 60 * 60 * 1000;

export async function cleanupStaleParts(
	root: string,
	maxAgeMs: number = DEFAULT_MAX_AGE_MS,
): Promise<number> {
	let entries;
	try {
		entries = await readdir(root, { withFileTypes: true });
	} catch {
		return 0;
	}
	let removed = 0;
	const now = Date.now();
	for (const entry of entries) {
		if (!entry.isFile() || !PART_PATTERN.test(entry.name)) continue;
		const filePath = path.join(root, entry.name);
		try {
			const info = await stat(filePath);
			if (now - info.mtimeMs < maxAgeMs) continue;
			await unlink(filePath);
			removed += 1;
		} catch {
			// Another process may have removed it, or the file is locked.
		}
	}
	return removed;
}
