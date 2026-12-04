// `unpdf` adapter. It keeps one line per visual text run and uses font size plus numbered-heading
// patterns to approximate the paper's section structure. Scanned PDFs are reported, not guessed.

import { extractTextItems, getDocumentProxy, type StructuredTextItem } from "unpdf";
import type { SectionDraft } from "../domain/document.ts";
import { UNPDF_PARSER_ID, UNPDF_PARSER_VERSION } from "./constants.ts";
import {
	DEFAULT_MAX_PAGES,
	PdfParseError,
	type ParsedLine,
	type ParsedPage,
	type ParsedPdf,
	type PdfParseInput,
	type PdfParser,
} from "./parser.ts";

const KNOWN_HEADINGS = [
	"abstract",
	"introduction",
	"related work",
	"related works",
	"background",
	"method",
	"methods",
	"methodology",
	"approach",
	"experiments",
	"experimental setup",
	"experiments and results",
	"results",
	"evaluation",
	"discussion",
	"limitations",
	"conclusion",
	"conclusions",
	"references",
	"acknowledgments",
	"acknowledgements",
	"appendix",
];

const MAX_IMAGE_BYTES = 16 * 1024 * 1024;
export class UnpdfParser implements PdfParser {
	readonly id = UNPDF_PARSER_ID;
	readonly version = UNPDF_PARSER_VERSION;

	async parse(input: PdfParseInput): Promise<ParsedPdf> {
		if (input.signal?.aborted === true) {
			throw new PdfParseError("canceled", "PDF parsing was canceled");
		}
		let pdf: Awaited<ReturnType<typeof getDocumentProxy>>;
		try {
			pdf = await getDocumentProxy(input.data, { maxImageSize: MAX_IMAGE_BYTES });
		} catch (error) {
			throw mapDocumentError(error);
		}

		try {
			const maxPages = input.maxPages ?? DEFAULT_MAX_PAGES;
			if (pdf.numPages > maxPages) {
				throw new PdfParseError(
					"too_many_pages",
					`PDF has ${pdf.numPages} pages; the limit is ${maxPages}`,
				);
			}
			const extracted = await extractTextItems(pdf);
			if (input.signal?.aborted) {
				throw new PdfParseError("canceled", "PDF parsing was canceled");
			}
			const pages = extracted.items.map((items, index) =>
				buildPage(index + 1, items),
			);
			const textLength = pages.reduce((total, page) => total + page.text.length, 0);
			if (textLength < 20) {
				throw new PdfParseError(
					"no_text",
					"PDF has no extractable text; scanned PDFs need OCR, which is not supported yet",
				);
			}

			const cleaned = removeRunningFurniture(pages);
			const sections = detectSections(cleaned);
			const warnings: string[] = [];
			if (sections.length === 0) warnings.push("no_sections_detected");
			const average = textLength / Math.max(1, pages.length);
			if (average < 50) warnings.push("sparse_text");
			return {
				pageCount: pdf.numPages,
				pages: cleaned,
				sections,
				warnings,
			};
		} catch (error) {
			if (error instanceof PdfParseError) throw error;
			throw new PdfParseError(
				"parser_failure",
				error instanceof Error ? error.message : String(error),
				true,
			);
		} finally {
			await pdf.loadingTask.destroy().catch(() => {});
		}
	}
}

function buildPage(pageNumber: number, items: readonly StructuredTextItem[]): ParsedPage {
	const lines: ParsedLine[] = [];
	let parts: string[] = [];
	let fontSize = 0;
	let fontFamily: string | undefined;
	let lastXEnd: number | undefined;

	const flush = (): void => {
		const text = normalizeLine(parts.join(""));
		if (text.length > 0) {
			lines.push({
				text,
				fontSize: fontSize > 0 ? fontSize : 1,
				...(fontFamily === undefined ? {} : { fontFamily }),
			});
		}
		parts = [];
		fontSize = 0;
		fontFamily = undefined;
		lastXEnd = undefined;
	};

	for (const item of items) {
		if (item.str.length === 0) {
			if (item.hasEOL) flush();
			continue;
		}
		const size = item.fontSize > 0 ? item.fontSize : Math.max(1, item.height);
		const gap = lastXEnd === undefined ? 0 : item.x - lastXEnd;
		if (
			parts.length > 0 &&
			gap > Math.max(1, size) * 0.2 &&
			!/\s$/.test(parts.at(-1) ?? "") &&
			!/^\s/.test(item.str)
		) {
			parts.push(" ");
		}
		parts.push(item.str);
		fontSize = Math.max(fontSize, size);
		if (fontFamily === undefined && item.fontFamily.length > 0) {
			fontFamily = item.fontFamily;
		}
		lastXEnd = item.x + item.width;
		if (item.hasEOL) flush();
	}
	flush();
	return {
		pageNumber,
		text: lines.map((line) => line.text).join("\n"),
		lines,
	};
}

