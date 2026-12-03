// Shared PDF URL handling.

/** A PDF URL without a trailing `.pdf` and without case, for duplicate detection. */
export function normalizePdfUrl(url: string): string {
	return url.trim().toLowerCase().replace(/\.pdf$/i, "");
}
