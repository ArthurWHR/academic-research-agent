// Page- and section-aware chunking. A chunk never crosses a section boundary, always records the
// page range it came from, and keeps character offsets into the concatenated document text.

import { createHash } from "node:crypto";
import type { ChunkDraft } from "../domain/chunk.ts";
import type { SectionDraft } from "../domain/document.ts";
import type { ParsedPage, ParsedPdf } from "./parser.ts";

export interface ChunkOptions {
	/** Roughly 4 characters per token. */
	readonly targetChars?: number;
	readonly maxChars?: number;
	readonly overlapChars?: number;
}

const DEFAULT_TARGET_CHARS = 3_200;
const DEFAULT_MAX_CHARS = 4_800;
const DEFAULT_OVERLAP_CHARS = 400;

interface LineRef {
	readonly text: string;
	readonly pageNumber: number;
	readonly sectionPath?: string;
	readonly start: number;
	readonly end: number;
}

export function chunkDocument(
	document: ParsedPdf,
	options: ChunkOptions = {},
): ChunkDraft[] {
	const targetChars = Math.max(400, options.targetChars ?? DEFAULT_TARGET_CHARS);
	const maxChars = Math.max(targetChars, options.maxChars ?? DEFAULT_MAX_CHARS);
	const overlapChars = Math.min(
		Math.floor(targetChars / 2),
		Math.max(0, options.overlapChars ?? DEFAULT_OVERLAP_CHARS),
	);
	const sectionPaths = sectionPathsByLine(document.pages, document.sections);
	const { text, lines } = flatten(document.pages, sectionPaths);
	if (lines.length === 0) return [];

	const expanded = lines.flatMap((line) => splitLongLine(line, maxChars));
	const chunks: ChunkDraft[] = [];
	let current: LineRef[] = [];
	let currentLength = 0;
	let currentSection: string | undefined;
	let ordinal = 0;
	let lastEmittedEnd = -1;

	const emit = (refs: readonly LineRef[], sectionPath: string | undefined): void => {
		if (refs.length === 0) return;
		const first = refs[0];
		const last = refs.at(-1);
		if (first === undefined || last === undefined) return;
		const chunkText = text.slice(first.start, last.end).trim();
		if (chunkText.length === 0) return;
		chunks.push({
			ordinal,
			text: chunkText,
			tokenCount: Math.ceil(chunkText.length / 4),
			pageStart: first.pageNumber,
			pageEnd: last.pageNumber,
			...(sectionPath === undefined ? {} : { sectionPath }),
			charStart: first.start,
			charEnd: last.end,
			contentHash: sha256(chunkText),
		});
		ordinal += 1;
		lastEmittedEnd = last.end;
	};

	const takeOverlap = (
		refs: readonly LineRef[],
		sectionPath: string | undefined,
	): LineRef[] => {
		if (overlapChars === 0 || refs.length === 0) return [];
		const result: LineRef[] = [];
		let total = 0;
		for (let index = refs.length - 1; index >= 0; index -= 1) {
			const ref = refs[index];
			if (ref === undefined) continue;
			if (ref.sectionPath !== sectionPath) break;
			const length = ref.text.length + 1;
			if (result.length > 0 && total + length > overlapChars) break;
			result.unshift(ref);
			total += length;
		}
		return total >= targetChars / 2 ? [] : result;
	};

	for (const line of expanded) {
		if (current.length > 0 && line.sectionPath !== currentSection) {
			emit(current, currentSection);
			current = [];
			currentLength = 0;
			currentSection = line.sectionPath;
		}
		if (current.length === 0) currentSection = line.sectionPath;
		current.push(line);
		currentLength += line.text.length + 1;
		if (currentLength >= targetChars) {
			emit(current, currentSection);
			current = takeOverlap(current, currentSection);
			currentLength = current.reduce((total, ref) => total + ref.text.length + 1, 0);
		}
	}
	if (current.length > 0 && (current.at(-1)?.end ?? 0) > lastEmittedEnd) {
		emit(current, currentSection);
	}
	return chunks;
}

