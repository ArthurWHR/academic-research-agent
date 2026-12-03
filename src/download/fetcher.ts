// The download contract. A fetcher streams one URL into a temp file and reports what it got; it
// does not choose filenames or move files into their final place.

export interface PdfDownloadRequest {
	readonly url: string;
	/** Directory for the temp file. Must already exist. */
	readonly directory: string;
	readonly signal?: AbortSignal;
	readonly maxBytes: number;
	readonly timeoutMs: number;
	readonly idleTimeoutMs?: number;
	/** Test-only. The CLI and UI never set this. */
	readonly allowPrivateAddresses?: boolean;
	readonly userAgent?: string;
	readonly onProgress?: (bytes: number, total: number | undefined) => void;
}

export interface DownloadedTempFile {
	/** Caller owns this file and must either finalize or delete it. */
	readonly tempPath: string;
	readonly bytes: number;
	readonly sha256: string;
	/** The URL that actually returned the body, after redirects. */
	readonly finalUrl: string;
	readonly contentType?: string;
}

export interface PdfFetcher {
	download(request: PdfDownloadRequest): Promise<DownloadedTempFile>;
}
