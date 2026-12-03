// Start the local Web UI. The printed URL contains the startup token in its fragment.

import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { displayPath, loadConfig } from "../config.ts";
import { NodePdfFetcher } from "../download/fetch-pdf.ts";
import { cleanupStaleParts } from "../download/maintenance.ts";
import { DownloadManifest } from "../download/manifest.ts";
import { DownloadService } from "../download/service.ts";
import { createSearchService } from "../search/factory.ts";
import { startUiServer, type UiServerHandle } from "../ui/server.ts";

const noOpen = process.argv.includes("--no-open") || process.env.RESEARCH_UI_OPEN === "0";
const config = loadConfig();
await mkdir(config.downloadRoot, { recursive: true });
await cleanupStaleParts(config.downloadRoot);

const manifest = new DownloadManifest(config.downloadRoot);
const downloads = new DownloadService({
	root: config.downloadRoot,
	fetcher: new NodePdfFetcher(),
	manifest,
	concurrency: config.downloadConcurrency,
	maxBytes: config.downloadMaxBytes,
	timeoutMs: config.downloadTimeoutMs,
	idleTimeoutMs: config.downloadIdleTimeoutMs,
});
const searcher = createSearchService(config);

let server: UiServerHandle | undefined;
for (let offset = 0; offset < 10; offset += 1) {
	try {
		server = await startUiServer({
			searcher,
			downloads,
			manifest,
			config,
			port: config.uiPort + offset,
		});
		break;
	} catch (error) {
		const code = (error as NodeJS.ErrnoException).code;
		if (code !== "EADDRINUSE") throw error;
	}
}
if (server === undefined) {
	throw new Error(`No free port in ${config.uiPort}-${config.uiPort + 9}`);
}

const url = `${server.url}#token=${encodeURIComponent(server.token)}`;
console.log("");
console.log("Academic research UI");
console.log(`  ${url}`);
console.log(`  downloads: ${displayPath(config.downloadRoot)}`);
console.log("  Press Ctrl+C to stop.");
console.log("");

if (!noOpen) openBrowser(url);

let closing = false;
const shutdown = async (): Promise<void> => {
	if (closing) return;
	closing = true;
	await server?.close();
	process.exit(0);
};
process.on("SIGINT", () => {
	void shutdown();
});
process.on("SIGTERM", () => {
	void shutdown();
});

function openBrowser(target: string): void {
	try {
		let child: ReturnType<typeof spawn>;
		if (process.platform === "win32") {
			child = spawn("cmd", ["/c", "start", "", target], {
				detached: true,
				stdio: "ignore",
			});
		} else if (process.platform === "darwin") {
			child = spawn("open", [target], { detached: true, stdio: "ignore" });
		} else {
			child = spawn("xdg-open", [target], { detached: true, stdio: "ignore" });
		}
		child.on("error", () => {});
		child.unref();
	} catch {
		// Opening a browser is a convenience; the printed URL still works.
	}
}