function flatten(
	pages: readonly ParsedPage[],
	sectionPaths: ReadonlyMap<number, readonly (string | undefined)[]>,
): { text: string; lines: LineRef[] } {
	let text = "";
	const lines: LineRef[] = [];
	for (const page of pages) {
		const pageSections = sectionPaths.get(page.pageNumber) ?? [];
		for (const [index, line] of page.lines.entries()) {
			const value = line.text.trim();
			if (value.length === 0) continue;
			const sectionPath = pageSections[index];
			const start = text.length;
			text += value;
			const end = text.length;
			lines.push({ text: value, pageNumber: page.pageNumber, sectionPath, start, end });
			text += "\n";
		}
	}
	return { text, lines };
}

function splitLongLine(line: LineRef, maxChars: number): LineRef[] {
	if (line.text.length <= maxChars) return [line];
	const pieces: LineRef[] = [];
	let offset = 0;
	while (offset < line.text.length) {
		let end = Math.min(line.text.length, offset + maxChars);
		if (end < line.text.length) {
			const window = line.text.slice(offset, end);
			const sentence = window.lastIndexOf(". ");
			const space = window.lastIndexOf(" ");
			const split = sentence > window.length * 0.5 ? sentence + 2 : space;
			if (split > window.length * 0.5) end = offset + split;
		}
		const value = line.text.slice(offset, end).trim();
		if (value.length > 0) {
			pieces.push({
				text: value,
				pageNumber: line.pageNumber,
				...(line.sectionPath === undefined ? {} : { sectionPath: line.sectionPath }),
				start: line.start + offset,
				end: line.start + end,
			});
		}
		offset = end;
	}
	return pieces;
}

/**
 * Assign a section path to each line. Sections are page-anchored, so a heading found on the page
 * takes effect at that line; headings the parser placed on a page but whose text is not present
 * take effect at the start of the page.
 */
function sectionPathsByLine(
	pages: readonly ParsedPage[],
	sections: readonly SectionDraft[],
): Map<number, (string | undefined)[]> {
	const byPage = new Map<number, SectionDraft[]>();
	for (const section of sections) {
		const list = byPage.get(section.pageStart) ?? [];
		list.push(section);
		byPage.set(section.pageStart, list);
	}
	const stack: SectionDraft[] = [];
	const result = new Map<number, (string | undefined)[]>();

	for (const page of pages) {
		while (stack.length > 0 && (stack.at(-1)?.pageEnd ?? 0) < page.pageNumber) {
			stack.pop();
		}
		const pending = [...(byPage.get(page.pageNumber) ?? [])].sort(
			(left, right) => left.ordinal - right.ordinal,
		);
		const normalizedLines = page.lines.map((line) => normalizeHeading(line.text));
		const found = new Set<SectionDraft>();
		for (const section of pending) {
			const heading = normalizeHeading(section.heading);
			if (normalizedLines.includes(heading)) found.add(section);
			else applySection(stack, section);
		}
		const remaining = pending.filter((section) => found.has(section));
		const paths: (string | undefined)[] = [];
		let pendingIndex = 0;
		for (const [lineIndex, line] of page.lines.entries()) {
			const normalized = normalizedLines[lineIndex] ?? normalizeHeading(line.text);
			while (
				pendingIndex < remaining.length &&
				normalized === normalizeHeading(remaining[pendingIndex]?.heading ?? "")
			) {
				const section = remaining[pendingIndex];
				if (section !== undefined) applySection(stack, section);
				pendingIndex += 1;
			}
			paths.push(pathOf(stack));
		}
		result.set(page.pageNumber, paths);
	}
	return result;
}

function applySection(stack: SectionDraft[], section: SectionDraft): void {
	while (stack.length > 0 && (stack.at(-1)?.level ?? 0) >= section.level) {
		stack.pop();
	}
	stack.push(section);
}

function pathOf(stack: readonly SectionDraft[]): string | undefined {
	const path = stack.map((section) => section.heading.trim()).filter(Boolean).join(" > ");
	return path.length === 0 ? undefined : path;
}

function normalizeHeading(value: string): string {
	return value.replace(/\s+/g, " ").trim().toLowerCase().replace(/[:.]$/, "");
}

function sha256(value: string): string {
	return createHash("sha256").update(value).digest("hex");
}
