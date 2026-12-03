// The only Pi-facing part of search: an AgentTool that turns validated arguments into a SearchQuery,
// calls the service, and formats a bounded, model-readable result.

import type { AgentTool } from "@earendil-works/pi-agent-core";
import type { JsonValue } from "@earendil-works/pi-ai";
import { bool, int, obj, oneOf, opt, str, type Static } from "@earendil-works/pi-schema";
import type { Paper } from "../domain/paper.ts";
import type { SearchQuery } from "../domain/query.ts";
import type { SearchError } from "../search/provider.ts";
import type { PaperSearcher, SearchOutcome } from "../search/service.ts";

export const PAPER_SEARCH_TOOL_NAME = "paper_search";

export const PaperSearchParameters = obj({
	query: str({
		minLength: 1,
		maxLength: 500,
		description: "Title, authors, topic, or keywords to search for.",
	}),
	limit: opt(
		int({
			minimum: 1,
			maximum: 100,
			description: "Results to return. Defaults to 10.",
		}),
	),
	yearFrom: opt(int({ minimum: 1900, maximum: 2100, description: "Earliest publication year." })),
	yearTo: opt(int({ minimum: 1900, maximum: 2100, description: "Latest publication year." })),
	openAccessOnly: opt(bool({ description: "Only papers with an open-access PDF." })),
	sort: opt(
		oneOf(["relevance", "citationCount", "publicationDate"] as const, {
			description: "Result order. Defaults to relevance.",
		}),
	),
});

export type PaperSearchParams = Static<typeof PaperSearchParameters>;

export interface PaperSearchDetails {
	readonly count: number;
	readonly errors: readonly SearchError[];
	readonly nextOffset?: number;
}

export function createPaperSearchTool(
	searcher: PaperSearcher,
): AgentTool<typeof PaperSearchParameters, PaperSearchDetails> {
	return {
		name: PAPER_SEARCH_TOOL_NAME,
		label: "Paper Search",
		description:
			"Search academic papers by title, authors, topic, or keywords. Returns titles, authors, year, " +
			"venue, citation count, identifiers, and candidate PDF URLs. Use it before answering questions " +
			"that need literature. Never claim a paper exists unless it appears in the results. This tool " +
			"only searches; it does not download PDFs.",
		parameters: PaperSearchParameters,
		execute: async (_toolCallId, params, signal) => {
			const query = toQuery(params);
			let outcome: SearchOutcome;
			try {
				outcome = await searcher.search(query, signal === undefined ? undefined : { signal });
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				const details: PaperSearchDetails = {
					count: 0,
					errors: [{ kind: "protocol", provider: "search-service", message }],
				};
				return {
					content: [{ type: "text", text: `Paper search failed: ${message}` }],
					details,
					isError: true,
				};
			}
			const details: PaperSearchDetails = {
				count: outcome.papers.length,
				errors: outcome.errors,
				...(outcome.nextOffset === undefined ? {} : { nextOffset: outcome.nextOffset }),
			};
			return {
				content: [{ type: "text", text: formatSearchOutcome(outcome) }],
				details,
				structuredContent: toStructuredContent(outcome),
				...(outcome.errors.length > 0 && outcome.papers.length === 0 ? { isError: true } : {}),
			};
		},
	};
}

function toQuery(params: PaperSearchParams): SearchQuery {
	const year =
		params.yearFrom === undefined && params.yearTo === undefined
			? undefined
			: {
					...(params.yearFrom === undefined ? {} : { from: params.yearFrom }),
					...(params.yearTo === undefined ? {} : { to: params.yearTo }),
				};
	return {
		text: params.query,
		...(params.limit === undefined ? {} : { limit: params.limit }),
		...(year === undefined ? {} : { year }),
		...(params.openAccessOnly === undefined ? {} : { openAccessOnly: params.openAccessOnly }),
		...(params.sort === undefined ? {} : { sort: params.sort }),
	};
}

