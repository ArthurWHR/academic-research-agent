// Reciprocal rank fusion: combine ranked candidate lists without having to calibrate BM25 and
// cosine scores against each other.

export function reciprocalRankFusion(
	rankings: ReadonlyArray<readonly string[]>,
	k = 60,
): Map<string, number> {
	const scores = new Map<string, number>();
	for (const ranking of rankings) {
		for (let index = 0; index < ranking.length; index += 1) {
			const id = ranking[index];
			if (id === undefined) continue;
			scores.set(id, (scores.get(id) ?? 0) + 1 / (k + index + 1));
		}
	}
	return scores;
}
