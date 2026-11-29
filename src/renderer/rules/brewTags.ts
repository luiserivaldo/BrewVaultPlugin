import type { Token } from "markdown-it";

/**
 * Homebrewery "style tags", as used after `{{` in blocks and spans and inside
 * `{...}` after images: a comma-separated list where
 *
 * - `name` is a class,
 * - `#name` is the element id,
 * - `key:value` is an inline style declaration (`key:"quoted value"` allowed),
 * - `key="value"` is an attribute.
 *
 * Homebrewery passes these through almost unchanged. BrewVault keeps the same
 * syntax but only emits what cannot load resources or run code: declarations
 * whose values use `url()` and similar are refused, and attributes are limited
 * to `data-*`, `title` and `lang`. A tag list containing anything refused is
 * rejected as a whole, so the source stays visible rather than half-applied.
 */
export interface BrewTags {
	readonly classes: readonly string[];
	readonly id: string | null;
	readonly style: string | null;
	readonly attributes: ReadonlyArray<readonly [string, string]>;
}

const CLASS_NAME = /^-?[A-Za-z_][\w-]*$/;
const ID_NAME = /^[A-Za-z][\w-]*$/;
const PROPERTY_NAME = /^(?:--[\w-]+|-?[a-z][a-z0-9-]*)$/i;
const ATTRIBUTE_NAME = /^(?:data-[a-z0-9-]+|title|lang)$/i;
/** Functions that load resources, plus legacy scriptable CSS. */
const UNSAFE_VALUE = /\b(?:url|image|image-set|cross-fade|element|src|expression|paint)\s*\(|[\\<>{};@]|javascript:/i;

/** Parses a tag list; null when it holds anything malformed or refused. */
export function parseBrewTags(source: string, separators: RegExp = /,/): BrewTags | null {
	const classes: string[] = [];
	const declarations: string[] = [];
	const attributes: Array<[string, string]> = [];
	let id: string | null = null;

	for (const rawTag of splitTags(source, separators)) {
		const tag = rawTag.trim();
		if (!tag) continue;

		if (tag.startsWith("#")) {
			if (!ID_NAME.test(tag.slice(1)) || id !== null) return null;
			id = tag.slice(1);
			continue;
		}

		const assignment = /^([^:="]+)=\s*"?([^"]*)"?$/.exec(tag);
		const declaration = /^([^:="]+):\s*(?:"([^"]*)"|(.*))$/.exec(tag);
		if (declaration && (!assignment || tag.indexOf(":") < tag.indexOf("="))) {
			const property = declaration[1].trim();
			const value = (declaration[2] ?? declaration[3] ?? "").trim();
			if (!PROPERTY_NAME.test(property) || !value || UNSAFE_VALUE.test(value)) return null;
			if (/^position$/i.test(property) && /fixed/i.test(value)) return null;
			declarations.push(`${property}:${value}`);
			continue;
		}
		if (assignment) {
			const name = assignment[1].trim();
			if (!ATTRIBUTE_NAME.test(name) || /[<>]/.test(assignment[2])) return null;
			attributes.push([name.toLowerCase(), assignment[2]]);
			continue;
		}
		if (!CLASS_NAME.test(tag)) return null;
		classes.push(tag);
	}

	return {
		classes,
		id,
		style: declarations.length > 0 ? declarations.join(";") : null,
		attributes,
	};
}

/** Sets class, id, style and attributes from `tags` on a markdown-it token. */
export function applyBrewTags(token: Token, tags: BrewTags, classNames: string): void {
	if (classNames) token.attrJoin("class", classNames);
	if (tags.id) token.attrSet("id", tags.id);
	if (tags.style) token.attrSet("style", tags.style);
	for (const [name, value] of tags.attributes) token.attrSet(name, value);
}

/** Each class with its `brew-` compatibility twin, as BrewVault's CSS expects. */
export function brewClassNames(classes: readonly string[]): string {
	return classes.flatMap((className) => [className, `brew-${className}`]).join(" ");
}

/** Splits on `separators` outside quotes and parentheses, so `rgba(0,0,0,0)` stays whole. */
function splitTags(source: string, separators: RegExp): string[] {
	const tags: string[] = [];
	let depth = 0;
	let quoted = false;
	let start = 0;
	for (let index = 0; index < source.length; index += 1) {
		const char = source[index];
		if (char === '"') quoted = !quoted;
		else if (!quoted && char === "(") depth += 1;
		else if (!quoted && char === ")") depth = Math.max(0, depth - 1);
		else if (!quoted && depth === 0 && separators.test(char)) {
			tags.push(source.slice(start, index));
			start = index + 1;
		}
	}
	tags.push(source.slice(start));
	return tags;
}
