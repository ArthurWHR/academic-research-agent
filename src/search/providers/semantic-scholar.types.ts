// The Semantic Scholar wire contract. JSON from the API is validated here once; nothing downstream
// sees an unvalidated shape.

import {
	arr,
	bool,
	compile,
	int,
	nullable,
	obj,
	opt,
	str,
	type Static,
} from "@earendil-works/pi-schema";

const SemanticScholarAuthor = obj(
	{
		authorId: opt(nullable(str())),
		name: str(),
	},
	{ open: true },
);

const SemanticScholarOpenAccessPdf = obj(
	{
		url: opt(nullable(str())),
		status: opt(nullable(str())),
		license: opt(nullable(str())),
	},
	{ open: true },
);

const SemanticScholarExternalIds = obj(
	{
		DOI: opt(nullable(str())),
		ArXiv: opt(nullable(str())),
		PubMed: opt(nullable(str())),
	},
	{ open: true },
);

const SemanticScholarPaper = obj(
	{
		paperId: str(),
		title: str(),
		abstract: opt(nullable(str())),
		authors: opt(nullable(arr(SemanticScholarAuthor))),
		year: opt(nullable(int())),
		venue: opt(nullable(str())),
		publicationDate: opt(nullable(str())),
		externalIds: opt(nullable(SemanticScholarExternalIds)),
		openAccessPdf: opt(nullable(SemanticScholarOpenAccessPdf)),
		citationCount: opt(nullable(int())),
		referenceCount: opt(nullable(int())),
		influentialCitationCount: opt(nullable(int())),
		isOpenAccess: opt(nullable(bool())),
		fieldsOfStudy: opt(nullable(arr(str()))),
		url: opt(nullable(str())),
	},
	{ open: true },
);

const SemanticScholarSearchResponse = obj(
	{
		total: opt(int()),
		offset: opt(int()),
		next: opt(nullable(int())),
		// Semantic Scholar omits `data` entirely when a query matches nothing.
		data: opt(arr(SemanticScholarPaper)),
	},
	{ open: true },
);

export type SemanticScholarAuthor = Static<typeof SemanticScholarAuthor>;
export type SemanticScholarPaper = Static<typeof SemanticScholarPaper>;
export type SemanticScholarSearchResponse = Static<typeof SemanticScholarSearchResponse>;

const validator = compile(SemanticScholarSearchResponse);

/** The typed response, or undefined when the DOI payload does not match the contract. */
export function parseSemanticScholarSearch(
	value: unknown,
): SemanticScholarSearchResponse | undefined {
	return validator.check(value) ? value : undefined;
}

/** A few human-readable reasons a payload failed validation, for error messages. */
export function semanticScholarParseErrors(value: unknown): string[] {
	return validator
		.errors(value)
		.slice(0, 3)
		.map((error) => `${error.path === "" ? "/" : error.path}: ${error.message}`);
}
