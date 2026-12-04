// Main-thread wrapper around the parser worker. One worker per PDF keeps failures isolated and
// lets cancellation terminate the parse instead of waiting for it.

import { Worker } from "node:worker_threads";
import {
	PdfParseError,
	type ParsedPdf,
	type PdfParseInput,
	type PdfParser,
} from "./parser.ts";
import type { ParseWorkerResponse } from "./parse-worker.ts";
import { UNPDF_PARSER_ID, UNPDF_PARSER_VERSION } from "./constants.ts";

export class WorkerPdfParser implements PdfParser {
	readonly id = UNPDF_PARSER_ID;
	readonly version = UNPDF_PARSER_VERSION;

	async parse(input: PdfParseInput): Promise<ParsedPdf> {
		if (input.signal?.aborted === true) {
			throw new PdfParseError("canceled", "PDF parsing was canceled");
		}
		const worker = new Worker(new URL("./parse-worker.js", import.meta.url), {
			// Do not inherit flags such as --input-type from the parent process; a file worker
			// cannot use them.
			execArgv: [],
		});
		return new Promise<ParsedPdf>((resolve, reject) => {
			let settled = false;
			const cleanup = (): void => {
				input.signal?.removeEventListener("abort", onAbort);
				worker.removeAllListeners();
				void worker.terminate();
			};
			const settle = (action: () => void): void => {
				if (settled) return;
				settled = true;
				cleanup();
				action();
			};
			const onAbort = (): void => {
				settle(() => reject(new PdfParseError("canceled", "PDF parsing was canceled")));
			};

			worker.once("message", (message: unknown) => {
				const response = message as ParseWorkerResponse;
				if (response.ok) {
					settle(() => resolve(response.result));
					return;
				}
				settle(() =>
					reject(
						new PdfParseError(
							response.error.code,
							response.error.message,
							response.error.retryable,
						),
					),
				);
			});
			worker.once("error", (error: Error) => {
				settle(() =>
					reject(new PdfParseError("parser_failure", error.message, true)),
				);
			});
			worker.once("exit", (code: number) => {
				if (code !== 0) {
					settle(() =>
						reject(
							new PdfParseError(
								"parser_failure",
								`PDF parser worker exited with code ${code}`,
								true,
							),
						),
					);
				}
			});

			input.signal?.addEventListener("abort", onAbort, { once: true });

			const buffer = input.data.buffer.slice(
				input.data.byteOffset,
				input.data.byteOffset + input.data.byteLength,
			) as ArrayBuffer;
			worker.postMessage(
				{
					data: buffer,
					...(input.maxPages === undefined ? {} : { maxPages: input.maxPages }),
				},
				[buffer],
			);
		});
	}
}
