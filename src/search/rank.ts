// Ordering after providers have been merged. The first version preserves provider priority; a hybrid
// ranker can replace it without touching providers or the service.

import type { Paper } from "../domain/paper.ts";
import type { SearchQuery } from "../domain/query.ts";

export interface Ranker {
	rank(papers: readonly Paper[], query: SearchQuery): Paper[];
}

export const providerOrderRanker: Ranker = {
	rank: (papers) => [...papers],
};
