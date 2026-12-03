import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { displayPath, loadConfig } from "../src/config.ts";

describe("loadConfig", () => {
	it("uses portable defaults without an environment", () => {
		const config = loadConfig({});
		expect(config.downloadRoot).toBe(path.resolve("downloads"));
		expect(config.downloadConcurrency).toBe(2);
		expect(config.downloadConflict).toBe("rename");
		expect(config.uiPort).toBe(4317);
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
			RESEARCH_UI_PORT: "80",
		});
		expect(config.downloadConflict).toBe("skip");
		expect(config.downloadConcurrency).toBe(8);
		expect(config.downloadMaxBytes).toBe(1024);
		expect(config.uiPort).toBe(1024);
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
