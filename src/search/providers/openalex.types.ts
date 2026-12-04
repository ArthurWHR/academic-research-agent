// The OpenAlex wire contract. JSON from the API is validated here once; nothing downstream sees an
// unvalidated shape.

import {
	arr,
	bool,
	compile,
	int,
	map,
	nullable,
	obj,
	opt,
	str,
	type Static,
} from "@earendil-works/pi-schema";

const OpenAlexSource = obj({ display_name: opt(nullable(str())) }, { open: true });

const OpenAlexLocation = obj(
	{
		landing_page_url: opt(nullable(str())),
		pdf_url: opt(nullable(str())),
		license: opt(nullable(str())),
		source: opt(nullable(OpenAlexSource)),
	},
	{ open: true },
);

const OpenAlexAuthor = obj(
	{
		id: opt(nullable(str())),
		display_name: opt(nullable(str())),
	},
	{ open: true },
);

const OpenAlexAuthorship = obj(
	{
		author: opt(nullable(OpenAlexAuthor)),
	},
	{ open: true },
);

const OpenAlexTopic = obj(
	{
		display_name: opt(nullable(str())),
		field: opt(nullable(OpenAlexSource)),
	},
	{ open: true },
);

const OpenAlexIds = obj(
	{
		doi: opt(nullable(str())),
		pmid: opt(nullable(str())),
		arxiv: opt(nullable(str())),
	},
	{ open: true },
);

const OpenAlexOpenAccess = obj(
	{
		is_oa: opt(nullable(bool())),
		oa_url: opt(nullable(str())),
	},
	{ open: true },
);

const OpenAlexWork = obj(
	{
		id: str(),
		doi: opt(nullable(str())),
		title: opt(nullable(str())),
		display_name: opt(nullable(str())),
		publication_year: opt(nullable(int())),
		publication_date: opt(nullable(str())),
		primary_location: opt(nullable(OpenAlexLocation)),
		best_oa_location: opt(nullable(OpenAlexLocation)),
		locations: opt(nullable(arr(OpenAlexLocation))),
		open_access: opt(nullable(OpenAlexOpenAccess)),
		authorships: opt(nullable(arr(OpenAlexAuthorship))),
		cited_by_count: opt(nullable(int())),
		referenced_works_count: opt(nullable(int())),
		abstract_inverted_index: opt(nullable(map(arr(int())))),
		topics: opt(nullable(arr(OpenAlexTopic))),
		ids: opt(nullable(OpenAlexIds)),
	},
	{ open: true },
);

const OpenAlexWorksResponse = obj(
	{
		meta: opt(
			nullable(
				obj(
					{
						count: opt(int()),
						page: opt(int()),
						per_page: opt(int()),
					},
					{ open: true },
				),
			),
		),
		results: arr(OpenAlexWork),
	},
	{ open: true },
);

export type OpenAlexWork = Static<typeof OpenAlexWork>;
export type OpenAlexWorksResponse = Static<typeof OpenAlexWorksResponse>;

const validator = compile(OpenAlexWorksResponse);

/** The typed response, or undefined when the payload does not match the contract. */
export function parseOpenAlexWorks(value: unknown): OpenAlexWorksResponse | undefined {
	return validator.check(value) ? value : undefined;
}

/** A few human-readable reasons a payload failed validation, for error messages. */
export function openAlexParseErrors(value: unknown): string[] {
	return validator
		.errors(value)
		.slice(0, 3)
		.map((error) => `${error.path === "" ? "/" : error.path}: ${error.message}`);
}
