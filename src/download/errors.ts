// Typed download failures. Everything thrown by the downloader is either a DownloadFailure or is
// mapped into one before it reaches the service or the UI.

import type { DownloadError, DownloadErrorCode } from "../domain/download.ts";

export interface DownloadFailureOptions {
	readonly retryable?: boolean;
	readonly status?: number;
	readonly retryAfterMs?: number;
}

export class DownloadFailure extends Error {
	readonly code: DownloadErrorCode;
	readonly retryable: boolean;
	readonly status: number | undefined;
	readonly retryAfterMs: number | undefined;

	constructor(code: DownloadErrorCode, message: string, options: DownloadFailureOptions = {}) {
		super(message);
		this.name = "DownloadFailure";
		this.code = code;
		this.retryable = options.retryable ?? false;
		this.status = options.status;
		this.retryAfterMs = options.retryAfterMs;
	}
}

export function asDownloadFailure(error: unknown): DownloadFailure {
	if (error instanceof DownloadFailure) return error;
	if (error instanceof Error) {
		return new DownloadFailure("unknown", error.message);
	}
	return new DownloadFailure("unknown", String(error));
}

export function toDownloadError(error: unknown): DownloadError {
	const failure = asDownloadFailure(error);
	return {
		code: failure.code,
		message: failure.message,
		retryable: failure.retryable,
		...(failure.status === undefined ? {} : { status: failure.status }),
		...(failure.retryAfterMs === undefined ? {} : { retryAfterMs: failure.retryAfterMs }),
	};
}

/** Canceled is never retryable and never counts as a failure. */
export function canceledFailure(message = "Download canceled"): DownloadFailure {
	return new DownloadFailure("canceled", message, { retryable: false });
}
