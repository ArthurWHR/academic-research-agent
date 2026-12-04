// Worker-thread entry for PDF parsing. Parsing is CPU-bound and must not block the UI server.

import { parentPort } from "node:worker_threads";
import {
	PdfParseError,
	type ParsedPdf,
	type PdfParseErrorCode,
} from "./parser.ts";
import { UnpdfParser } from "./unpdf-parser.ts";

export interface ParseWorkerRequest {
	readonly data: ArrayBuffer;
	readonly maxPages?: number;
}

export type ParseWorkerResponse =
	| { readonly ok: true; readonly result: ParsedPdf }
	| {
			readonly ok: false;
			readonly error: {
				readonly code: PdfParseErrorCode;
				readonly message: string;
				readonly retryable: boolean;
			};
	  };

const port = parentPort;
if (port !== null) {
	port.on("message", (message: unknown) => {
		const request = message as ParseWorkerRequest;
		void handle(request, port);
	});
}

async function handle(
	request: ParseWorkerRequest,
	port: NonNullable<typeof parentPort>,
): Promise<void> {
	try {
		const result = await new UnpdfParser().parse({
			data: new Uint8Array(request.data),
			...(request.maxPages === undefined ? {} : { maxPages: request.maxPages }),
		});
		port.postMessage({ ok: true, result } satisfies ParseWorkerResponse);
	} catch (error) {
		const parseError =
			error instanceof PdfParseError
				? error
				: new PdfParseError(
						"parser_failure",
						error instanceof Error ? error.message : String(error),
						true,
					);
		port.postMessage({
			ok: false,
			error: {
				code: parseError.code,
				message: parseError.message,
				retryable: parseError.retryable,
			},
		} satisfies ParseWorkerResponse);
	}
}
