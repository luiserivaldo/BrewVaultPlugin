import type { StateBlock } from "markdown-it";
import { applyBrewTags, brewClassNames, parseBrewTags, type BrewTags } from "./brewTags";

/**
 * Homebrewery block-container syntax:
 *
 *   {{note,wide
 *   Body content, itself parsed as normal Markdown/nested blocks.
 *   }}
 *
 * The opening line is "{{" followed by style tags (classes, `#id`,
 * `key:value` styles; see brewTags.ts) and NOTHING else (an inline
 * `{{class text}}` on a single line is handled separately by inlineSpan.ts).
 * The block is closed by a line that is exactly "}}" (optionally indented to
 * match the opener), and nesting is supported by tracking brace depth across
 * lines.
 */
const OPEN_RE = /^\{\{([^{}]*)$/;
const CLOSE_RE = /^\}\}\s*$/;

/** The tags of a block-opening line, or null when the line is not one. */
function openerTags(line: string): BrewTags | null {
	const match = OPEN_RE.exec(line);
	return match ? parseBrewTags(match[1].trim(), /[,\s]/) : null;
}

export function blockContainerRule(
	state: StateBlock,
	startLine: number,
	endLine: number,
	silent: boolean
): boolean {
	const startPos = state.bMarks[startLine] + state.tShift[startLine];
	const endPos = state.eMarks[startLine];
	const firstLine = state.src.slice(startPos, endPos);

	const tags = openerTags(firstLine.trim());
	if (!tags) return false;

	// Find the matching close, tracking nested {{ / }} opener lines so a
	// nested block's own "}}" doesn't prematurely close the outer one.
	let nextLine = startLine + 1;
	let depth = 1;
	let closeLine = -1;

	while (nextLine < endLine) {
		const lineStart = state.bMarks[nextLine] + state.tShift[nextLine];
		const lineEnd = state.eMarks[nextLine];
		const line = state.src.slice(lineStart, lineEnd).trim();

		if (openerTags(line)) {
			depth++;
		} else if (CLOSE_RE.test(line)) {
			depth--;
			if (depth === 0) {
				closeLine = nextLine;
				break;
			}
		}
		nextLine++;
	}

	if (closeLine === -1) return false; // unterminated block, bail out safely
	if (silent) return true;

	const openToken = state.push("brew_block_open", "div", 1);
	applyBrewTags(openToken, tags, `brewBlock ${brewClassNames(tags.classes)}`.trim());
	openToken.map = [startLine, closeLine];
	openToken.block = true;

	// Recursively parse the inner content as its own block sequence so
	// standard Markdown (and nested brew blocks) work inside containers.
	state.md.block.tokenize(state, startLine + 1, closeLine);

	const closeToken = state.push("brew_block_close", "div", -1);
	closeToken.block = true;

	state.line = closeLine + 1;
	return true;
}
