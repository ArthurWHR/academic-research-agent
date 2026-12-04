// OpenAlex provider: request construction, HTTP error mapping, and wire-to-domain conversion.
// OpenAlex needs no key, so it is the default source. Pagination uses its page grid (200 per page);
// an arbitrary offset is sliced from the page locally.

import { normalizeArxivId, normalizeDoi, paperKey } from "../../domain/identifiers.ts";
import type { Paper, PaperAuthor, PaperIdentifiers, PdfCandidate } from "../../domain/paper.ts";
import { normalizePdfUrl } from "../../domain/pdf.ts";
import {
	clampLimit,
	clampOffset,
	type SearchPage,
	type SearchQuery,
	type SearchSort,
} from "../../domain/query.ts";
import { HttpError, type HttpResponse } from "../../transport/http.ts";
import { ProviderError, type SearchContext, type SearchProvider } from "../provider.ts";
import {
	type OpenAlexWork,
	type OpenAlexWorksResponse,
	openAlexParseErrors,
	parseOpenAlexWorks,
} from "./openalex.types.ts";

export const OPENALEX_ID = "openalex";
export const DEFAULT_OPENALEX_BASE_URL = "https://api.openalex.org";
/** OpenAlex accepts at most 200 works per page. A fixed grid keeps offset arithmetic stable. */
export const OPENALEX_PAGE_SIZE = 200;

const DEFAULT_USER_AGENT = "academic-research-agent/0.1.0";

const SELECT_FIELDS = [
	"id",
	"doi",
	"title",
	"display_name",
	"publication_year",
	"publication_date",
	"primary_location",
	"best_oa_location",
	"locations",
	"open_access",
	"authorships",
	"cited_by_count",
	"referenced_works_count",
	"abstract_inverted_index",
	"topics",
	"ids",
].join(",");

export interface OpenAlexProviderOptions {
	readonly baseUrl?: string;
	readonly priority?: number;
	readonly mailto?: string;
	readonly userAgent?: string;
}

export class OpenAlexProvider implements SearchProvider {
	readonly id = OPENALEX_ID;
	readonly priority: number;
	readonly #baseUrl: string;
	readonly #mailto: string | undefined;
	readonly #userAgent: string;

	constructor(options: OpenAlexProviderOptions = {}) {
		this.priority = options.priority ?? 0;
		this.#baseUrl = (options.baseUrl ?? DEFAULT_OPENALEX_BASE_URL).replace(/\/+$/g, "");
		this.#mailto = options.mailto;
		this.#userAgent = options.userAgent ?? DEFAULT_USER_AGENT;
	}

	async search(query: SearchQuery, context: SearchContext): Promise<SearchPage> {
		const limit = clampLimit(query.limit);
		const offset = clampOffset(query.offset);
		const { url, skip } = buildWorksUrl(
			this.#baseUrl,
			this.#mailto,
			query,
			limit,
			offset,
			context.apiKey,
		);
		const headers: Record<string, string> = {
			accept: "application/json",
			"user-agent": this.#userAgent,
		};
		if (context.apiKey !== undefined) headers["x-api-key"] = context.apiKey;
		let response: HttpResponse;
		try {
			response = await context.http.get(url, {
				headers,
				...(context.signal === undefined ? {} : { signal: context.signal }),
			});
		} catch (error) {
			if (context.signal?.aborted === true) throw error;
			throw mapHttpFailure(error, context.apiKey !== undefined);
		}
		const parsed = parseResponseBody(response.body);
		const window = parsed.results.slice(skip, skip + limit);
		const papers: Paper[] = [];
		for (const item of window) {
			const paper = toPaper(item);
			if (paper !== undefined) papers.push(paper);
		}
		const total = parsed.meta?.count;
		const nextOffset =
			total !== undefined && window.length > 0 && offset + window.length < total
				? offset + window.length
				: undefined;
		return {
			papers,
			...(total === undefined ? {} : { total }),
			...(nextOffset === undefined ? {} : { nextOffset }),
		};
	}
}

