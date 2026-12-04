import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { downloadWithRetry, NodePdfFetcher } from "../src/download/fetch-pdf.ts";
import type { PdfDownloadRequest } from "../src/download/fetcher.ts";

const PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n");

interface TestServer {
	readonly port: number;
	close(): Promise<void>;
}

const servers: TestServer[] = [];
const directories: string[] = [];

afterEach(async () => {
	for (const server of servers.splice(0)) await server.close();
	for (const directory of directories.splice(0)) {
		await rm(directory, { recursive: true, force: true });
	}
});

async function startServer(
	handler: (request: IncomingMessage, response: ServerResponse) => void,
): Promise<TestServer> {
	const server = createServer((request, response) => {
		response.on("error", () => {});
		handler(request, response);
	});
	await new Promise<void>((resolve, reject) => {
		server.once("error", reject);
		server.listen(0, "127.0.0.1", () => {
			server.off("error", reject);
			resolve();
		});
	});
	const port = (server.address() as AddressInfo).port;
	const handle: TestServer = {
		port,
		async close() {
			server.closeAllConnections();
			await new Promise<void>((resolve) => server.close(() => resolve()));
		},
	};
	servers.push(handle);
	return handle;
}

async function tempDirectory(): Promise<string> {
	const directory = await mkdtemp(path.join(os.tmpdir(), "ara-fetch-"));
	directories.push(directory);
	return directory;
}

function makeRequest(
	port: number,
	directory: string,
	pathname: string,
	overrides: Partial<PdfDownloadRequest> = {},
): PdfDownloadRequest {
	return {
		url: `http://127.0.0.1:${port}${pathname}`,
		directory,
		maxBytes: 1024 * 1024,
		timeoutMs: 3000,
		idleTimeoutMs: 1000,
		allowPrivateAddresses: true,
		...overrides,
	};
}

