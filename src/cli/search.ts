// CLI entry point: run one paper search and print the model-facing rendering.
//
//   npm run search -- "retrieval augmented generation" --limit 5
//   npm run search -- "graph neural networks" --year-from 2022 --open-access --sort citationCount

import { loadConfig } from "../config.ts";
import type { SearchSort } from "../domain/query.ts";
import { createSearchService } from "../search/factory.ts";
import { formatSearchOutcome } from "../tools/paper-search.ts";
import { installProxyFromEnv } from "../transport/proxy.ts";

installProxyFromEnv();

const args = process.argv.slice(2);
const words: string[] = [];
let limit: number | undefined;
let offset: number | undefined;
let yearFrom: number | undefined;
let yearTo: number | undefined;
let openAccessOnly = false;
let sort: SearchSort | undefined;

for (let index = 0; index < args.length; index++) {
	const arg = args[index];
	if (arg === undefined) continue;
	switch (arg) {
		case "--limit":
			limit = numberArg(args, ++index, "--limit");
			break;
		case "--offset":
			offset = numberArg(args, ++index, "--offset");
			break;
		case "--year-from":
			yearFrom = numberArg(args, ++index, "--year-from");
			break;
		case "--year-to":
			yearTo = numberArg(args, ++index, "--year-to");
			break;
		case "--open-access":
			openAccessOnly = true;
			break;
		case "--sort": {
			const value = args[++index];
			if (value !== "relevance" && value !== "citationCount" && value !== "publicationDate") {
				usage(`--sort must be relevance, citationCount, or publicationDate`);
			}
			sort = value;
			break;
		}
		case "--help":
			usage();
			break;
		default:
			if (arg.startsWith("--")) usage(`Unknown option: ${arg}`);
			words.push(arg);
	}
}

const text = words.join(" ").trim();
if (text.length === 0) usage();

const year =
	yearFrom === undefined && yearTo === undefined
		? undefined
		: {
				...(yearFrom === undefined ? {} : { from: yearFrom }),
				...(yearTo === undefined ? {} : { to: yearTo }),
			};
const config = loadConfig();
const service = createSearchService(config);
const outcome = await service.search({
	text,
	limit: limit ?? config.defaultLimit,
	...(offset === undefined ? {} : { offset }),
	...(year === undefined ? {} : { year }),
	...(openAccessOnly ? { openAccessOnly: true } : {}),
	...(sort === undefined ? {} : { sort }),
});
console.log(formatSearchOutcome(outcome));
if (outcome.papers.length === 0 && outcome.errors.length > 0) process.exitCode = 1;

function numberArg(values: readonly string[], index: number, name: string): number {
	const raw = values[index];
	const value = raw === undefined ? Number.NaN : Number(raw);
	if (!Number.isFinite(value)) usage(`${name} needs a number`);
	return value;
}

function usage(message?: string): never {
	if (message !== undefined) console.error(message);
	console.error(
		[
			"Usage: npm run search -- <query> [options]",
			"",
			"Options:",
			"  --limit <n>            Results to return (1-100, default 10)",
			"  --offset <n>           Zero-based result offset",
			"  --year-from <year>     Earliest publication year",
			"  --year-to <year>       Latest publication year",
			"  --open-access          Only papers with an open-access PDF",
			"  --sort <field>         relevance | citationCount | publicationDate",
		].join("\n"),
	);
	process.exit(2);
}
