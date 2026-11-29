import { stripYamlFrontmatter } from "./frontmatter";

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/;

/** Comment openers and their closers: Obsidian `%%` and HTML `<!-- -->`. */
const COMMENT_DELIMITERS: ReadonlyArray<readonly [string, string]> = [
	["%%", "%%"],
	["<!--", "-->"],
];

/**
 * Removes Obsidian comments (`%%hidden%%`) and HTML comments (`<!-- hidden -->`,
 * which Homebrewery documents use for instructions), inline or spanning lines,
 * from note source, as Obsidian and Homebrewery hide them.
 *
 * Delimiters inside fenced code blocks and inline code spans are literal
 * text. An unclosed comment hides the rest of the note, matching Obsidian. Lines left
 * blank only because a comment was removed are dropped, so a comment line
 * between two paragraph lines does not split the paragraph. Leading YAML
 * frontmatter is left untouched.
 */
export function stripObsidianComments(source: string): string {
	if (!COMMENT_DELIMITERS.some(([open]) => source.includes(open))) return source;
	const bodyStart = source.length - stripYamlFrontmatter(source).length;
	const lines = source.slice(bodyStart).split("\n");

	const output: string[] = [];
	let commentClose: string | null = null;
	let fence: string | null = null;

	for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
		const line = lines[lineIndex];

		if (commentClose === null) {
			const fenceMatch = line.match(FENCE_OPEN);
			if (fence) {
				if (fenceMatch && fenceMatch[1][0] === fence[0] && fenceMatch[1].length >= fence.length) {
					fence = null;
				}
				output.push(line);
				continue;
			}
			if (fenceMatch) {
				fence = fenceMatch[1];
				output.push(line);
				continue;
			}
		}

		const touched =
			commentClose !== null || COMMENT_DELIMITERS.some(([open]) => line.includes(open));
		let kept = "";
		let index = 0;
		while (index < line.length) {
			if (commentClose !== null) {
				const close = line.indexOf(commentClose, index);
				if (close === -1) {
					index = line.length;
				} else {
					index = close + commentClose.length;
					commentClose = null;
				}
				continue;
			}
			const char = line[index];
			if (char === "`") {
				const span = inlineCodeSpanEnd(lines, lineIndex, index);
				if (span !== null) {
					kept += line.slice(index, span);
					index = span;
					continue;
				}
				// No matching run: the whole backtick run is literal text.
				let runEnd = index;
				while (line[runEnd] === "`") runEnd += 1;
				kept += line.slice(index, runEnd);
				index = runEnd;
				continue;
			}
			const opened = COMMENT_DELIMITERS.find(([open]) => line.startsWith(open, index));
			if (opened) {
				commentClose = opened[1];
				index += opened[0].length;
				continue;
			}
			kept += char;
			index += 1;
		}

		if (touched && kept.trim() === "") continue;
		output.push(kept);
	}

	return source.slice(0, bodyStart) + output.join("\n");
}

/**
 * Returns the end of an inline code span opened at `start` on the same line,
 * or null when no closing run of equal length exists there. Code spans that
 * wrap across lines are rare in notes and are treated as unclosed.
 */
function inlineCodeSpanEnd(lines: readonly string[], lineIndex: number, start: number): number | null {
	const line = lines[lineIndex];
	let runEnd = start;
	while (line[runEnd] === "`") runEnd += 1;
	const length = runEnd - start;
	let search = runEnd;
	while (search < line.length) {
		const next = line.indexOf("`", search);
		if (next === -1) return null;
		let closeEnd = next;
		while (line[closeEnd] === "`") closeEnd += 1;
		if (closeEnd - next === length) return closeEnd;
		search = closeEnd;
	}
	return null;
}
