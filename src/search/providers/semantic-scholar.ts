// Semantic Scholar Graph API provider: request construction, HTTP error mapping, and wire-to-domain
// conversion. Pagination is offset based; the API caps offset well below its total count.

import { normalizeArxivId, normalizeDoi, paperKey } from "../../domain/identifiers.ts";
import type { Paper, PaperIdentifiers, PdfCandidate } from "../../domain/paper.ts";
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
	type SemanticScholarPaper,
	type SemanticScholarSearchResponse,
	parseSemanticScholarSearch,
	semanticScholarParseErrors,
} from "./semantic-scholar.types.ts";

export const SEMANTIC_SCHOLAR_ID = "semantic-scholar";
export const DEFAULT_SEMANTIC_SCHOLAR_BASE_URL = "https://api.semanticscholar.org";
export const DEFAULT_SEMANTIC_SCHOLAR_FIELDS = [
	"paperId",
	"title",
	"abstract",
	"authors",
	"year",
	"venue",
	"publicationDate",
	"externalIds",
	"openAccessPdf",
	"citationCount",
	"referenceCount",
	"influentialCitationCount",
	"isOpenAccess",
	"fieldsOfStudy",
	"url",
] as const;

const SEARCH_PATH = "/graph/v1/paper/search";
const DEFAULT_USER_AGENT = "academic-research-agent/0.1.0";

export interface SemanticScholarProviderOptions {
	readonly baseUrl?: string;
	readonly priority?: number;
	readonly fields?: readonly string[];
	readonly userAgent?: string;
}

export class SemanticScholarProvider implements SearchProvider {
	readonly id = SEMANTIC_SCHOLAR_ID;
	readonly priority: number;
	readonly #baseUrl: string;
	readonly #fields: string;
	readonly #userAgent: string;

	constructor(options: SemanticScholarProviderOptions = {}) {
		this.priority = options.priority ?? 0;
		this.#baseUrl = (options.baseUrl ?? DEFAULT_SEMANTIC_SCHOLAR_BASE_URL).replace(/\/+$/g, "");
		this.#fields = (options.fields ?? DEFAULT_SEMANTIC_SCHOLAR_FIELDS).join(",");
		this.#userAgent = options.userAgent ?? DEFAULT_USER_AGENT;
	}

	async search(query: SearchQuery, context: SearchContext): Promise<SearchPage> {
		const url = buildSearchUrl(this.#baseUrl, this.#fields, query);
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
			throw mapHttpFailure(error);
		}
		const parsed = parseResponseBody(response.body);
		const papers: Paper[] = [];
		for (const item of parsed.data ?? []) {
			const paper = toPaper(item);
			if (paper !== undefined) papers.push(paper);
		}
		return {
			papers,
			...(parsed.total === undefined ? {} : { total: parsed.total }),
			...(parsed.next === null || parsed.next === undefined
				? {}
				: { nextOffset: parsed.next }),
		};
	}
}

function buildSearchUrl(baseUrl: string, fields: string, query: SearchQuery): string {
	const text = query.text.trim();
	if (text.length === 0) throw new ProviderError("invalid_query", "query.text must not be empty");
	const from = query.year?.from;
	const to = query.year?.to;
	if (from !== undefined && to !== undefined && from > to) {
		throw new ProviderError("invalid_query", "year.from must not be after year.to");
	}
	const url = new URL(`${baseUrl}${SEARCH_PATH}`);
	url.searchParams.set("query", text);
	url.searchParams.set("limit", String(clampLimit(query.limit)));
	url.searchParams.set("offset", String(clampOffset(query.offset)));
	url.searchParams.set("fields", fields);
	if (from !== undefined || to !== undefined) {
		url.searchParams.set("year", `${from ?? ""}-${to ?? ""}`);
	}
	if (query.venue !== undefined && query.venue.trim().length > 0) {
		url.searchParams.set("venue", query.venue.trim());
	}
	if (query.fieldsOfStudy !== undefined && query.fieldsOfStudy.length > 0) {
		url.searchParams.set("fieldsOfStudy", query.fieldsOfStudy.join(","));
	}
	if (query.openAccessOnly === true) url.searchParams.set("openAccessPdf", "true");
	if (query.minCitationCount !== undefined) {
		url.searchParams.set("minCitationCount", String(Math.max(0, Math.trunc(query.minCitationCount))));
	}
	const sort = formatSort(query.sort);
	if (sort !== undefined) url.searchParams.set("sort", sort);
	return url.toString();
}

function formatSort(sort: SearchSort | undefined): string | undefined {
	switch (sort) {
		case "citationCount":
			return "citationCount:desc";
		case "publicationDate":
			return "publicationDate:desc";
		case "relevance":
		case undefined:
			return undefined;
	}
}

