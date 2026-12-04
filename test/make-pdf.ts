// Generates a small born-digital PDF for parser tests. Keeping it synthetic avoids committing a
// binary fixture and lets tests control headings and page breaks.

import { PDFDocument, StandardFonts } from "pdf-lib";

export async function makeSamplePdf(): Promise<Uint8Array> {
	const document = await PDFDocument.create();
	const body = await document.embedFont(StandardFonts.Helvetica);
	const bold = await document.embedFont(StandardFonts.HelveticaBold);

	const first = document.addPage([612, 792]);
	first.drawText("A Sample Paper About Retrieval", {
		x: 72,
		y: 730,
		size: 20,
		font: bold,
	});
	first.drawText("1 Introduction", { x: 72, y: 680, size: 14, font: bold });
	const introduction = [
		"Retrieval augmented generation combines a retriever with a language model.",
		"This paper evaluates three retrieval strategies on a small benchmark.",
		"We compare dense, sparse, and hybrid retrieval.",
	];
	let y = 650;
	for (const line of introduction) {
		first.drawText(line, { x: 72, y, size: 11, font: body });
		y -= 16;
	}

	const second = document.addPage([612, 792]);
	second.drawText("2 Method", { x: 72, y: 720, size: 14, font: bold });
	second.drawText("Our method retrieves passages and reranks them before generation.", {
		x: 72,
		y: 690,
		size: 11,
		font: body,
	});
	second.drawText("2.1 Retrieval", { x: 72, y: 660, size: 12, font: bold });
	second.drawText("We use a dense retriever with a cross encoder reranker.", {
		x: 72,
		y: 630,
		size: 11,
		font: body,
	});

	return await document.save();
}