function buildWorksUrl(
	baseUrl: string,
	mailto: string | undefined,
	query: SearchQuery,
	limit: number,
	offset: number,
	apiKey?: string,
): { url: string; skip: number } {
	const text = query.text.trim();
	if (text.length === 0) throw new ProviderError("invalid_query", "query.text must not be empty");
	const from = query.year?.from;
	const to = query.year?.to;
	if (from !== undefined && to !== undefined && from > to) {
		throw new ProviderError("invalid_query", "year.from must not be after year.to");
	}
	// Size the page to what this request needs, not the maximum. Deep offsets still land on
	// `offset`: page start = (page - 1) * perPage, and skip = offset % perPage.
	const perPage = Math.min(OPENALEX_PAGE_SIZE, limit + (offset % OPENALEX_PAGE_SIZE));
	const page = Math.floor(offset / perPage) + 1;
	const skip = offset % perPage;
	const url = new URL(`${baseUrl}/works`);
	url.searchParams.set("search", text);
	url.searchParams.set("per-page", String(perPage));
	url.searchParams.set("page", String(page));
	url.searchParams.set("select", SELECT_FIELDS);
	if (mailto !== undefined) url.searchParams.set("mailto", mailto);
	// OpenAlex's documented key transport is the `api_key` query parameter. The x-api-key header
	// is kept as well for proxies that translate it.
	if (apiKey !== undefined) url.searchParams.set("api_key", apiKey);
	const filters: string[] = [];
	if (from !== undefined) {
		filters.push(`from_publication_date:${Math.trunc(from)}-01-01`);
	}
	if (to !== undefined) {
		filters.push(`to_publication_date:${Math.trunc(to)}-12-31`);
	}
	if (query.openAccessOnly === true) filters.push("is_oa:true");
	if (query.minCitationCount !== undefined) {
		filters.push(`cited_by_count:>${Math.max(0, Math.trunc(query.minCitationCount))}`);
	}
	if (query.venue !== undefined && query.venue.trim().length > 0) {
		filters.push(`primary_location.source.display_name.search:${query.venue.trim()}`);
	}
	// OpenAlex has no exact fieldsOfStudy filter; the field is intentionally ignored here.
	if (filters.length > 0) url.searchParams.set("filter", filters.join(","));
	const sort = formatSort(query.sort);
	if (sort !== undefined) url.searchParams.set("sort", sort);
	return { url: url.toString(), skip };
}

function formatSort(sort: SearchSort | undefined): string | undefined {
	switch (sort) {
		case "citationCount":
			return "cited_by_count:desc";
		case "publicationDate":
			return "publication_date:desc";
		case "relevance":
		case undefined:
			return undefined;
	}
}

function parseResponseBody(body: string): OpenAlexWorksResponse {
	let json: unknown;
	try {
		json = JSON.parse(body);
	} catch {
		throw new ProviderError("protocol", "OpenAlex returned invalid JSON");
	}
	const parsed = parseOpenAlexWorks(json);
	if (parsed === undefined) {
		const details = openAlexParseErrors(json);
		throw new ProviderError(
			"protocol",
			details.length === 0
				? "OpenAlex response did not match the expected schema"
				: `OpenAlex response did not match the expected schema: ${details.join("; ")}`,
		);
	}
	return parsed;
}

function toPaper(wire: OpenAlexWork): Paper | undefined {
	const title = (wire.title ?? wire.display_name ?? "").trim();
	if (title.length === 0) return undefined;
	const doi = normalizeDoi(wire.doi ?? wire.ids?.doi ?? undefined);
	const arxivId = findArxivId(wire);
	const pubmedId = lastSegment(wire.ids?.pmid ?? undefined);
	const openAlexId = lastSegment(wire.id);
	const year = wire.publication_year ?? undefined;
	const venue = wire.primary_location?.source?.display_name ?? undefined;
	const abstract = reconstructAbstract(wire.abstract_inverted_index ?? undefined);
	const authors: PaperAuthor[] = [];
	for (const authorship of wire.authorships ?? []) {
		const author = authorship.author;
		if (author === null || author === undefined) continue;
		const name = (author.display_name ?? "").trim();
		if (name.length === 0) continue;
		authors.push({
			name,
			...(author.id === null || author.id === undefined ? {} : { authorId: author.id }),
		});
	}
	const fieldsOfStudy = uniqueDefined(
		(wire.topics ?? []).map((topic) => topic.field?.display_name ?? undefined),
	);
	const identifiers: PaperIdentifiers = {
		...(openAlexId === undefined ? {} : { openAlexId }),
		...(doi === undefined ? {} : { doi }),
		...(arxivId === undefined ? {} : { arxivId }),
		...(pubmedId === undefined ? {} : { pubmedId }),
		url: wire.primary_location?.landing_page_url ?? wire.id,
	};
	return {
		key: paperKey(identifiers, title, year),
		title,
		...(abstract === undefined ? {} : { abstract }),
		authors,
		...(year === undefined ? {} : { year }),
		...(venue === undefined || venue.trim().length === 0 ? {} : { venue: venue.trim() }),
		...(wire.publication_date === null || wire.publication_date === undefined
			? {}
			: { publicationDate: wire.publication_date }),
		identifiers,
		pdfCandidates: collectPdfCandidates(wire, arxivId),
		...(wire.cited_by_count === null || wire.cited_by_count === undefined
			? {}
			: { citationCount: wire.cited_by_count }),
		...(wire.referenced_works_count === null || wire.referenced_works_count === undefined
			? {}
			: { referenceCount: wire.referenced_works_count }),
		...(wire.open_access?.is_oa === null || wire.open_access?.is_oa === undefined
			? {}
			: { isOpenAccess: wire.open_access.is_oa }),
		fieldsOfStudy,
		provenance: [{ provider: OPENALEX_ID, rawId: openAlexId ?? wire.id }],
	};
}

