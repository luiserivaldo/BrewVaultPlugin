import type { StateInline } from "markdown-it";

/**
 * Raw HTML stays off (see markdownEngine.ts), but Homebrewery documents lean
 * on a few attribute-free tags: `<br>` and simple text formatting such as
 * `<caps>`, which Homebrewery themes style. Those exact tags, without any
 * attributes, are passed through; anything else stays visible text.
 */
const FORMATTING_TAGS = new Set([
	"b",
	"caps",
	"del",
	"em",
	"i",
	"ins",
	"kbd",
	"mark",
	"s",
	"small",
	"span",
	"strong",
	"sub",
	"sup",
	"u",
]);

const TAG = /^<(\/?)([a-z]+)\s*(\/?)>/i;

export function safeInlineHtmlRule(state: StateInline, silent: boolean): boolean {
	if (state.src.charCodeAt(state.pos) !== 0x3c /* < */) return false;
	const match = TAG.exec(state.src.slice(state.pos));
	if (!match) return false;

	const [whole, closing, rawName, selfClosing] = match;
	const name = rawName.toLowerCase();
	const isBreak = name === "br" && !closing;
	if (!isBreak && (selfClosing || !FORMATTING_TAGS.has(name))) return false;
	if (closing && !hasOpenTag(state, name)) return false;

	if (!silent) {
		if (isBreak) {
			state.push("hardbreak", "br", 0);
		} else {
			const token = state.push("html_inline", "", 0);
			token.content = `<${closing}${name}>`;
		}
	}
	state.pos += whole.length;
	return true;
}

/** True when this inline run already emitted `<name>` that is not yet closed. */
function hasOpenTag(state: StateInline, name: string): boolean {
	let open = 0;
	for (const token of state.tokens) {
		if (token.type !== "html_inline") continue;
		if (token.content === `<${name}>`) open += 1;
		else if (token.content === `</${name}>`) open -= 1;
	}
	return open > 0;
}
