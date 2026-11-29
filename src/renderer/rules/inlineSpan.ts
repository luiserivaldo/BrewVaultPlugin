import type { StateInline } from "markdown-it";
import { applyBrewTags, brewClassNames, parseBrewTags } from "./brewTags";

/**
 * Homebrewery inline span syntax: {{tags content here}}
 * Renders as <span class="tag brew-tag">content here</span>.
 *
 * - Tags run up to the first space: classes, `#id`, `key:value` styles (see
 *   brewTags.ts), e.g. {{color,background-color:#0098c2 text}}.
 * - No tags: {{ content}} renders an `inline-block` span (contents rows).
 * - No content: {{frontCover}} renders an empty span; Homebrewery themes
 *   detect such marker spans with selectors like `.page:has(.frontCover)`.
 *
 * Only matches when the closing "}}" is on the SAME line (multi-line usage is
 * handled by blockContainer.ts). Spans nest: {{a {{b x}} y}}.
 */
export function inlineSpanRule(state: StateInline, silent: boolean): boolean {
	const src = state.src;
	const start = state.pos;

	if (src.charCodeAt(start) !== 0x7b /* { */ || src.charCodeAt(start + 1) !== 0x7b) {
		return false;
	}

	const close = matchingClose(src, start + 2);
	if (close === -1) return false;

	const inner = src.slice(start + 2, close);
	const spaceIdx = inner.search(/\s/);
	const tagPart = spaceIdx === -1 ? inner : inner.slice(0, spaceIdx);
	const content = spaceIdx === -1 ? "" : inner.slice(spaceIdx + 1).trim();
	if (!tagPart && !content) return false;

	const tags = parseBrewTags(tagPart);
	if (!tags) return false;

	// Absolute end position: "{{" + inner + "}}". Silent mode (link labels
	// such as [{{ Title}}](#p2)) must advance it too.
	const end = close + 2;
	if (silent) {
		state.pos = end;
		return true;
	}

	// Keep nested Markdown delimiters isolated from the outer inline parser.
	// Appending a nested parse directly to state.tokens corrupts markdown-it's
	// emphasis delimiter indexes in constructs such as
	// {{bonus **Proficiency Bonus** +3}}.
	const token = state.push("brew_span", "span", 0);
	applyBrewTags(token, tags, tags.classes.length > 0 ? brewClassNames(tags.classes) : "inline-block");
	token.content = content;

	state.pos = end;
	return true;
}

/** Index of the "}}" closing a span whose contents start at `from`, on the same line. */
function matchingClose(src: string, from: number): number {
	let depth = 1;
	for (let index = from; index < src.length - 1; index += 1) {
		const char = src[index];
		if (char === "\n") return -1;
		if (char === "{" && src[index + 1] === "{") {
			depth += 1;
			index += 1;
		} else if (char === "}" && src[index + 1] === "}") {
			depth -= 1;
			if (depth === 0) return index;
			index += 1;
		}
	}
	return -1;
}
