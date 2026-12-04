import { describe, expect, it } from "vitest";
import { UnpdfParser } from "../src/parse/unpdf-parser.ts";
import { makeSamplePdf } from "./make-pdf.ts";

describe("UnpdfParser", () => {
	it("extracts pages, text and numbered sections", async () => {
		const data = await makeSamplePdf();
		const parsed = await new UnpdfParser().parse({ data });

		expect(parsed.pageCount).toBe(2);
		expect(parsed.pages).toHaveLength(2);
		expect(parsed.pages[0]?.text).toContain("1 Introduction");
		expect(parsed.pages[1]?.text).toContain("2 Method");
		const headings = parsed.sections.map((section) => section.heading);
		expect(headings).toContain("1 Introduction");
		expect(headings).toContain("2 Method");
		expect(parsed.sections.find((section) => section.heading === "1 Introduction")?.pageStart).toBe(
			1,
		);
		expect(parsed.sections.find((section) => section.heading === "2 Method")?.pageStart).toBe(2);
	});

	it("reports invalid PDF bytes", async () => {
		await expect(
			new UnpdfParser().parse({ data: new TextEncoder().encode("not a pdf") }),
		).rejects.toMatchObject({ code: "invalid_pdf" });
	});

	it("rejects a PDF over the page limit", async () => {
		const data = await makeSamplePdf();
		await expect(new UnpdfParser().parse({ data, maxPages: 1 })).rejects.toMatchObject({
			code: "too_many_pages",
		});
	});
});
