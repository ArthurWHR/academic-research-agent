import { mkdtemp, readdir, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { cleanupStaleParts } from "../src/download/maintenance.ts";

const roots: string[] = [];

afterEach(async () => {
	for (const root of roots.splice(0)) {
		await rm(root, { recursive: true, force: true });
	}
});

describe("cleanupStaleParts", () => {
	it("removes only old download temp files", async () => {
		const root = await mkdtemp(path.join(os.tmpdir(), "ara-maintenance-"));
		roots.push(root);
		const oldFile = path.join(root, ".download-11111111-1111-1111-1111-111111111111.part");
		const freshFile = path.join(root, ".download-22222222-2222-2222-2222-222222222222.part");
		const unrelated = path.join(root, "keep.part");
		await writeFile(oldFile, "old");
		await writeFile(freshFile, "fresh");
		await writeFile(unrelated, "keep");
		const past = new Date(Date.now() - 2 * 60 * 60 * 1000);
		await utimes(oldFile, past, past);

		const removed = await cleanupStaleParts(root, 60 * 60 * 1000);

		expect(removed).toBe(1);
		expect((await readdir(root)).sort()).toEqual([
			".download-22222222-2222-2222-2222-222222222222.part",
			"keep.part",
		]);
	});

	it("returns zero when the root does not exist", async () => {
		expect(await cleanupStaleParts(path.join(os.tmpdir(), "ara-missing-root"))).toBe(0);
	});
});
