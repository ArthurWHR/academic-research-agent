// Filename and destination rules for downloads. Pure functions; the filesystem layer still checks
// existence and real paths before writing.

import path from "node:path";
import { titleSlug } from "./identifiers.ts";

export class DownloadPathError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "DownloadPathError";
	}
}

const FORBIDDEN_SEGMENT = /[<>:"|?*\u0000-\u001f]/;
const FORBIDDEN_SEGMENT_GLOBAL = /[<>:"|?*\/\\\u0000-\u001f]/g;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;
const MAX_SEGMENT_BYTES = 120;
const MAX_FILENAME_BYTES = 180;

/** Validate a user-supplied relative subdirectory and return it with forward slashes. */
export function normalizeSubdirectory(input: string | undefined): string {
	if (input === undefined) return "";
	const trimmed = input.trim().replace(/\\/g, "/");
	if (trimmed.length === 0) return "";
	if (trimmed.startsWith("/") || trimmed.startsWith("~")) {
		throw new DownloadPathError("subdirectory must be relative to the download root");
	}
	if (/^[a-zA-Z]:/.test(trimmed)) {
		throw new DownloadPathError("subdirectory must not include a drive letter");
	}
	const segments: string[] = [];
	for (const raw of trimmed.split("/")) {
		if (raw.length === 0 || raw === ".") continue;
		if (raw === "..") throw new DownloadPathError("subdirectory must not contain ..");
		const segment = raw.trim();
		if (segment.length === 0) continue;
		if (segment === "." || segment === "..") {
			throw new DownloadPathError("subdirectory must not contain . or .. segments");
		}
		if (segment.startsWith(".")) {
			throw new DownloadPathError("subdirectory must not contain hidden segments");
		}
		if (FORBIDDEN_SEGMENT.test(segment)) {
			throw new DownloadPathError(`subdirectory segment contains an invalid character: ${segment}`);
		}
		if (WINDOWS_RESERVED.test(segment)) {
			throw new DownloadPathError(`subdirectory segment is a reserved name: ${segment}`);
		}
		if (/[. ]$/.test(segment)) {
			throw new DownloadPathError("subdirectory segments must not end with a dot or space");
		}
		if (Buffer.byteLength(segment, "utf8") > MAX_SEGMENT_BYTES) {
			throw new DownloadPathError("subdirectory segment is too long");
		}
		segments.push(segment);
	}
	return segments.join("/");
}

/** Make one component safe for a filename. Returns an empty string when nothing usable remains. */
export function sanitizeFilenamePart(value: string): string {
	let result = value
		.normalize("NFKC")
		.replace(FORBIDDEN_SEGMENT_GLOBAL, " ")
		.replace(/[\u0000-\u001f\u007f]/g, " ")
		.replace(/\s+/g, " ")
		.trim()
		.replace(/[. ]+$/g, "");
	if (result.length === 0) return "";
	if (WINDOWS_RESERVED.test(result)) result = `_${result}`;
	return result;
}

export interface PdfFilenameInput {
	readonly paperKey: string;
	readonly title: string;
	readonly authors: readonly string[];
	readonly year?: number;
}

/**
 * A deterministic, human-readable PDF filename:
 * `2024-lovelace-retrieval-augmented-generation-1a2b3c4d.pdf`.
 */
export function buildPdfFilename(input: PdfFilenameInput): string {
	const year = input.year === undefined ? "nd" : String(input.year);
	const author = authorSlug(input.authors) ?? "unknown";
	const title = titleSlug(input.title).slice(0, 80) || "paper";
	const hash = stableHash(input.paperKey).slice(0, 8);
	let base = sanitizeFilenamePart(`${year}-${author}-${title}-${hash}`);
	if (base.length === 0) base = "paper";
	if (Buffer.byteLength(base, "utf8") > MAX_FILENAME_BYTES - 4) {
		base = truncateUtf8(base, MAX_FILENAME_BYTES - 4);
	}
	return `${base}.pdf`;
}

/** Insert a conflict suffix before `.pdf`: `name (2).pdf`. */
export function withConflictSuffix(filename: string, attempt: number): string {
	if (attempt < 2) return filename;
	const hasPdfExtension = /\.pdf$/i.test(filename);
	const extension = hasPdfExtension ? filename.slice(-4) : ".pdf";
	const base = hasPdfExtension ? filename.slice(0, -4) : filename;
	const suffix = ` (${attempt})`;
	return `${truncateUtf8(base, MAX_FILENAME_BYTES - extension.length - suffix.length - 4)}${suffix}${extension}`;
}

/** Resolve a forward-slash relative path under `root`, rejecting escapes. */
export function resolveWithinRoot(root: string, relativePath: string): string {
	const absoluteRoot = path.resolve(root);
	const normalized = relativePath.replace(/\\/g, "/");
	if (normalized.length === 0) throw new DownloadPathError("relative path must not be empty");
	if (normalized.startsWith("/") || /^[a-zA-Z]:/.test(normalized)) {
		throw new DownloadPathError("relative path must not be absolute");
	}
	const segments = normalized.split("/");
	if (segments.some((segment) => segment === ".." || segment.length === 0)) {
		throw new DownloadPathError("relative path must not contain empty segments or ..");
	}
	const candidate = path.resolve(absoluteRoot, ...segments);
	if (!isInside(absoluteRoot, candidate)) {
		throw new DownloadPathError("destination escapes the download root");
	}
	return candidate;
}

/** `relativeToRoot` output uses forward slashes so manifests stay portable. */
export function toPosixRelative(root: string, absolutePath: string): string {
	const absoluteRoot = path.resolve(root);
	const absolute = path.resolve(absolutePath);
	if (!isInside(absoluteRoot, absolute)) {
		throw new DownloadPathError("path is outside the download root");
	}
	return path.relative(absoluteRoot, absolute).split(path.sep).join("/");
}

export function fromPosixRelative(root: string, relativePath: string): string {
	return resolveWithinRoot(root, relativePath);
}

/** A stable, short id for a manifest file path, used by the preview endpoint. */
export function fileIdFor(relativePath: string): string {
	return stableHash(relativePath.replace(/\\/g, "/")).slice(0, 16);
}

/** FNV-1a 64-bit, rendered as 16 hex characters. Used for names and ids only. */
export function stableHash(value: string): string {
	let hash = 0xcbf29ce484222325n;
	for (let index = 0; index < value.length; index += 1) {
		hash ^= BigInt(value.charCodeAt(index));
		hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
	}
	return hash.toString(16).padStart(16, "0");
}

function authorSlug(authors: readonly string[]): string | undefined {
	for (const author of authors) {
		const parts = author.trim().split(/\s+/);
		const surname = parts.at(-1);
		if (surname === undefined) continue;
		const slug = titleSlug(surname).replace(/-/g, "");
		if (slug.length > 0) return sanitizeFilenamePart(slug).toLowerCase();
	}
	return undefined;
}

function isInside(root: string, candidate: string): boolean {
	const relative = path.relative(root, candidate);
	if (relative.length === 0) return true;
	if (path.isAbsolute(relative)) return false;
	const first = relative.split(path.sep)[0];
	return first !== "..";
}

function truncateUtf8(value: string, maxBytes: number): string {
	let result = value;
	while (result.length > 0 && Buffer.byteLength(result, "utf8") > maxBytes) {
		result = result.slice(0, -1);
	}
	return result.replace(/[. ]+$/g, "");
}