function parseResponseBody(body: string): SemanticScholarSearchResponse {
	let json: unknown;
	try {
		json = JSON.parse(body);
	} catch {
		throw new ProviderError("protocol", "Semantic Scholar returned invalid JSON");
	}
	const parsed = parseSemanticScholarSearch(json);
	if (parsed === undefined) {
		const details = semanticScholarParseErrors(json);
		throw new ProviderError(
			"protocol",
			details.length === 0
				? "Semantic Scholar response did not match the expected schema"
				: `Semantic Scholar response did not match the expected schema: ${details.join("; ")}`,
		);
	}
	return parsed;
}

function toPaper(wire: SemanticScholarPaper): Paper | undefined {
	const title = wire.title.trim();
	if (title.length === 0) return undefined;
	const doi = normalizeDoi(wire.externalIds?.DOI ?? undefined);
	const arxivId = normalizeArxivId(wire.externalIds?.ArXiv ?? undefined);
	const pubmedId = wire.externalIds?.PubMed ?? undefined;
	const identifiers: PaperIdentifiers = {
		semanticScholarId: wire.paperId,
		...(doi === undefined ? {} : { doi }),
		...(arxivId === undefined ? {} : { arxivId }),
		...(pubmedId === undefined || pubmedId.trim().length === 0 ? {} : { pubmedId: pubmedId.trim() }),
		...(wire.url === null || wire.url === undefined ? {} : { url: wire.url }),
	};
	const year = wire.year ?? undefined;
	const abstract = wire.abstract ?? undefined;
	const venue = wire.venue ?? undefined;
	const authors = (wire.authors ?? [])
		.map((author) => ({
			name: author.name.trim(),
			...(author.authorId ? { authorId: author.authorId } : {}),
		}))
		.filter((author) => author.name.length > 0);
	const fieldsOfStudy = (wire.fieldsOfStudy ?? []).filter((field) => field.trim().length > 0);
	return {
		key: paperKey(identifiers, title, year),
		title,
		...(abstract === undefined || abstract.trim().length === 0
			? {}
			: { abstract: abstract.trim() }),
		authors,
		...(year === undefined ? {} : { year }),
		...(venue === undefined || venue.trim().length === 0 ? {} : { venue: venue.trim() }),
		...(wire.publicationDate === null || wire.publicationDate === undefined
			? {}
			: { publicationDate: wire.publicationDate }),
		identifiers,
		pdfCandidates: collectPdfCandidates(wire, arxivId),
		...(wire.citationCount === null || wire.citationCount === undefined
			? {}
			: { citationCount: wire.citationCount }),
		...(wire.referenceCount === null || wire.referenceCount === undefined
			? {}
			: { referenceCount: wire.referenceCount }),
		...(wire.influentialCitationCount === null || wire.influentialCitationCount === undefined
			? {}
			: { influentialCitationCount: wire.influentialCitationCount }),
		...(wire.isOpenAccess === null || wire.isOpenAccess === undefined
			? {}
			: { isOpenAccess: wire.isOpenAccess }),
		fieldsOfStudy,
		provenance: [{ provider: SEMANTIC_SCHOLAR_ID, rawId: wire.paperId }],
	};
}

function collectPdfCandidates(
	wire: SemanticScholarPaper,
	arxivId: string | undefined,
): PdfCandidate[] {
	const candidates: PdfCandidate[] = [];
	const openAccessUrl = wire.openAccessPdf?.url ?? undefined;
	if (openAccessUrl !== undefined && openAccessUrl.trim().length > 0) {
		const license = wire.openAccessPdf?.license ?? undefined;
		candidates.push({
			url: openAccessUrl.trim(),
			source: SEMANTIC_SCHOLAR_ID,
			...(license === undefined || license.trim().length === 0 ? {} : { license }),
			version: "unknown",
		});
	}
	if (arxivId !== undefined) {
		const url = `https://arxiv.org/pdf/${arxivId}`;
		if (!candidates.some((candidate) => normalizePdfUrl(candidate.url) === normalizePdfUrl(url))) {
			candidates.push({ url, source: "arxiv", version: "preprint" });
		}
	}
	return candidates;
}

function mapHttpFailure(error: unknown): ProviderError {
	if (error instanceof HttpError) {
		if (error.status === 429) {
			return new ProviderError(
				"rate_limited",
				"Semantic Scholar rate limit exceeded. The key allows 1 request per second; " +
					"wait a moment and search again.",
				error.retryAfterMs,
			);
		}
		if (error.status === 401 || error.status === 403) {
			return new ProviderError(
				"unauthorized",
				`Semantic Scholar rejected the credentials (HTTP ${error.status})`,
			);
		}
		if (error.status === 400 || error.status === 404) {
			return new ProviderError(
				"invalid_query",
				`Semantic Scholar rejected the query (HTTP ${error.status}): ${messageFromBody(error.body)}`,
			);
		}
		if (error.status >= 500) {
			return new ProviderError(
				"network",
				`Semantic Scholar is unavailable (HTTP ${error.status})`,
			);
		}
		return new ProviderError(
			"protocol",
			`Unexpected Semantic Scholar response (HTTP ${error.status})`,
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
