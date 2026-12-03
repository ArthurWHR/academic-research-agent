// Environment configuration. The core modules take plain options; only the example entry points and
// the factory read process.env.

import os from "node:os";
import path from "node:path";
import type { DownloadConflictPolicy } from "./domain/download.ts";
import { DEFAULT_SEARCH_LIMIT, MAX_SEARCH_LIMIT } from "./domain/query.ts";
import { DEFAULT_OPENALEX_BASE_URL } from "./search/providers/openalex.ts";
import { DEFAULT_SEMANTIC_SCHOLAR_BASE_URL } from "./search/providers/semantic-scholar.ts";

export interface AppConfig {
	readonly openAlexBaseUrl: string;
	readonly openAlexMailto?: string;
	readonly semanticScholarApiKey?: string;
	readonly semanticScholarBaseUrl: string;
	readonly httpTimeoutMs: number;
	readonly httpMaxAttempts: number;
	readonly defaultLimit: number;
	readonly downloadRoot: string;
	readonly downloadConcurrency: number;
	readonly downloadMaxBytes: number;
	readonly downloadTimeoutMs: number;
	readonly downloadIdleTimeoutMs: number;
	readonly downloadConflict: DownloadConflictPolicy;
	readonly uiPort: number;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
	const apiKey = env.SEMANTIC_SCHOLAR_API_KEY;
	const mailto = env.OPENALEX_MAILTO?.trim();
	const openAlexBaseUrl = env.OPENALEX_BASE_URL?.trim();
	const semanticScholarBaseUrl = env.SEMANTIC_SCHOLAR_BASE_URL?.trim();
	const downloadRoot = env.RESEARCH_DOWNLOAD_ROOT?.trim();
	return {
		openAlexBaseUrl:
			openAlexBaseUrl === undefined || openAlexBaseUrl.length === 0
				? DEFAULT_OPENALEX_BASE_URL
				: openAlexBaseUrl,
		...(mailto === undefined || mailto.length === 0 ? {} : { openAlexMailto: mailto }),
		...(apiKey === undefined || apiKey.trim().length === 0
			? {}
			: { semanticScholarApiKey: apiKey.trim() }),
		semanticScholarBaseUrl:
			semanticScholarBaseUrl === undefined || semanticScholarBaseUrl.length === 0
				? DEFAULT_SEMANTIC_SCHOLAR_BASE_URL
				: semanticScholarBaseUrl,
		httpTimeoutMs: intEnv(env.RESEARCH_HTTP_TIMEOUT_MS, 15_000, 1_000, 120_000),
		httpMaxAttempts: intEnv(env.RESEARCH_HTTP_MAX_ATTEMPTS, 3, 1, 10),
		defaultLimit: intEnv(env.RESEARCH_DEFAULT_LIMIT, DEFAULT_SEARCH_LIMIT, 1, MAX_SEARCH_LIMIT),
		downloadRoot:
			downloadRoot === undefined || downloadRoot.length === 0
				? path.resolve("downloads")
				: path.resolve(expandHome(downloadRoot)),
		downloadConcurrency: intEnv(env.RESEARCH_DOWNLOAD_CONCURRENCY, 2, 1, 8),
		downloadMaxBytes: intEnv(
			env.RESEARCH_DOWNLOAD_MAX_BYTES,
			100 * 1024 * 1024,
			1024,
			2_147_483_648,
		),
		downloadTimeoutMs: intEnv(env.RESEARCH_DOWNLOAD_TIMEOUT_MS, 60_000, 1_000, 600_000),
		downloadIdleTimeoutMs: intEnv(
			env.RESEARCH_DOWNLOAD_IDLE_TIMEOUT_MS,
			15_000,
			1_000,
			600_000,
		),
		downloadConflict:
			env.RESEARCH_DOWNLOAD_CONFLICT?.trim().toLowerCase() === "skip" ? "skip" : "rename",
		uiPort: intEnv(env.RESEARCH_UI_PORT, 4317, 1024, 65535),
	};
}

function intEnv(value: string | undefined, fallback: number, min: number, max: number): number {
	if (value === undefined || value.trim().length === 0) return fallback;
	const parsed = Number(value);
	if (!Number.isFinite(parsed)) return fallback;
	return Math.min(max, Math.max(min, Math.trunc(parsed)));
}

/** Node does not expand `~`; do it for the one path-shaped setting we expose. */
function expandHome(value: string): string {
	if (value === "~") return os.homedir();
	if (value.startsWith("~/") || value.startsWith("~\\")) {
		return path.join(os.homedir(), value.slice(2));
	}
	return value;
}

/**
 * Render a configured path back to the user. Paths inside the working directory are shown as
 * `./relative/path`; paths elsewhere stay absolute.
 */
export function displayPath(absolutePath: string, cwd: string = process.cwd()): string {
	const absolute = path.resolve(absolutePath);
	const relative = path.relative(cwd, absolute);
	if (relative.length === 0) return ".";
	if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
		return absolute;
	}
	return `./${relative.split(path.sep).join("/")}`;
}
