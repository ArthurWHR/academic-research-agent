import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Paper } from "../src/domain/paper.ts";
import type { DownloadEvent } from "../src/domain/download.ts";
import { DownloadService } from "../src/download/service.ts";
import { DownloadManifest } from "../src/download/manifest.ts";
import type { DownloadedTempFile, PdfDownloadRequest, PdfFetcher } from "../src/download/fetcher.ts";
import type { PaperSearcher, SearchOutcome } from "../src/search/service.ts";
import { startUiServer, type UiServerHandle } from "../src/ui/server.ts";
import type { AppConfig } from "../src/config.ts";
import { makePaper } from "./fake-provider.ts";

const PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n");
const TOKEN = "test-startup-token";

class FakeFetcher implements PdfFetcher {
	async download(request: PdfDownloadRequest): Promise<DownloadedTempFile> {
		if (request.signal?.aborted) throw new Error("canceled");
		const tempPath = path.join(request.directory, `.fake-${randomUUID()}.part`);
		await writeFile(tempPath, PDF);
		return {
			tempPath,
			bytes: PDF.length,
			sha256: createHash("sha256").update(PDF).digest("hex"),
			finalUrl: request.url,
			contentType: "application/pdf",
		};
	}
}

const searcher: PaperSearcher = {
	async search(): Promise<SearchOutcome> {
		const paper: Paper = makePaper({
			key: "doi:10.1000/ui",
			title: "A Paper With A PDF",
			authors: [{ name: "Ada Lovelace" }],
			year: 2024,
			identifiers: { doi: "10.1000/ui" },
			pdfCandidates: [{ url: "https://example.org/a.pdf", source: "openalex", version: "unknown" }],
		});
		return { papers: [paper], errors: [] };
	},
};

function config(root: string): AppConfig {
	return {
		openAlexBaseUrl: "https://api.openalex.org",
		semanticScholarBaseUrl: "https://api.semanticscholar.org",
		httpTimeoutMs: 1000,
		httpMaxAttempts: 1,
		defaultLimit: 10,
		downloadRoot: root,
		downloadConcurrency: 2,
		downloadMaxBytes: 1024 * 1024,
		downloadTimeoutMs: 5000,
		downloadIdleTimeoutMs: 1000,
		downloadConflict: "rename",
		uiPort: 0,
	};
}

interface SearchResponse {
	readonly searchId: string;
	readonly papers: ReadonlyArray<{ readonly candidates: ReadonlyArray<{ readonly candidateId: string }> }>;
}

interface PlanResponse {
	readonly planId: string;
	readonly items: ReadonlyArray<{ readonly action: string }>;
}

interface ExecuteResponse {
	readonly executionId: string;
}

