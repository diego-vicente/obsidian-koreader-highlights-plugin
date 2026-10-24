/**
 * Minimal parser for KOReader metadata.epub.lua files.
 * These files contain Lua table literals like:
 *   return { ["key"] = "value", ["nested"] = { [1] = { ... } } }
 *
 * This parser handles the subset of Lua used by KOReader metadata:
 * - String keys (["key"] = value)
 * - Numeric keys ([1] = value)
 * - String values (double-quoted, with backslash escapes)
 * - Numeric values (integers and floats)
 * - Boolean values (true/false)
 * - Nested tables
 * - Lua comments (-- ...)
 */

type LuaValue = string | number | boolean | LuaTable;
type LuaTable = { [key: string]: LuaValue };

class LuaParser {
	private input: string;
	private pos: number;

	constructor(input: string) {
		this.input = input;
		this.pos = 0;
	}

	parse(): LuaTable {
		this.skipWhitespaceAndComments();
		// Skip optional "return" keyword
		if (this.input.startsWith("return", this.pos)) {
			this.pos += 6;
			this.skipWhitespaceAndComments();
		}
		return this.parseTable();
	}

	private parseTable(): LuaTable {
		this.expect("{");
		this.skipWhitespaceAndComments();

		const result: LuaTable = {};

		while (this.pos < this.input.length && this.peek() !== "}") {
			this.skipWhitespaceAndComments();
			if (this.peek() === "}") break;

			// Parse key: [<key>] = value or ["key"] = value
			this.expect("[");
			const key = this.parseValue();
			this.expect("]");
			this.skipWhitespaceAndComments();
			this.expect("=");
			this.skipWhitespaceAndComments();

			const value = this.parseValue();
			const keyStr = String(key);
			result[keyStr] = value;

			this.skipWhitespaceAndComments();
			if (this.peek() === ",") {
				this.pos++;
				this.skipWhitespaceAndComments();
			}
		}

		this.expect("}");
		return result;
	}

	private parseValue(): LuaValue {
		this.skipWhitespaceAndComments();
		const ch = this.peek();

		if (ch === "{") {
			return this.parseTable();
		} else if (ch === '"') {
			return this.parseString();
		} else if (ch === "t" && this.input.startsWith("true", this.pos)) {
			this.pos += 4;
			return true;
		} else if (ch === "f" && this.input.startsWith("false", this.pos)) {
			this.pos += 5;
			return false;
		} else if (ch === "n" && this.input.startsWith("nil", this.pos)) {
			this.pos += 3;
			return "";
		} else {
			return this.parseNumber();
		}
	}

	private parseString(): string {
		this.expect('"');
		let result = "";
		while (this.pos < this.input.length && this.peek() !== '"') {
			if (this.peek() === "\\") {
				this.pos++;
				const escaped = this.input[this.pos] ?? "";
				this.pos++;
				switch (escaped) {
					case "n": result += "\n"; break;
					case "t": result += "\t"; break;
					case "\\": result += "\\"; break;
					case '"': result += '"'; break;
					case "\n": result += "\n"; break;
					default: result += escaped; break;
				}
			} else {
				result += this.input[this.pos];
				this.pos++;
			}
		}
		this.expect('"');
		return result;
	}

	private parseNumber(): number {
		const start = this.pos;
		if (this.peek() === "-") this.pos++;
		while (this.pos < this.input.length && /[0-9.]/.test(this.input[this.pos] ?? "")) {
			this.pos++;
		}
		return Number(this.input.slice(start, this.pos));
	}

	private skipWhitespaceAndComments(): void {
		while (this.pos < this.input.length) {
			const ch = this.input[this.pos] ?? "";
			if (/\s/.test(ch)) {
				this.pos++;
			} else if (ch === "-" && this.input[this.pos + 1] === "-") {
				// Skip line comment
				while (this.pos < this.input.length && this.input[this.pos] !== "\n") {
					this.pos++;
				}
			} else {
				break;
			}
		}
	}

	private peek(): string {
		return this.input[this.pos] ?? "";
	}

	private expect(ch: string): void {
		if (this.input[this.pos] !== ch) {
			const context = this.input.slice(
				Math.max(0, this.pos - 20),
				this.pos + 20
			);
			throw new Error(
				`Expected '${ch}' at position ${this.pos}, got '${this.input[this.pos]}'. Context: ...${context}...`
			);
		}
		this.pos++;
	}
}

export function parseLuaTable(input: string): LuaTable {
	const parser = new LuaParser(input);
	return parser.parse();
}

export interface Annotation {
	chapter: string;
	text: string;
	datetime: string;
	pageno: number;
	color: string;
}

export interface BookMetadata {
	title: string;
	authors: string;
	annotations: Annotation[];
	percentFinished: number;
	status: string;
	language: string;
	identifiers: string;
	totalPages: number;
	startDate: string;
	endDate: string;
}

export function extractBookMetadata(luaTable: LuaTable): BookMetadata {
	const docProps = luaTable["doc_props"] as LuaTable | undefined;
	const title = (docProps?.["title"] as string) || "Unknown Title";
	const authors = (docProps?.["authors"] as string) || "Unknown Author";
	const language = (docProps?.["language"] as string) || "";
	const identifiers = (docProps?.["identifiers"] as string) || "";

	const percentFinished = (luaTable["percent_finished"] as number) || 0;
	const totalPages = (luaTable["doc_pages"] as number) || 0;

	const summary = luaTable["summary"] as LuaTable | undefined;
	const status = (summary?.["status"] as string) || "";

	const annotationsTable = luaTable["annotations"] as LuaTable | undefined;
	const annotations: Annotation[] = [];

	if (annotationsTable) {
		const keys = Object.keys(annotationsTable)
			.filter((k) => !isNaN(Number(k)))
			.sort((a, b) => Number(a) - Number(b));

		for (const key of keys) {
			const entry = annotationsTable[key] as LuaTable;
			if (!entry || !entry["text"]) continue;

			annotations.push({
				chapter: (entry["chapter"] as string) || "",
				text: (entry["text"] as string) || "",
				datetime: (entry["datetime"] as string) || "",
				pageno: (entry["pageno"] as number) || 0,
				color: (entry["color"] as string) || "yellow",
			});
		}
	}

	return {
		title, authors, annotations,
		percentFinished, status, language, identifiers, totalPages,
		startDate: "", endDate: "",
	};
}