describe("NodePdfFetcher", () => {
	it("downloads a PDF into a temp file", async () => {
		const server = await startServer((_request, response) => {
			response.writeHead(200, {
				"content-type": "application/pdf",
				"content-length": String(PDF.length),
			});
			response.end(PDF);
		});
		const directory = await tempDirectory();
		const fetcher = new NodePdfFetcher();

		const result = await fetcher.download(makeRequest(server.port, directory, "/ok.pdf"));

		expect(result.bytes).toBe(PDF.length);
		expect(result.sha256).toBe(createHash("sha256").update(PDF).digest("hex"));
		expect(result.contentType).toBe("application/pdf");
		expect(result.finalUrl).toContain("/ok.pdf");
		expect(await readFile(result.tempPath)).toEqual(PDF);
	});

	it("downloads through the hostname lookup path", async () => {
		const server = await startServer((_request, response) => {
			response.writeHead(200, {
				"content-type": "application/pdf",
				"content-length": String(PDF.length),
			});
			response.end(PDF);
		});
		const directory = await tempDirectory();

		// Node's autoSelectFamily calls the pinned lookup with `all: true`; returning a single
		// address there used to fail with "Invalid IP address: undefined".
		const result = await new NodePdfFetcher().download(
			makeRequest(server.port, directory, "/ok.pdf", {
				url: `http://localhost:${server.port}/ok.pdf`,
			}),
		);

		expect(result.bytes).toBe(PDF.length);
		expect(result.finalUrl).toBe(`http://localhost:${server.port}/ok.pdf`);
	});

	it("follows redirects and reports the final URL", async () => {		const server = await startServer((request, response) => {
			if (request.url === "/redirect") {
				response.writeHead(302, { location: "/ok.pdf" });
				response.end();
				return;
			}
			response.writeHead(200, { "content-length": String(PDF.length) });
			response.end(PDF);
		});
		const directory = await tempDirectory();

		const result = await new NodePdfFetcher().download(
			makeRequest(server.port, directory, "/redirect"),
		);

		expect(result.finalUrl).toContain("/ok.pdf");
		expect(result.bytes).toBe(PDF.length);
	});

	it("rejects an HTML response and cleans the temp file", async () => {
		const server = await startServer((_request, response) => {
			response.writeHead(200, { "content-type": "text/html" });
			response.end("<html><body>Sign in</body></html>");
		});
		const directory = await tempDirectory();

		await expect(
			new NodePdfFetcher().download(makeRequest(server.port, directory, "/login")),
		).rejects.toMatchObject({ code: "not_a_pdf", retryable: false });

		expect(await readdir(directory)).toEqual([]);
	});

	it("rejects a declared Content-Length above the limit", async () => {
		const server = await startServer((_request, response) => {
			response.writeHead(200, { "content-length": "10000" });
			response.write(PDF);
		});
		const directory = await tempDirectory();

		await expect(
			new NodePdfFetcher().download(
				makeRequest(server.port, directory, "/big", { maxBytes: 100 }),
			),
		).rejects.toMatchObject({ code: "too_large" });
	});

	it("stops a stream that grows past the limit", async () => {
		const server = await startServer((_request, response) => {
			response.writeHead(200);
			response.end(Buffer.concat([PDF, Buffer.alloc(500)]));
		});
		const directory = await tempDirectory();

		await expect(
			new NodePdfFetcher().download(
				makeRequest(server.port, directory, "/stream", { maxBytes: 100 }),
			),
		).rejects.toMatchObject({ code: "too_large" });
		expect(await readdir(directory)).toEqual([]);
	});

	it("rejects an unsolicited partial response", async () => {
		const server = await startServer((_request, response) => {
			response.writeHead(206, {
				"content-length": String(PDF.length),
				"content-range": `bytes 0-${PDF.length - 1}/${PDF.length}`,
			});
			response.end(PDF);
		});
		const directory = await tempDirectory();

		await expect(
			new NodePdfFetcher().download(makeRequest(server.port, directory, "/partial")),
		).rejects.toMatchObject({ code: "http_error", status: 206 });
	});

	it("reports a truncated body as incomplete", async () => {
		const server = await startServer((_request, response) => {
			response.writeHead(200, { "content-length": "10000" });
			response.write(PDF);
			setTimeout(() => response.destroy(), 20);
		});
		const directory = await tempDirectory();

		await expect(
			new NodePdfFetcher().download(makeRequest(server.port, directory, "/truncated")),
		).rejects.toMatchObject({ code: "content_incomplete", retryable: true });
		expect(await readdir(directory)).toEqual([]);
	});

	it("retries a 429 response", async () => {
		let attempts = 0;
		const server = await startServer((_request, response) => {
			attempts += 1;
			if (attempts === 1) {
				response.writeHead(429, { "retry-after": "0" });
				response.end();
				return;
			}
			response.writeHead(200, { "content-length": String(PDF.length) });
			response.end(PDF);
		});
		const directory = await tempDirectory();

		const result = await downloadWithRetry(
			new NodePdfFetcher(),
			makeRequest(server.port, directory, "/flaky"),
			{ maxAttempts: 2, random: () => 0.5 },
		);

		expect(attempts).toBe(2);
		expect(result.bytes).toBe(PDF.length);
	});

	it("does not wait when Retry-After exceeds the cap", async () => {
		let attempts = 0;
		const server = await startServer((_request, response) => {
			attempts += 1;
			response.writeHead(429, { "retry-after": "120" });
			response.end();
		});
		const directory = await tempDirectory();

		await expect(
			downloadWithRetry(new NodePdfFetcher(), makeRequest(server.port, directory, "/busy"), {
				maxAttempts: 3,
				random: () => 0.5,
			}),
		).rejects.toMatchObject({ code: "rate_limited", retryAfterMs: 120_000 });
		expect(attempts).toBe(1);
	});

	it("aborts cleanly", async () => {
		const server = await startServer((_request, response) => {
			response.writeHead(200, { "content-length": "10000" });
			response.write(PDF);
		});
		const directory = await tempDirectory();
		const controller = new AbortController();
		const request = makeRequest(server.port, directory, "/slow", {
			timeoutMs: 5000,
			idleTimeoutMs: 5000,
			signal: controller.signal,
		});
		const pending = new NodePdfFetcher().download(request);
		setTimeout(() => controller.abort(), 100);

		await expect(pending).rejects.toMatchObject({ code: "canceled" });
		expect(await readdir(directory)).toEqual([]);
	});

	it("times out a stalled body", async () => {
		const server = await startServer((_request, response) => {
			response.writeHead(200, { "content-length": "10000" });
			response.write(" ");
		});
		const directory = await tempDirectory();

		await expect(
			new NodePdfFetcher().download(
				makeRequest(server.port, directory, "/stall", {
					timeoutMs: 2000,
					idleTimeoutMs: 50,
				}),
			),
		).rejects.toMatchObject({ code: "network", retryable: true });
	});

	it("refuses private addresses by default", async () => {
		const directory = await tempDirectory();
		await expect(
			new NodePdfFetcher().download({
				...makeRequest(1, directory, "/a.pdf"),
				allowPrivateAddresses: false,
			}),
		).rejects.toMatchObject({ code: "blocked_url" });
	});
});