describe("UI server", () => {
	let root: string;
	let handle: UiServerHandle;
	let origin: string;
	let cookie: string | undefined;

	beforeEach(async () => {
		root = await mkdtemp(path.join(os.tmpdir(), "ara-ui-"));
		const manifest = new DownloadManifest(root);
		const downloads = new DownloadService({
			root,
			fetcher: new FakeFetcher(),
			manifest,
			maxAttempts: 1,
			maxBytes: 1024 * 1024,
			timeoutMs: 5000,
		});
		handle = await startUiServer({
			searcher,
			downloads,
			manifest,
			config: config(root),
			token: TOKEN,
		});
		origin = `http://127.0.0.1:${handle.port}`;
		cookie = undefined;
	});

	afterEach(async () => {
		await handle.close();
		await rm(root, { recursive: true, force: true });
	});

	async function authenticate(): Promise<void> {
		const response = await fetch(`${origin}/api/auth`, {
			method: "POST",
			headers: { "content-type": "application/json", origin },
			body: JSON.stringify({ token: TOKEN }),
		});
		expect(response.status).toBe(204);
		cookie = (response.headers.get("set-cookie") ?? "").split(";")[0];
		expect(cookie).toContain("research_ui_session=");
	}

	async function post(pathname: string, body: unknown, withOrigin = true): Promise<Response> {
		return fetch(`${origin}${pathname}`, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				...(cookie === undefined ? {} : { cookie }),
				...(withOrigin ? { origin } : {}),
			},
			body: JSON.stringify(body),
		});
	}

	it("serves the shell without data and requires a session", async () => {
		const shell = await fetch(`${origin}/`);
		expect(shell.status).toBe(200);
		expect(await shell.text()).toContain("Academic Research");

		const session = await fetch(`${origin}/api/session`);
		expect(session.status).toBe(401);

		const bad = await post("/api/auth", { token: "wrong" });
		expect(bad.status).toBe(401);

		await authenticate();
		const good = await fetch(`${origin}/api/session`, { headers: { cookie: cookie ?? "" } });
		expect(good.status).toBe(200);
		expect(((await good.json()) as { root: string }).root).toBe(root);
	});

	it("rejects state-changing requests without the exact Origin", async () => {
		await authenticate();
		const response = await post("/api/search", { query: "rag" }, false);
		expect(response.status).toBe(403);
	});

	it("searches and rejects forged or escaping plans", async () => {
		await authenticate();
		const searchResponse = await post("/api/search", { query: "rag" });
		expect(searchResponse.status).toBe(200);
		const search = (await searchResponse.json()) as SearchResponse;
		const candidateId = search.papers[0].candidates[0].candidateId;
		expect(search.searchId).toBeTruthy();

		const forged = await post("/api/plans", {
			searchId: search.searchId,
			candidateIds: ["999:999"],
		});
		expect(forged.status).toBe(400);

		const traversal = await post("/api/plans", {
			searchId: search.searchId,
			candidateIds: [candidateId],
			subdir: "../escape",
		});
		expect(traversal.status).toBe(400);
	});

	it("executes a plan, streams progress and serves the file with Range", async () => {
		await authenticate();
		const search = (await (await post("/api/search", { query: "rag" })).json()) as SearchResponse;
		const candidateId = search.papers[0].candidates[0].candidateId;

		const plan = (await (
			await post("/api/plans", {
				searchId: search.searchId,
				candidateIds: [candidateId],
				subdir: "rag",
			})
		).json()) as PlanResponse;
		expect(plan.items[0].action).toBe("download");

		const execute = await post(`/api/plans/${plan.planId}/execute`, {});
		expect(execute.status).toBe(202);
		const { executionId } = (await execute.json()) as ExecuteResponse;

		const second = await post(`/api/plans/${plan.planId}/execute`, {});
		expect(((await second.json()) as ExecuteResponse).executionId).toBe(executionId);

		const sse = await fetch(`${origin}/api/executions/${executionId}/events`, {
			headers: { cookie: cookie ?? "" },
		});
		expect(sse.status).toBe(200);
		const text = await sse.text();
		expect(text).toContain("event: item_done");
		expect(text).toContain("event: summary");

		const events: DownloadEvent[] = text
			.split("\n")
			.filter((line) => line.startsWith("data: "))
			.map((line) => JSON.parse(line.slice(6)) as DownloadEvent);
		const done = events.find(
			(event): event is Extract<DownloadEvent, { type: "item_done" }> =>
				event.type === "item_done",
		);
		expect(done?.result.status).toBe("downloaded");
		const fileId = (done?.result as { fileId?: string } | undefined)?.fileId;
		expect(fileId).toBeTruthy();

		const file = await fetch(`${origin}/api/files/${fileId}`, {
			headers: { cookie: cookie ?? "" },
		});
		expect(file.status).toBe(200);
		expect(file.headers.get("content-type")).toBe("application/pdf");
		expect(Buffer.from(await file.arrayBuffer())).toEqual(PDF);

		const range = await fetch(`${origin}/api/files/${fileId}`, {
			headers: { cookie: cookie ?? "", range: "bytes=0-4" },
		});
		expect(range.status).toBe(206);
		expect(await range.text()).toBe("%PDF-");

		const unauthenticated = await fetch(`${origin}/api/files/${fileId}`);
		expect(unauthenticated.status).toBe(401);
	});
});
