// Environment configuration. The core modules take plain options; only the example entry points and
// the factory read process.env.

import os from "node:os";
import path from "node:path";
import type { DownloadConflictPolicy } from "./domain/download.ts";
import { DEFAULT_SEARCH_LIMIT, MAX_SEARCH_LIMIT } from "./domain/query.ts";
import { DEFAULT_OPENALEX_BASE_URL } from "./search/providers/openalex.ts";
import { DEFAULT_SEMANTIC_SCHOLAR_BASE_URL } from "./search/providers/semantic-scholar.ts";

export interface EmbeddingSettings {
	readonly baseUrl: string;
	readonly model: string;
	readonly apiKey?: string;
	readonly dimensions?: number;
	readonly batchSize: number;
	readonly timeoutMs: number;
	readonly maxAttempts: number;
}

export interface AnswerSettings {
	readonly providerId: string;
	readonly modelId: string;
	readonly topK: number;
	readonly maxContextChars: number;
	readonly maxTokens: number;
	readonly timeoutMs: number;
	readonly temperature: number;
}

export interface AppConfig {
	readonly openAlexBaseUrl: string;
	readonly openAlexMailto?: string;
	readonly openAlexApiKey?: string;
	readonly semanticScholarApiKey?: string;
	readonly semanticScholarBaseUrl: string;
	readonly httpTimeoutMs: number;
	readonly httpMaxAttempts: number;
	readonly defaultLimit: number;
	readonly dataDir: string;
	readonly dbPath: string;
	readonly parseMaxPages: number;
	readonly embedding?: EmbeddingSettings;
	readonly answer?: AnswerSettings;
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
	const openAlexApiKey = normalizeOpenAlexKey(env.OPENALEX_API_KEY);
	const mailto = env.OPENALEX_MAILTO?.trim();
	const openAlexBaseUrl = env.OPENALEX_BASE_URL?.trim();
	const semanticScholarBaseUrl = env.SEMANTIC_SCHOLAR_BASE_URL?.trim();
	const downloadRoot = env.RESEARCH_DOWNLOAD_ROOT?.trim();
	const dataDirRaw = env.RESEARCH_DATA_DIR?.trim();
	const dbPathRaw = env.RESEARCH_DB_PATH?.trim();
	const dataDir =
		dataDirRaw === undefined || dataDirRaw.length === 0
			? path.resolve("data")
			: path.resolve(expandHome(dataDirRaw));
	const embeddingBaseUrl = env.RESEARCH_EMBEDDING_BASE_URL?.trim();
	const embeddingModel = env.RESEARCH_EMBEDDING_MODEL?.trim();
	const embeddingApiKey = env.RESEARCH_EMBEDDING_API_KEY?.trim();
	const embeddingDimensions = optionalIntEnv(env.RESEARCH_EMBEDDING_DIMENSIONS, 1, 16_384);
	const embedding: EmbeddingSettings | undefined =
		embeddingBaseUrl === undefined ||
		embeddingBaseUrl.length === 0 ||
		embeddingModel === undefined ||
		embeddingModel.length === 0
			? undefined
			: {
					baseUrl: embeddingBaseUrl,
					model: embeddingModel,
					...(embeddingApiKey === undefined || embeddingApiKey.length === 0
						? {}
						: { apiKey: embeddingApiKey }),
					...(embeddingDimensions === undefined
						? {}
						: { dimensions: embeddingDimensions }),
					batchSize: intEnv(env.RESEARCH_EMBEDDING_BATCH_SIZE, 16, 1, 128),
					timeoutMs: intEnv(env.RESEARCH_EMBEDDING_TIMEOUT_MS, 30_000, 1_000, 300_000),
					maxAttempts: intEnv(env.RESEARCH_EMBEDDING_MAX_ATTEMPTS, 3, 1, 10),
				};
	const answerProviderId =
		env.RESEARCH_ANSWER_PROVIDER?.trim() ??
		env.RESEARCH_PROVIDER?.trim() ??
		"opencode-go";
	const answerModelDefault =
		answerProviderId === "opencode-go"
			? "deepseek-v4.1-flash"
			: answerProviderId === "deepseek"
				? "deepseek-flash"
				: "claude-sonnet-5-5";
	const answer: AnswerSettings = {
		providerId: answerProviderId.length === 0 ? "opencode-go" : answerProviderId,
		modelId:
			env.RESEARCH_ANSWER_MODEL?.trim() ||
			env.RESEARCH_MODEL?.trim() ||
			answerModelDefault,
		topK: intEnv(env.RESEARCH_ANSWER_TOP_K, 10, 1, 20),
		maxContextChars: intEnv(env.RESEARCH_ANSWER_MAX_CONTEXT_CHARS, 12_000, 2_000, 50_000),
		maxTokens: intEnv(env.RESEARCH_ANSWER_MAX_TOKENS, 1_200, 256, 8_192),
		timeoutMs: intEnv(env.RESEARCH_ANSWER_TIMEOUT_MS, 60_000, 10_000, 300_000),
		temperature: floatEnv(env.RESEARCH_ANSWER_TEMPERATURE, 0.2, 0, 2),
	};
	return {
		openAlexBaseUrl:
			openAlexBaseUrl === undefined || openAlexBaseUrl.length === 0
				? DEFAULT_OPENALEX_BASE_URL
				: openAlexBaseUrl,
		...(mailto === undefined || mailto.length === 0 ? {} : { openAlexMailto: mailto }),
		...(openAlexApiKey === undefined || openAlexApiKey.length === 0
			? {}
			: { openAlexApiKey }),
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
		dataDir,
		dbPath:
			dbPathRaw === undefined || dbPathRaw.length === 0
				? path.join(dataDir, "research.db")
				: path.resolve(expandHome(dbPathRaw)),
		parseMaxPages: intEnv(env.RESEARCH_PARSE_MAX_PAGES, 500, 1, 5_000),
		...(embedding === undefined ? {} : { embedding }),
		answer,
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

/** OpenAlex's dashboard may show keys with an `openalex:` label; the API expects the bare value. */
function normalizeOpenAlexKey(value: string | undefined): string | undefined {
	const trimmed = value?.trim();
	if (trimmed === undefined || trimmed.length === 0) return undefined;
	return trimmed.replace(/^openalex:/i, "");
}

function intEnv(value: string | undefined, fallback: number, min: number, max: number): number {
	if (value === undefined || value.trim().length === 0) return fallback;
	const parsed = Number(value);
	if (!Number.isFinite(parsed)) return fallback;
	return Math.min(max, Math.max(min, Math.trunc(parsed)));
}

function optionalIntEnv(value: string | undefined, min: number, max: number): number | undefined {
	if (value === undefined || value.trim().length === 0) return undefined;
	const parsed = Number(value);
	if (!Number.isFinite(parsed)) return undefined;
	return Math.min(max, Math.max(min, Math.trunc(parsed)));
}

function floatEnv(
	value: string | undefined,
	fallback: number,
	min: number,
	max: number,
): number {
	if (value === undefined || value.trim().length === 0) return fallback;
	const parsed = Number(value);
	if (!Number.isFinite(parsed)) return fallback;
	return Math.min(max, Math.max(min, parsed));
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
