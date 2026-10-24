import { BookMetadata, Annotation } from "./lua-parser";
import { KOReaderHighlightsSettings } from "./settings";

/**
 * Generate a fresh note for a book that doesn't exist yet.
 */
export function generateNewBookNote(
	book: BookMetadata,
	settings: KOReaderHighlightsSettings
): string {
	const frontmatter = generateFrontmatter(book, settings);
	const body = generateBody(book);
	return frontmatter + body;
}

/**
 * Update an existing note: preserve its frontmatter, replace only the body.
 * Always embeds the cover image at the top of the body if `cover` is in frontmatter.
 */
export function updateBookNote(
	existingContent: string,
	book: BookMetadata
): string {
	const closingIndex = existingContent.indexOf("\n---", 3);
	if (!existingContent.startsWith("---") || closingIndex === -1) {
		// No valid frontmatter — can't preserve, return body only
		return existingContent;
	}

	// Keep everything up to and including the closing ---
	let frontmatter = existingContent.slice(0, closingIndex + 4);
	frontmatter = updateFrontmatterStatus(frontmatter, book.status);
	const body = generateBody(book, frontmatter);
	return frontmatter + "\n" + body;
}

function generateFrontmatter(
	book: BookMetadata,
	settings: KOReaderHighlightsSettings
): string {
	const parts: string[] = [];

	parts.push("---");
	parts.push('type: "[[Book]]"');
	parts.push("aliases:");
	parts.push(`  - "${book.title}"`);
	parts.push(`  - "\\"${book.title}\\" by ${book.authors}"`);
	parts.push("tags:");
	parts.push("  - resource");
	parts.push("  - highlights");
	parts.push("author:");
	parts.push(`  - "[[${book.authors}]]"`);
	parts.push(`source: ${settings.source}`);
	if (book.startDate) {
		parts.push(`start_date: ${book.startDate}`);
	}
	if (book.endDate) {
		parts.push(`end_date: ${book.endDate}`);
	}
	parts.push(`progress: ${parseFloat(book.percentFinished.toFixed(4))}`);
	parts.push("goodreads_id:");
	parts.push("cover:");
	const readingStatus = mapKoreaderStatus(book.status);
	if (readingStatus) {
		parts.push(`reading_status: ${readingStatus}`);
	}
	parts.push("---");

	return parts.join("\n") + "\n";
}

/**
 * Check whether a note's frontmatter contains a specific reading_status value.
 */
export function hasReadingStatus(content: string, status: string): boolean {
	if (!content.startsWith("---")) return false;
	const closingIndex = content.indexOf("\n---", 3);
	if (closingIndex === -1) return false;
	const frontmatter = content.slice(0, closingIndex);
	const match = frontmatter.match(/^reading_status:\s*(.+)$/m);
	return match?.[1]?.trim() === status;
}

const KOREADER_STATUS_MAP: Record<string, string> = {
	complete: "read",
	reading: "reading",
};

function mapKoreaderStatus(status: string): string | undefined {
	return KOREADER_STATUS_MAP[status];
}

function updateFrontmatterStatus(frontmatter: string, koreaderStatus: string): string {
	const readingStatus = mapKoreaderStatus(koreaderStatus);
	if (!readingStatus) return frontmatter;

	const statusLine = `reading_status: ${readingStatus}`;
	if (frontmatter.match(/^reading_status:.*$/m)) {
		return frontmatter.replace(/^reading_status:.*$/m, statusLine);
	}
	// Insert before the closing ---
	return frontmatter.replace(/\n---$/, `\n${statusLine}\n---`);
}

function generateBody(book: BookMetadata, frontmatter?: string): string {
	const parts: string[] = [];

	// Embed cover image if present in frontmatter
	const coverUrl = extractCoverFromFrontmatter(frontmatter ?? "");
	if (coverUrl) {
		parts.push(`![cover](${coverUrl})`);
		parts.push("");
	}

	// Generate block IDs: date + 6-digit counter per date
	const dateCounter: Record<string, number> = {};
	const blockIds: string[] = [];
	for (const annotation of book.annotations) {
		const datePart = annotation.datetime
			? annotation.datetime.split(" ")[0] ?? "undated"
			: "undated";
		dateCounter[datePart] = (dateCounter[datePart] ?? 0) + 1;
		const counter = String(dateCounter[datePart]).padStart(6, "0");
		blockIds.push(`${datePart}-${counter}`);
	}

	const chapters = groupByChapter(book.annotations);
	const chapterNames = Object.keys(chapters);
	const hasNamedChapters = chapterNames.some((name) => name !== "");

	let annotationIndex = 0;
	let isFirstChapter = true;

	for (const chapterName of chapterNames) {
		const chapterAnnotations = chapters[chapterName] ?? [];

		if (hasNamedChapters && chapterName) {
			if (isFirstChapter) {
				parts.push("");
				parts.push(`### ${chapterName}`);
			} else {
				// Previous highlight already ended with ---, use it as separator
				parts.push(`### ${chapterName}`);
			}
			isFirstChapter = false;
		}

		for (const annotation of chapterAnnotations) {
			const blockId = blockIds[annotationIndex] ?? "unknown";
			annotationIndex++;

			parts.push("");
			if (annotation.datetime) {
				const date = annotation.datetime.split(" ")[0] ?? "";
				const dateTime = annotation.datetime.slice(0, 16);
				parts.push(`Added on [[${date}|${dateTime}]]:`);
				parts.push("");
			}

			const cleanedText = cleanHighlightText(annotation.text);
			const lines = cleanedText.split("\n");
			for (const line of lines) {
				const trimmed = line.trim();
				parts.push(trimmed ? `> ${trimmed}` : ">");
			}

			// Block ID outside the quote block
			parts.push(`^${blockId}`);

			parts.push("");
			parts.push("---");
		}
	}

	return parts.join("\n");
}

/**
 * Convert tab/space paragraph separators into proper line breaks.
 * Kobo uses \t\t sequences as paragraph separators in highlight text.
 */
function cleanHighlightText(text: string): string {
	// Replace tab sequences used as paragraph separators
	let cleaned = text.replace(/[\t ]*\t\t[\t ]*/g, "\n");
	// Clean up whitespace per line
	const lines = cleaned.split("\n").map((l) => l.trim());
	return lines.join("\n");
}

function groupByChapter(
	annotations: Annotation[]
): Record<string, Annotation[]> {
	const groups: Record<string, Annotation[]> = {};

	for (const annotation of annotations) {
		const chapter = annotation.chapter || "";
		if (!groups[chapter]) {
			groups[chapter] = [];
		}
		groups[chapter].push(annotation);
	}

	return groups;
}

function extractCoverFromFrontmatter(frontmatter: string): string | null {
	const match = frontmatter.match(/^cover:\s*(.+)$/m);
	if (!match?.[1]) return null;
	const value = match[1].trim();
	return value || null;
}

/**
 * Derives a safe filename for the book note.
 * Uses the book title, sanitized for filesystem use.
 */
export function bookNoteFilename(book: BookMetadata): string {
	return book.title
		.replace(/[\\/:*?"<>|]/g, "")
		.replace(/\s+/g, " ")
		.trim();
}