/** A compact, bounded model-facing rendering. PDF URLs are listed but never fetched. */
export function formatSearchOutcome(outcome: SearchOutcome): string {
	const lines: string[] = [];
	if (outcome.papers.length === 0) lines.push("No papers found.");
	else lines.push(...outcome.papers.map((paper, index) => formatPaper(paper, index + 1)));
	if (outcome.errors.length > 0) {
		if (lines.length > 0) lines.push("");
		lines.push("Search errors:", formatErrors(outcome.errors));
	}
	if (outcome.nextOffset !== undefined) {
		if (lines.length > 0) lines.push("");
		lines.push(`More results are available with offset ${outcome.nextOffset}.`);
	}
	return lines.join("\n");
}

function formatPaper(paper: Paper, position: number): string {
	const authors =
		paper.authors.length === 0
			? "unknown authors"
			: `${paper.authors
					.slice(0, 6)
					.map((author) => author.name)
					.join(", ")}${paper.authors.length > 6 ? ", et al." : ""}`;
	const year = paper.year === undefined ? "n.d." : String(paper.year);
	const venue = paper.venue === undefined ? "" : ` - ${paper.venue}`;
	const citations = paper.citationCount === undefined ? "unknown" : String(paper.citationCount);
	const openAccess =
		paper.isOpenAccess === true ? "yes" : paper.isOpenAccess === false ? "no" : "unknown";
	const pdf =
		paper.pdfCandidates.length === 0
			? "none"
			: paper.pdfCandidates.map((candidate) => `${candidate.url} (${candidate.source})`).join(", ");
	const identifiers: string[] = [];
	if (paper.identifiers.doi !== undefined) identifiers.push(`DOI ${paper.identifiers.doi}`);
	if (paper.identifiers.arxivId !== undefined) identifiers.push(`arXiv ${paper.identifiers.arxivId}`);
	const abstract = paper.abstract === undefined ? "" : `\n   Abstract: ${truncate(paper.abstract, 280)}`;
	return [
		`${position}. ${paper.title}`,
		`   Authors: ${authors}`,
		`   ${year}${venue} | citations ${citations} | open access ${openAccess}`,
		`   PDF: ${pdf}`,
		...(identifiers.length === 0 ? [] : [`   ${identifiers.join(" | ")}`]),
		`   Key: ${paper.key}`,
		...(abstract.length === 0 ? [] : [abstract]),
	].join("\n");
}

function formatErrors(errors: readonly SearchError[]): string {
	return errors
		.map(
			(error) =>
				`- ${error.provider} (${error.kind}): ${error.message}${
					error.retryAfterMs === undefined ? "" : ` (retry after ${error.retryAfterMs} ms)`
				}`,
		)
		.join("\n");
}

function toStructuredContent(outcome: SearchOutcome): JsonValue {
	return {
		papers: outcome.papers.map((paper) => ({
			key: paper.key,
			title: paper.title,
			authors: paper.authors.map((author) => author.name),
			year: paper.year ?? null,
			venue: paper.venue ?? null,
			doi: paper.identifiers.doi ?? null,
			arxivId: paper.identifiers.arxivId ?? null,
			openAlexId: paper.identifiers.openAlexId ?? null,
			url: paper.identifiers.url ?? null,
			citationCount: paper.citationCount ?? null,
			isOpenAccess: paper.isOpenAccess ?? null,
			pdfUrls: paper.pdfCandidates.map((candidate) => candidate.url),
		})),
		nextOffset: outcome.nextOffset ?? null,
		errors: outcome.errors.map((error) => ({
			kind: error.kind,
			provider: error.provider,
			message: error.message,
			retryAfterMs: error.retryAfterMs ?? null,
		})),
	};
}

function truncate(value: string, max: number): string {
	return value.length <= max ? value : `${value.slice(0, max - 3)}...`;
}
