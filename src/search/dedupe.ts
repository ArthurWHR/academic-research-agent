// Merging records that describe the same paper. Records are grouped by strong identifiers (DOI,
// arXiv id, Semantic Scholar id, PubMed id). A record with none of those may match another such
// record by a long normalized title plus year. The earliest record is primary.

import { paperKey, paperStrongKeys, paperTitleKey } from "../domain/identifiers.ts";
import type { Paper, PaperIdentifiers, PdfCandidate } from "../domain/paper.ts";

export function dedupePapers(papers: readonly Paper[]): Paper[] {
	const parent = papers.map((_, index) => index);
	const find = (index: number): number => {
		let root = index;
		while (parent[root] !== root) root = parent[root];
		let current = index;
		while (current !== root) {
			const next = parent[current];
			parent[current] = root;
			current = next;
		}
		return root;
	};
	const union = (left: number, right: number): void => {
		const leftRoot = find(left);
		const rightRoot = find(right);
		if (leftRoot === rightRoot) return;
		// Keep the smallest index as the root so group order follows first appearance.
		if (leftRoot < rightRoot) parent[rightRoot] = leftRoot;
		else parent[leftRoot] = rightRoot;
	};
	const strongKeyToIndex = new Map<string, number>();
	const titleKeyToIndex = new Map<string, number>();
	for (const [index, paper] of papers.entries()) {
		const strongKeys = paperStrongKeys(paper);
		for (const key of strongKeys) {
			const existing = strongKeyToIndex.get(key);
			if (existing === undefined) strongKeyToIndex.set(key, index);
			else union(index, existing);
		}
		// Title matching is a fallback for records with no strong identifier. Applying it to
		// identified records would merge different papers that happen to share a title.
		if (strongKeys.length > 0) continue;
		const titleKey = paperTitleKey(paper);
		if (titleKey === undefined) continue;
		const existing = titleKeyToIndex.get(titleKey);
		if (existing === undefined) titleKeyToIndex.set(titleKey, index);
		else union(index, existing);
	}
	const groups = new Map<number, Paper[]>();
	for (const [index, paper] of papers.entries()) {
		const root = find(index);
		const group = groups.get(root);
		if (group === undefined) groups.set(root, [paper]);
		else group.push(paper);
	}
	return [...groups.values()].map(mergePapers);
}

function mergePapers(papers: readonly Paper[]): Paper {
	const primary = papers.at(0);
	if (primary === undefined) throw new Error("mergePapers requires at least one paper");
	const rest = papers.slice(1);
	const pick = <T>(getter: (paper: Paper) => T | undefined): T | undefined => {
		const first = getter(primary);
		if (first !== undefined) return first;
		for (const paper of rest) {
			const value = getter(paper);
			if (value !== undefined) return value;
		}
		return undefined;
	};
	const title = pick((paper) => paper.title) ?? primary.title;
	const abstract = pick((paper) => paper.abstract);
	const year = pick((paper) => paper.year);
	const venue = pick((paper) => paper.venue);
	const publicationDate = pick((paper) => paper.publicationDate);
	const authors = firstNonEmpty(papers, (paper) => paper.authors);
	const identifiers = mergeIdentifiers(papers);
	const pdfCandidates = mergePdfCandidates(papers);
	const fieldsOfStudy = unique(papers.flatMap((paper) => paper.fieldsOfStudy));
	const provenance = uniqueBy(
		papers.flatMap((paper) => paper.provenance),
		(entry) => `${entry.provider}:${entry.rawId}`,
	);
	const citationCount = maxDefined(papers.map((paper) => paper.citationCount));
	const referenceCount = maxDefined(papers.map((paper) => paper.referenceCount));
	const influentialCitationCount = maxDefined(
		papers.map((paper) => paper.influentialCitationCount),
	);
	const isOpenAccess = papers.some((paper) => paper.isOpenAccess === true)
		? true
		: papers.some((paper) => paper.isOpenAccess === false)
			? false
			: undefined;
	return {
		key: paperKey(identifiers, title, year),
		title,
		...(abstract === undefined ? {} : { abstract }),
		authors,
		...(year === undefined ? {} : { year }),
		...(venue === undefined ? {} : { venue }),
		...(publicationDate === undefined ? {} : { publicationDate }),
		identifiers,
		pdfCandidates,
		...(citationCount === undefined ? {} : { citationCount }),
		...(referenceCount === undefined ? {} : { referenceCount }),
		...(influentialCitationCount === undefined ? {} : { influentialCitationCount }),
		...(isOpenAccess === undefined ? {} : { isOpenAccess }),
		fieldsOfStudy,
		provenance,
	};
}

function mergeIdentifiers(papers: readonly Paper[]): PaperIdentifiers {
	const doi = firstDefined(papers.map((paper) => paper.identifiers.doi));
	const arxivId = firstDefined(papers.map((paper) => paper.identifiers.arxivId));
	const semanticScholarId = firstDefined(
		papers.map((paper) => paper.identifiers.semanticScholarId),
	);
	const openAlexId = firstDefined(papers.map((paper) => paper.identifiers.openAlexId));
	const pubmedId = firstDefined(papers.map((paper) => paper.identifiers.pubmedId));
	const url = firstDefined(papers.map((paper) => paper.identifiers.url));
	return {
		...(doi === undefined ? {} : { doi }),
		...(arxivId === undefined ? {} : { arxivId }),
		...(semanticScholarId === undefined ? {} : { semanticScholarId }),
		...(openAlexId === undefined ? {} : { openAlexId }),
		...(pubmedId === undefined ? {} : { pubmedId }),
		...(url === undefined ? {} : { url }),
	};
}

function mergePdfCandidates(papers: readonly Paper[]): PdfCandidate[] {
	const byUrl = new Map<string, PdfCandidate>();
	for (const paper of papers) {
		for (const candidate of paper.pdfCandidates) {
			if (!byUrl.has(candidate.url)) byUrl.set(candidate.url, candidate);
		}
	}
	return [...byUrl.values()];
}

function firstDefined<T>(values: readonly (T | undefined)[]): T | undefined {
	for (const value of values) if (value !== undefined) return value;
	return undefined;
}

function firstNonEmpty<T>(papers: readonly Paper[], getter: (paper: Paper) => readonly T[]): readonly T[] {
	for (const paper of papers) {
		const values = getter(paper);
		if (values.length > 0) return values;
	}
	return [];
}

function maxDefined(values: readonly (number | undefined)[]): number | undefined {
	let result: number | undefined;
	for (const value of values) {
		if (value === undefined) continue;
		result = result === undefined ? value : Math.max(result, value);
	}
	return result;
}

function unique<T>(values: readonly T[]): T[] {
	return [...new Set(values)];
}

function uniqueBy<T>(values: readonly T[], keyOf: (value: T) => string): T[] {
	const seen = new Set<string>();
	const result: T[] = [];
	for (const value of values) {
		const key = keyOf(value);
		if (seen.has(key)) continue;
		seen.add(key);
		result.push(value);
	}
	return result;
}