function normalizeLine(value: string): string {
	return value.replace(/\s+/g, " ").trim();
}

/** Drop running headers/footers: short lines repeated on most pages. */
function removeRunningFurniture(pages: readonly ParsedPage[]): ParsedPage[] {
	if (pages.length < 3) return [...pages];
	const counts = new Map<string, number>();
	for (const page of pages) {
		const seen = new Set<string>();
		for (const line of page.lines) {
			const key = line.text.toLowerCase();
			if (seen.has(key)) continue;
			seen.add(key);
			counts.set(key, (counts.get(key) ?? 0) + 1);
		}
	}
	const threshold = Math.max(3, Math.ceil(pages.length * 0.5));
	const furniture = new Set(
		[...counts.entries()]
			.filter(([text, count]) => count >= threshold && text.length <= 100)
			.map(([text]) => text),
	);
	if (furniture.size === 0) return [...pages];
	return pages.map((page) => {
		const lines = page.lines.filter((line) => !furniture.has(line.text.toLowerCase()));
		return {
			pageNumber: page.pageNumber,
			text: lines.map((line) => line.text).join("\n"),
			lines,
		};
	});
}

function detectSections(pages: readonly ParsedPage[]): SectionDraft[] {
	const bodySize = estimateBodyFontSize(pages);
	const headings: { heading: string; level: number; page: number }[] = [];
	for (const page of pages) {
		for (const line of page.lines) {
			const text = line.text.trim();
			if (!isHeading(text, line.fontSize, bodySize)) continue;
			const level = headingLevel(text, line.fontSize, bodySize);
			const previous = headings.at(-1);
			if (
				previous !== undefined &&
				previous.page === page.pageNumber &&
				previous.heading === text
			) {
				continue;
			}
			headings.push({ heading: text, level, page: page.pageNumber });
		}
	}
	return headings.map((heading, index) => ({
		heading: heading.heading,
		level: heading.level,
		pageStart: heading.page,
		pageEnd: headings[index + 1]?.page ?? pages.length,
		ordinal: index,
	}));
}

function estimateBodyFontSize(pages: readonly ParsedPage[]): number {
	const weights = new Map<number, number>();
	for (const page of pages) {
		for (const line of page.lines) {
			const key = Math.round(line.fontSize * 2) / 2;
			weights.set(key, (weights.get(key) ?? 0) + line.text.length);
		}
	}
	let best = 10;
	let bestWeight = -1;
	for (const [size, weight] of weights) {
		if (weight > bestWeight) {
			best = size;
			bestWeight = weight;
		}
	}
	return best;
}

function isHeading(text: string, fontSize: number, bodySize: number): boolean {
	if (text.length < 2 || text.length > 120) return false;
	const words = text.split(/\s+/);
	if (words.length > 12) return false;
	if (/[.,;]$/.test(text)) return false;
	if (/^(figure|fig\.|table|tab\.|algorithm)\s*\d/i.test(text)) return false;
	const digits = (text.match(/\d/g) ?? []).length;
	if (digits > text.length * 0.25) return false;
	const numbered = /^\d+(?:\.\d+)*\.?\s+\S/.test(text);
	const known = KNOWN_HEADINGS.some((heading) =>
		text.toLowerCase().replace(/[:.]$/, "") === heading,
	);
	return numbered || known || fontSize >= bodySize * 1.15;
}

function headingLevel(text: string, fontSize: number, bodySize: number): number {
	const numbered = /^(\d+(?:\.\d+)*)\.?\s+\S/.exec(text);
	if (numbered !== null) {
		return Math.min(4, (numbered[1]?.split(".").length ?? 1));
	}
	if (/^(abstract|introduction|related work|related works|background|method|methods|methodology|approach|experiments|results|evaluation|discussion|limitations|conclusion|conclusions|references|acknowledgments|acknowledgements|appendix)$/i.test(
		text.replace(/[:.]$/, ""),
	)) {
		return 1;
	}
	return fontSize >= bodySize * 1.4 ? 1 : 2;
}

function mapDocumentError(error: unknown): PdfParseError {
	const name = error instanceof Error ? error.name : "";
	const message = error instanceof Error ? error.message : String(error);
	if (name === "PasswordException" || /password|encrypted/i.test(message)) {
		return new PdfParseError("encrypted", "PDF is encrypted and cannot be parsed", false);
	}
	if (/invalid pdf|missing pdf|unexpected end/i.test(message)) {
		return new PdfParseError("invalid_pdf", message, false);
	}
	return new PdfParseError("invalid_pdf", message || "Could not open the PDF", false);
}
