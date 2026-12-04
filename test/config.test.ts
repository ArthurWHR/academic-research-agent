import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { displayPath, loadConfig } from "../src/config.ts";

describe("loadConfig", () => {
	it("uses portable defaults without an environment", () => {
		const config = loadConfig({});
		expect(config.downloadRoot).toBe(path.resolve("downloads"));
		expect(config.dataDir).toBe(path.resolve("data"));
		expect(config.dbPath).toBe(path.join(path.resolve("data"), "research.db"));
		expect(config.downloadConcurrency).toBe(2);
		expect(config.downloadConflict).toBe("rename");
		expect(config.parseMaxPages).toBe(500);
		expect(config.embedding).toBeUndefined();
		expect(config.uiPort).toBe(4317);
	});

	it("parses search provider keys and trims whitespace", () => {
		const config = loadConfig({
			OPENALEX_API_KEY: "  openalex-secret  ",
			SEMANTIC_SCHOLAR_API_KEY: "s2-secret",
		});
		expect(config.openAlexApiKey).toBe("openalex-secret");
		expect(config.semanticScholarApiKey).toBe("s2-secret");
		expect(loadConfig({ OPENALEX_API_KEY: "   " }).openAlexApiKey).toBeUndefined();
		// The dashboard displays keys with a scheme; the API wants the bare value.
		expect(loadConfig({ OPENALEX_API_KEY: "openalex:abc123" }).openAlexApiKey).toBe("abc123");
	});

	it("parses embedding settings only when endpoint and model are present", () => {
		const config = loadConfig({
			RESEARCH_EMBEDDING_BASE_URL: "http://127.0.0.1:11434/v1",
			RESEARCH_EMBEDDING_MODEL: "bge-m3",
			RESEARCH_EMBEDDING_API_KEY: "secret",
			RESEARCH_EMBEDDING_DIMENSIONS: "1024",
			RESEARCH_EMBEDDING_BATCH_SIZE: "8",
			RESEARCH_EMBEDDING_TIMEOUT_MS: "15000",
			RESEARCH_EMBEDDING_MAX_ATTEMPTS: "2",
		});
		expect(config.embedding).toEqual({
			baseUrl: "http://127.0.0.1:11434/v1",
			model: "bge-m3",
			apiKey: "secret",
			dimensions: 1024,
			batchSize: 8,
			timeoutMs: 15000,
			maxAttempts: 2,
		});
		expect(
			loadConfig({ RESEARCH_EMBEDDING_BASE_URL: "http://127.0.0.1:11434/v1" }).embedding,
		).toBeUndefined();
		expect(
			loadConfig({
				RESEARCH_EMBEDDING_BASE_URL: "http://127.0.0.1:11434/v1",
				RESEARCH_EMBEDDING_MODEL: "bge-m3",
				RESEARCH_EMBEDDING_DIMENSIONS: "not-a-number",
			}).embedding?.dimensions,
		).toBeUndefined();
	});

	it("expands a home-relative download root", () => {
		expect(loadConfig({ RESEARCH_DOWNLOAD_ROOT: "~/papers" }).downloadRoot).toBe(
			path.join(os.homedir(), "papers"),
		);
		expect(loadConfig({ RESEARCH_DOWNLOAD_ROOT: "~" }).downloadRoot).toBe(os.homedir());
	});

	it("keeps absolute and relative paths", () => {
		const absolute = path.resolve("/tmp/papers");
		expect(loadConfig({ RESEARCH_DOWNLOAD_ROOT: absolute }).downloadRoot).toBe(absolute);
		expect(loadConfig({ RESEARCH_DOWNLOAD_ROOT: "relative/papers" }).downloadRoot).toBe(
			path.resolve("relative/papers"),
		);
	});

	it("parses download settings and clamps bounds", () => {
		const config = loadConfig({
			RESEARCH_DOWNLOAD_CONFLICT: "SKIP",
			RESEARCH_DOWNLOAD_CONCURRENCY: "99",
			RESEARCH_DOWNLOAD_MAX_BYTES: "512",
			RESEARCH_PARSE_MAX_PAGES: "99999",
			RESEARCH_UI_PORT: "80",
		});
		expect(config.downloadConflict).toBe("skip");
		expect(config.downloadConcurrency).toBe(8);
		expect(config.downloadMaxBytes).toBe(1024);
		expect(config.parseMaxPages).toBe(5000);
		expect(config.uiPort).toBe(1024);
		expect(loadConfig({ RESEARCH_PARSE_MAX_PAGES: "0" }).parseMaxPages).toBe(1);
	});
});

describe("displayPath", () => {
	it("renders paths under the working directory as relative", () => {
		expect(displayPath(path.resolve("downloads"))).toBe("./downloads");
		expect(displayPath(path.resolve("."))).toBe(".");
	});

	it("keeps paths outside the working directory absolute", () => {
		const outside = path.join(path.parse(process.cwd()).root, "somewhere", "papers");
		expect(displayPath(outside)).toBe(path.resolve(outside));
	});
});
