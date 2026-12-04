// Turn free text into a safe FTS5 MATCH expression. Quoting each term means punctuation and
// operators in a user query can never change the query structure.

const MAX_TERMS = 12;

export function buildFtsMatch(text: string, maxTerms = MAX_TERMS): string | undefined {
	const terms = text.match(/[\p{L}\p{N}]+/gu) ?? [];
	const seen = new Set<string>();
	const selected: string[] = [];
	for (const term of terms) {
		const key = term.toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		selected.push(term);
		if (selected.length >= maxTerms) break;
	}
	if (selected.length === 0) return undefined;
	return selected.map((term) => `"${term.replaceAll('"', '""')}"`).join(" OR ");
}
