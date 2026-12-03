import path from "node:path";
import { describe, expect, it } from "vitest";
import {
	buildPdfFilename,
	DownloadPathError,
	fileIdFor,
	fromPosixRelative,
	normalizeSubdirectory,
	resolveWithinRoot,
	sanitizeFilenamePart,
	toPosixRelative,
	withConflictSuffix,
} from "../src/domain/download-path.ts";

describe("download paths", () => {
	it("normalizes a relative subdirectory", () => {
		expect(normalizeSubdirectory("2024/rag")).toBe("2024/rag");
		expect(normalizeSubdirectory(" 2024\\rag ")).toBe("2024/rag");
		expect(normalizeSubdirectory(".")).toBe("");
		expect(normalizeSubdirectory("2024//rag/")).toBe("2024/rag");
	});

	it.each([
		"../escape",
		"2024/../../escape",
		"/absolute",
		"/2024/rag",
		"C:\\absolute",
		"~home",
		".hidden",
		"CON",
		"papers/CON.txt",
		"bad:name",
		"trailing.",
	])("rejects invalid subdirectory %s", (value) => {
		expect(() => normalizeSubdirectory(value)).toThrow(DownloadPathError);
	});

	it("sanitizes filename parts", () => {
		expect(sanitizeFilenamePart("a/b:c*?d")).toBe("a b c d");
		expect(sanitizeFilenamePart("  con  ")).toBe("_con");
		expect(sanitizeFilenamePart("name.")).toBe("name");
		expect(sanitizeFilenamePart("***")).toBe("");
	});

	it("builds a deterministic, readable filename", () => {
		const input = {
			paperKey: "doi:10.1000/test",
			title: "Retrieval Augmented Generation: A Survey",
			authors: ["Ada Lovelace", "Alan Turing"],
			year: 2024,
		};
		const first = buildPdfFilename(input);
		expect(first).toBe(buildPdfFilename(input));
		expect(first).toMatch(/^2024-lovelace-retrieval-augmented-generation-a-survey-[0-9a-f]{8}\.pdf$/);
		expect(buildPdfFilename({ ...input, year: undefined })).toMatch(/^nd-/);
		expect(buildPdfFilename({ ...input, authors: [] })).toContain("-unknown-");
	});

	it("truncates very long filenames", () => {
		const filename = buildPdfFilename({
			paperKey: "doi:x",
			title: "word ".repeat(100),
			authors: ["Someone"],
			year: 2024,
		});
		expect(Buffer.byteLength(filename, "utf8")).toBeLessThanOrEqual(184);
		expect(filename.endsWith(".pdf")).toBe(true);
	});

	it("adds conflict suffixes before the extension", () => {
		expect(withConflictSuffix("paper.pdf", 2)).toBe("paper (2).pdf");
		expect(withConflictSuffix("paper", 3)).toBe("paper (3).pdf");
	});

	it("resolves only paths inside the root", () => {
		const root = path.resolve("/tmp/papers");
		expect(resolveWithinRoot(root, "2024/a.pdf")).toBe(path.join(root, "2024", "a.pdf"));
		expect(() => resolveWithinRoot(root, "../x.pdf")).toThrow(DownloadPathError);
		expect(() => resolveWithinRoot(root, "/etc/passwd")).toThrow(DownloadPathError);
		expect(() => resolveWithinRoot(root, "a/../../x.pdf")).toThrow(DownloadPathError);
	});

	it("round-trips posix-relative paths", () => {
		const root = path.resolve("/tmp/papers");
		const relative = toPosixRelative(root, path.join(root, "2024", "a.pdf"));
		expect(relative).toBe("2024/a.pdf");
		expect(fromPosixRelative(root, relative)).toBe(path.join(root, "2024", "a.pdf"));
	});

	it("derives a stable file id", () => {
		expect(fileIdFor("2024/a.pdf")).toBe(fileIdFor("2024/a.pdf"));
		expect(fileIdFor("2024/a.pdf")).toHaveLength(16);
		expect(fileIdFor("2024/a.pdf")).not.toBe(fileIdFor("2024/b.pdf"));
	});
});
