// Types for the download phase. Nothing in this file performs I/O or knows about HTTP.

export type DownloadConflictPolicy = "rename" | "skip";

export type DownloadStatus =
	| "downloaded"
	| "skipped_duplicate"
	| "skipped_conflict"
	| "failed"
	| "canceled";

export type DownloadErrorCode =
	| "invalid_url"
	| "blocked_url"
	| "redirect_invalid"
	| "network"
	| "rate_limited"
	| "unauthorized"
	| "not_found"
	| "http_error"
	| "not_a_pdf"
	| "too_large"
	| "content_incomplete"
	| "insufficient_space"
	| "permission"
	| "file_locked"
	| "file_exists"
	| "invalid_destination"
	| "canceled"
	| "unknown";

export interface DownloadError {
	readonly code: DownloadErrorCode;
	readonly message: string;
	/** Whether a later attempt could plausibly succeed without user action. */
	readonly retryable: boolean;
	readonly status?: number;
	readonly retryAfterMs?: number;
}

/** One PDF candidate selected from a search result. URLs stay on the server. */
export interface DownloadCandidate {
	readonly candidateId: string;
	readonly paperKey: string;
	readonly title: string;
	readonly authors: readonly string[];
	readonly year?: number;
	readonly url: string;
	readonly source: string;
	readonly license?: string;
	readonly version?: "published" | "preprint" | "unknown";
}

export type DownloadAction = "download" | "skip_duplicate" | "skip_conflict" | "blocked";

export interface DownloadPlanItem {
	readonly candidateId: string;
	readonly paperKey: string;
	readonly title: string;
	/** Internal only. The UI never receives this value. */
	readonly url: string;
	readonly source: string;
	readonly license?: string;
	readonly version?: "published" | "preprint" | "unknown";
	/** Path relative to the download root, using forward slashes. */
	readonly relativePath: string;
	readonly action: DownloadAction;
	readonly note?: string;
	readonly error?: DownloadError;
}

export interface DownloadPlan {
	readonly id: string;
	readonly root: string;
	readonly subdir: string;
	readonly conflict: DownloadConflictPolicy;
	readonly force: boolean;
	readonly items: readonly DownloadPlanItem[];
	readonly createdAt: number;
}

export interface DownloadPlanInput {
	readonly subdir?: string;
	readonly conflict?: DownloadConflictPolicy;
	readonly force?: boolean;
	readonly items: readonly DownloadCandidate[];
}

export interface DownloadResult {
	readonly candidateId: string;
	readonly paperKey: string;
	readonly title: string;
	readonly status: DownloadStatus;
	/** Path relative to the download root, when a file exists. */
	readonly relativePath?: string;
	readonly bytes?: number;
	readonly sha256?: string;
	/** Existing path that made this a duplicate. */
	readonly duplicateOf?: string;
	readonly error?: DownloadError;
	readonly warnings: readonly string[];
}

export interface DownloadSummary {
	readonly total: number;
	readonly downloaded: number;
	readonly skippedDuplicate: number;
	readonly skippedConflict: number;
	readonly failed: number;
	readonly canceled: number;
}

export type DownloadEvent =
	| {
			readonly type: "item_start";
			readonly candidateId: string;
			readonly title: string;
			readonly relativePath: string;
	  }
	| {
			readonly type: "item_progress";
			readonly candidateId: string;
			readonly bytes: number;
			readonly total?: number;
	  }
	| { readonly type: "item_done"; readonly result: DownloadResult }
	| { readonly type: "error"; readonly message: string }
	| { readonly type: "summary"; readonly summary: DownloadSummary };

export function summarizeResults(results: readonly DownloadResult[]): DownloadSummary {
	let downloaded = 0;
	let skippedDuplicate = 0;
	let skippedConflict = 0;
	let failed = 0;
	let canceled = 0;
	for (const result of results) {
		switch (result.status) {
			case "downloaded":
				downloaded += 1;
				break;
			case "skipped_duplicate":
				skippedDuplicate += 1;
				break;
			case "skipped_conflict":
				skippedConflict += 1;
				break;
			case "failed":
				failed += 1;
				break;
			case "canceled":
				canceled += 1;
				break;
		}
	}
	return {
		total: results.length,
		downloaded,
		skippedDuplicate,
		skippedConflict,
		failed,
		canceled,
	};
}