/** OpenAlex reports abstracts as word -> positions; rebuild the text. */
function reconstructAbstract(
	index: Readonly<Record<string, readonly number[]>> | undefined,
): string | undefined {
	if (index === undefined) return undefined;
	const byPosition = new Map<number, string>();
	for (const [word, positions] of Object.entries(index)) {
		for (const position of positions) {
			if (Number.isInteger(position) && position >= 0) byPosition.set(position, word);
		}
	}
	if (byPosition.size === 0) return undefined;
	return [...byPosition.entries()]
		.sort((left, right) => left[0] - right[0])
		.map(([, word]) => word)
		.join(" ");
}

function findArxivId(wire: OpenAlexWork): string | undefined {
	// OpenAlex exposes the arXiv id directly; prefer it over URL sniffing.
	const fromIds = normalizeArxivId(wire.ids?.arxiv ?? undefined);
	if (fromIds !== undefined) return fromIds;
	const urls = [
		wire.primary_location?.landing_page_url,
		wire.primary_location?.pdf_url,
		wire.best_oa_location?.landing_page_url,
		wire.best_oa_location?.pdf_url,
		wire.open_access?.oa_url,
		...(wire.locations ?? []).flatMap((location) => [
			location.landing_page_url,
			location.pdf_url,
		]),
	];
	for (const url of urls) {
		if (url === null || url === undefined) continue;
		if (!url.toLowerCase().includes("arxiv.org/")) continue;
		const id = normalizeArxivId(url);
		if (id !== undefined) return id;
	}
	return undefined;
}

function collectPdfCandidates(
	wire: OpenAlexWork,
	arxivId: string | undefined,
): PdfCandidate[] {
	const candidates: PdfCandidate[] = [];
	const add = (url: string | null | undefined, license: string | null | undefined): void => {
		if (url === null || url === undefined || url.trim().length === 0) return;
		const trimmed = url.trim();
		if (candidates.some((candidate) => normalizePdfUrl(candidate.url) === normalizePdfUrl(trimmed))) {
			return;
		}
		candidates.push({
			url: trimmed,
			source: OPENALEX_ID,
			...(license === null || license === undefined || license.trim().length === 0
				? {}
				: { license: license.trim() }),
			version: "unknown",
		});
	};
	add(wire.best_oa_location?.pdf_url, wire.best_oa_location?.license);
	add(wire.primary_location?.pdf_url, wire.primary_location?.license);
	// The best location is not always the one with a PDF: e.g. a PMC record may be chosen as the
	// best OA location while the only direct PDF lives in an arXiv location.
	for (const location of wire.locations ?? []) {
		add(location.pdf_url, location.license);
	}
	if (arxivId !== undefined) {
		const url = `https://arxiv.org/pdf/${arxivId}`;
		if (!candidates.some((candidate) => normalizePdfUrl(candidate.url) === normalizePdfUrl(url))) {
			candidates.push({ url, source: "arxiv", version: "preprint" });
		}
	}
	return candidates;
}

function lastSegment(value: string | null | undefined): string | undefined {
	if (value === null || value === undefined) return undefined;
	const trimmed = value.trim();
	if (trimmed.length === 0) return undefined;
	return trimmed.split("/").filter((part) => part.length > 0).at(-1);
}

function uniqueDefined(values: readonly (string | null | undefined)[]): string[] {
	const result = new Set<string>();
	for (const value of values) {
		if (value === null || value === undefined) continue;
		const trimmed = value.trim();
		if (trimmed.length > 0) result.add(trimmed);
	}
	return [...result];
}

function mapHttpFailure(error: unknown, hasApiKey: boolean): ProviderError {
	if (error instanceof HttpError) {
		if (error.status === 429) {
			const hint = hasApiKey
				? "Check the API key's daily budget at https://openalex.org/settings/api."
				: "OpenAlex's shared daily budget is exhausted; set OPENALEX_API_KEY " +
					"(https://openalex.org/settings/api) for a separate budget.";
			return new ProviderError(
				"rate_limited",
				`OpenAlex rate limit exceeded. ${hint}`,
				error.retryAfterMs,
			);
		}
		if (error.status === 401 || error.status === 403) {
			return new ProviderError(
				"unauthorized",
				`OpenAlex rejected the request (HTTP ${error.status})`,
			);
		}
		if (error.status === 400 || error.status === 404) {
			return new ProviderError(
				"invalid_query",
				`OpenAlex rejected the query (HTTP ${error.status}): ${messageFromBody(error.body)}`,
			);
		}
		if (error.status >= 500) {
			return new ProviderError("network", `OpenAlex is unavailable (HTTP ${error.status})`);
		}
		return new ProviderError(
			"protocol",
			`Unexpected OpenAlex response (HTTP ${error.status})`,
		);
	}
	return new ProviderError("network", error instanceof Error ? error.message : String(error));
}

function messageFromBody(body: string): string {
	try {
		const parsed: unknown = JSON.parse(body);
		if (typeof parsed === "object" && parsed !== null) {
			const record = parsed as Record<string, unknown>;
			const message = record.message ?? record.error;
			if (typeof message === "string" && message.length > 0) return message;
		}
	} catch {
		// Not JSON; fall back to the raw body.
	}
	const trimmed = body.trim();
	return trimmed.length > 200 ? `${trimmed.slice(0, 200)}...` : trimmed;
}
