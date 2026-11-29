import {
	isCustomThemeId,
	isSelectableThemeId,
	type CustomThemeId,
	type SelectableThemeId,
	type ThemeSelectionId,
} from "./registry";
import {
	prepareImportedCss,
	type CssImportOptions,
	type CssImportReport,
	type CssResourceResolver,
} from "./prepareImportedCss";

export const CUSTOM_THEME_NAME_TAG = "@brewvault-theme";
export const CUSTOM_THEME_BASE_TAG = "@brewvault-base";
/** Limit for the stylesheet a user submits. */
export const MAX_CUSTOM_STYLE_BYTES = 256 * 1024;
/**
 * Limit for a stored style, which may include embedded images and fonts
 * (from the vault, or downloaded). Larger themes can load from the web instead.
 */
export const MAX_STORED_CUSTOM_STYLE_BYTES = 16 * 1024 * 1024;

/** Where a style was imported from, so it can be updated later. */
export type CustomStyleSource =
	| { kind: "homebrewery"; origin: string; shareId: string }
	| { kind: "vault"; path: string };

export interface CustomStyleDefinition {
	id: CustomThemeId;
	name: string;
	css: string;
	/** Bundled theme drawn underneath the custom CSS; absent means none. */
	baseTheme?: SelectableThemeId;
	/**
	 * True when the user chose to load the style's images and fonts from the
	 * web while rendering; absent means everything is embedded (offline).
	 */
	online?: true;
	source?: CustomStyleSource;
}

export type CustomStyleValidationResult =
	| { valid: true; css: string }
	| { valid: false; error: string };

export interface CustomStyleSubmission {
	style: CustomStyleDefinition;
	nextCustomStyleNumber: number;
}

/**
 * Validates a stylesheet before it enters plugin settings or an exported
 * document. Imports are rejected and closing style tags cannot escape the
 * export's style block. Resource URLs must be embedded data URLs, unless
 * `allowWebUrls` is set for a style the user chose to keep online, which may
 * also name http(s) addresses.
 */
export function validateCustomStyleCss(
	css: unknown,
	maxBytes: number = MAX_STORED_CUSTOM_STYLE_BYTES,
	allowWebUrls = false
): CustomStyleValidationResult {
	if (typeof css !== "string" || css.trim().length === 0) {
		return { valid: false, error: "The selected file does not contain CSS." };
	}

	if (new TextEncoder().encode(css).byteLength > maxBytes) {
		return {
			valid: false,
			error:
				maxBytes >= 1024 * 1024
					? `Custom CSS with embedded files must be ${maxBytes / (1024 * 1024)} MB or smaller; use smaller images, or import it again and load its files from the web.`
					: `Custom CSS must be ${maxBytes / 1024} KB or smaller.`,
		};
	}

	if (/\0|<\s*\/\s*style\b/i.test(css)) {
		return { valid: false, error: "Custom CSS contains unsafe markup." };
	}

	const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, "");
	if (/@import(?:\s|\()/i.test(withoutComments)) {
		return { valid: false, error: "Custom CSS cannot import external stylesheets." };
	}

	const resourceError = validateResourceUrls(withoutComments, allowWebUrls);
	if (resourceError) return { valid: false, error: resourceError };

	if (/expression\s*\(|(?:^|[;{])\s*(?:behavior|-moz-binding)\s*:/i.test(withoutComments)) {
		return { valid: false, error: "Custom CSS contains an unsupported active-CSS feature." };
	}

	const structuralError = findCssStructuralError(css);
	if (structuralError) return { valid: false, error: structuralError };

	if (!withoutComments.includes("{") || !withoutComments.includes("}")) {
		return { valid: false, error: "Custom CSS must contain at least one complete rule." };
	}

	if (typeof CSSStyleSheet !== "undefined") {
		try {
			const sheet = new CSSStyleSheet();
			sheet.replaceSync(css);
			if (sheet.cssRules.length === 0) {
				return { valid: false, error: "The selected file contains no usable CSS rules." };
			}
			const serializedResourceError = validateResourceUrls(
				Array.from(sheet.cssRules, (rule) => rule.cssText).join("\n"),
				allowWebUrls
			);
			if (serializedResourceError) {
				return { valid: false, error: serializedResourceError };
			}
			const unscopedSelector = findUnscopedSelector(sheet.cssRules);
			if (unscopedSelector) {
				return {
					valid: false,
					error: `Custom selector "${unscopedSelector}" must include .brewvault-theme-custom.`,
				};
			}
		} catch {
			return { valid: false, error: "The selected file is not valid CSS." };
		}
	}

	return { valid: true, css: `${css.trim()}\n` };
}

/** Extracts the canonical display-name tag from a CSS comment. */
export function extractCustomStyleName(css: string): string | null {
	for (const comment of css.matchAll(/\/\*([\s\S]*?)\*\//g)) {
		const tag = comment[1].match(/(?:^|\s)@brewvault-theme\s*:\s*([^\r\n*]*)/i);
		if (!tag) continue;

		const name = tag[1].trim().replace(/\s+/g, " ");
		if (!name) throw new Error(`${CUSTOM_THEME_NAME_TAG} must include a display name.`);
		if (name.length > 80) throw new Error("Custom style names must be 80 characters or fewer.");
		if ([...name].some((character) => {
			const code = character.charCodeAt(0);
			return code < 32 || code === 127;
		})) {
			throw new Error("Custom style names cannot contain control characters.");
		}
		return name;
	}

	return null;
}

export function createCustomStyleSubmission(
	css: string,
	existingStyles: readonly CustomStyleDefinition[],
	nextCustomStyleNumber: number,
	baseTheme: SelectableThemeId | null = null,
	fileName: string | null = null
): CustomStyleSubmission {
	return createImportedStyle(css, existingStyles, nextCustomStyleNumber, {
		baseTheme,
		nameHint: fileName,
	});
}

export interface ImportedStyleMetadata {
	readonly baseTheme: SelectableThemeId | null;
	/** File name or brew title, used when the CSS names no style. */
	readonly nameHint: string | null;
	/** Keep web addresses in the CSS (the user chose to load them online). */
	readonly online?: boolean;
	readonly source?: CustomStyleSource | null;
	/** Update this existing style in place instead of adding one. */
	readonly replaceId?: CustomThemeId | null;
}

/** Validates `css` and builds the stored style, new or replacing `replaceId`. */
export function createImportedStyle(
	css: string,
	existingStyles: readonly CustomStyleDefinition[],
	nextCustomStyleNumber: number,
	metadata: ImportedStyleMetadata
): CustomStyleSubmission {
	const online = metadata.online === true;
	const validation = validateCustomStyleCss(css, MAX_STORED_CUSTOM_STYLE_BYTES, online);
	if (!validation.valid) throw new Error(validation.error);

	const replaced = metadata.replaceId
		? existingStyles.find((style) => style.id === metadata.replaceId) ?? null
		: null;
	if (metadata.replaceId && !replaced) throw new Error("The style being updated no longer exists.");
	const others = replaced ? existingStyles.filter((style) => style !== replaced) : existingStyles;

	let sequence = normalizeSequence(nextCustomStyleNumber);
	let name = extractCustomStyleName(validation.css);
	if (!name && replaced) name = replaced.name;
	if (!name) {
		const fromHint = styleNameFromFileName(metadata.nameHint);
		if (fromHint) name = numberedName(others, fromHint);
	}
	if (!name) {
		do {
			name = `Custom_Style_${sequence}`;
			sequence += 1;
		} while (hasStyleName(others, name));
	} else if (hasStyleName(others, name)) {
		throw new Error(`A custom style named "${name}" already exists.`);
	}

	const style: CustomStyleDefinition = {
		id: replaced?.id ?? nextCustomThemeId(existingStyles),
		name,
		css: validation.css,
	};
	if (metadata.baseTheme) style.baseTheme = metadata.baseTheme;
	if (online) style.online = true;
	if (metadata.source) style.source = metadata.source;
	return { style, nextCustomStyleNumber: sequence };
}

export interface CustomStyleImport extends CustomStyleSubmission {
	report: CssImportReport;
}

/**
 * Imports a stylesheet as submitted by the user, including Homebrewery theme
 * CSS: it is made local and scoped first (see `prepareImportedCss`), then
 * validated. Homebrewery themes are drawn over the 5e PHB theme, as on
 * Homebrewery, unless the CSS names another base with `@brewvault-base`.
 */
export async function importCustomStyle(
	source: string,
	existingStyles: readonly CustomStyleDefinition[],
	nextCustomStyleNumber: number,
	resolveResource: CssResourceResolver | null,
	fileName: string | null = null,
	options: CssImportOptions = {}
): Promise<CustomStyleImport> {
	const sourceCheck = validateSourceText(source);
	if (sourceCheck) throw new Error(sourceCheck);

	const prepared = await prepareImportedCss(source, resolveResource, options);
	return {
		...createImportedStyle(prepared.css, existingStyles, nextCustomStyleNumber, {
			baseTheme: defaultBaseTheme(source, prepared.report.scopedSelectors),
			nameHint: fileName,
			online: options.remote === "keep",
		}),
		report: prepared.report,
	};
}

/**
 * The base theme for imported CSS: an `@brewvault-base` tag wins; otherwise
 * Homebrewery-style CSS (which needed scoping) is drawn over 5e PHB, as on
 * Homebrewery, and BrewVault-scoped CSS stands alone.
 */
export function defaultBaseTheme(source: string, scopedSelectors: boolean): SelectableThemeId | null {
	const tagged = extractCustomStyleBase(source);
	if (tagged !== undefined) return tagged;
	return scopedSelectors ? "phb" : null;
}

/**
 * Reads `@brewvault-base: phb` (or dmg, srd, blank, none) from a CSS comment.
 * Returns undefined when the tag is absent and null for `none`.
 */
export function extractCustomStyleBase(css: string): SelectableThemeId | null | undefined {
	for (const comment of css.matchAll(/\/\*([\s\S]*?)\*\//g)) {
		const tag = comment[1].match(/(?:^|\s)@brewvault-base\s*:\s*([a-z0-9-]*)/i);
		if (!tag) continue;
		const value = tag[1].toLowerCase();
		if (value === "none") return null;
		if (isSelectableThemeId(value)) return value;
		throw new Error(
			`${CUSTOM_THEME_BASE_TAG} must be phb, dmg, srd, blank, or none.`
		);
	}
	return undefined;
}

/** "witchlight-style.css" → "witchlight-style"; null when nothing usable is left. */
function styleNameFromFileName(fileName: string | null): string | null {
	if (!fileName) return null;
	const base = fileName.replace(/^.*[\\/]/, "").replace(/\.css$/i, "");
	const name = [...base].filter((character) => {
		const code = character.charCodeAt(0);
		return code >= 32 && code !== 127;
	}).join("").trim().replace(/\s+/g, " ").slice(0, 80).trim();
	return name || null;
}

/** Checks the stylesheet text the user submitted, before anything is fetched. */
export function validateSourceText(source: string): string | null {
	if (source.trim().length === 0) return "The selected file does not contain CSS.";
	if (new TextEncoder().encode(source).byteLength > MAX_CUSTOM_STYLE_BYTES) {
		return `Custom CSS must be ${MAX_CUSTOM_STYLE_BYTES / 1024} KB or smaller.`;
	}
	return findCssStructuralError(source);
}

export function findCustomStyle(
	theme: ThemeSelectionId,
	styles: readonly CustomStyleDefinition[]
): CustomStyleDefinition | null {
	if (!isCustomThemeId(theme)) return null;
	return styles.find((style) => style.id === theme) ?? null;
}

export function normalizeStoredCustomStyles(value: unknown): CustomStyleDefinition[] {
	if (!Array.isArray(value)) return [];

	const normalized: CustomStyleDefinition[] = [];
	for (const entry of value) {
		if (!entry || typeof entry !== "object") continue;
		const candidate = entry as Record<string, unknown>;
		if (!isCustomThemeId(candidate.id) || typeof candidate.name !== "string") continue;
		const name = candidate.name.trim().replace(/\s+/g, " ");
		if (!name || name.length > 80 || hasStyleName(normalized, name)) continue;
		if (normalized.some((style) => style.id === candidate.id)) continue;

		const online = candidate.online === true;
		const validation = validateCustomStyleCss(candidate.css, MAX_STORED_CUSTOM_STYLE_BYTES, online);
		if (!validation.valid) continue;
		const style: CustomStyleDefinition = { id: candidate.id, name, css: validation.css };
		if (isSelectableThemeId(candidate.baseTheme)) style.baseTheme = candidate.baseTheme;
		if (online) style.online = true;
		const source = normalizeStyleSource(candidate.source);
		if (source) style.source = source;
		normalized.push(style);
	}

	return normalized;
}

function normalizeStyleSource(value: unknown): CustomStyleSource | null {
	if (!value || typeof value !== "object") return null;
	const source = value as Record<string, unknown>;
	if (
		source.kind === "homebrewery" &&
		typeof source.origin === "string" &&
		/^https?:\/\/[^/]+$/i.test(source.origin) &&
		typeof source.shareId === "string" &&
		/^[A-Za-z0-9_-]{6,64}$/.test(source.shareId)
	) {
		return { kind: "homebrewery", origin: source.origin, shareId: source.shareId };
	}
	if (source.kind === "vault" && typeof source.path === "string" && source.path.trim()) {
		return { kind: "vault", path: source.path };
	}
	return null;
}

export function inferNextCustomStyleNumber(
	styles: readonly CustomStyleDefinition[],
	storedSequence: unknown
): number {
	let next = normalizeSequence(storedSequence);
	for (const style of styles) {
		const match = /^Custom_Style_(\d+)$/.exec(style.name);
		if (match) next = Math.max(next, Number(match[1]) + 1);
	}
	return next;
}

function nextCustomThemeId(styles: readonly CustomStyleDefinition[]): CustomThemeId {
	let sequence = 1;
	for (const style of styles) {
		const parsed = Number(style.id.slice("custom:".length));
		if (Number.isSafeInteger(parsed)) sequence = Math.max(sequence, parsed + 1);
	}
	return `custom:${sequence}`;
}

/** `name`, or `name (2)`, `name (3)`… when that name is taken. */
function numberedName(styles: readonly CustomStyleDefinition[], name: string): string {
	if (!hasStyleName(styles, name)) return name;
	for (let number = 2; ; number += 1) {
		const candidate = `${name.slice(0, 74).trim()} (${number})`;
		if (!hasStyleName(styles, candidate)) return candidate;
	}
}

function hasStyleName(styles: readonly CustomStyleDefinition[], name: string): boolean {
	const normalized = name.toLocaleLowerCase();
	return styles.some((style) => style.name.toLocaleLowerCase() === normalized);
}

function normalizeSequence(value: unknown): number {
	return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : 1;
}

function findCssStructuralError(css: string): string | null {
	let braces = 0;
	let parentheses = 0;
	let quote: "'" | '"' | null = null;
	let inComment = false;

	for (let index = 0; index < css.length; index += 1) {
		const char = css[index];
		const next = css[index + 1];
		if (inComment) {
			if (char === "*" && next === "/") {
				inComment = false;
				index += 1;
			}
			continue;
		}
		if (quote) {
			if (char === "\\") index += 1;
			else if (char === quote) quote = null;
			continue;
		}
		if (char === "/" && next === "*") {
			inComment = true;
			index += 1;
		} else if (char === "'" || char === '"') {
			quote = char;
		} else if (char === "{") {
			braces += 1;
		} else if (char === "}") {
			braces -= 1;
			if (braces < 0) return "Custom CSS contains an unmatched closing brace.";
		} else if (char === "(") {
			parentheses += 1;
		} else if (char === ")") {
			parentheses -= 1;
			if (parentheses < 0) return "Custom CSS contains an unmatched closing parenthesis.";
		}
	}

	if (inComment) return "Custom CSS contains an unterminated comment.";
	if (quote) return "Custom CSS contains an unterminated string.";
	if (braces !== 0) return "Custom CSS contains unbalanced braces.";
	if (parentheses !== 0) return "Custom CSS contains unbalanced parentheses.";
	return null;
}

/**
 * Finds a top-level selector that could reach outside BrewVault pages. Rules
 * nested inside a scoped rule (CSS nesting) inherit its scope, so they are
 * not inspected.
 */
function findUnscopedSelector(rules: CSSRuleList): string | null {
	for (const rule of Array.from(rules)) {
		if (rule instanceof CSSStyleRule) {
			const selectors = splitSelectorList(rule.selectorText);
			const unscoped = selectors.find(
				(selector) => !selector.includes(".brewvault-theme-custom")
			);
			if (unscoped) return unscoped.trim();
			continue;
		}

		if ("cssRules" in rule) {
			const nested = (rule as CSSGroupingRule).cssRules;
			const unscoped = findUnscopedSelector(nested);
			if (unscoped) return unscoped;
		}
	}
	return null;
}

function validateResourceUrls(css: string, allowWebUrls: boolean): string | null {
	for (const match of css.matchAll(/url\s*\(\s*([^)]*?)\s*\)/gi)) {
		const resource = match[1].trim().replace(/^(['"])(.*)\1$/, "$2").trim();
		if (resource.toLowerCase().startsWith("data:")) continue;
		if (allowWebUrls && /^https?:\/\//i.test(resource)) continue;
		return allowWebUrls
			? "Custom CSS resource URLs must be embedded data URLs or web (https) addresses."
			: "Custom CSS resource URLs must be embedded data URLs.";
	}
	return null;
}

function splitSelectorList(selectorText: string): string[] {
	const selectors: string[] = [];
	let start = 0;
	let parentheses = 0;
	let brackets = 0;
	let quote: "'" | '"' | null = null;

	for (let index = 0; index < selectorText.length; index += 1) {
		const char = selectorText[index];
		if (quote) {
			if (char === "\\") index += 1;
			else if (char === quote) quote = null;
			continue;
		}
		if (char === "'" || char === '"') quote = char;
		else if (char === "(") parentheses += 1;
		else if (char === ")") parentheses -= 1;
		else if (char === "[") brackets += 1;
		else if (char === "]") brackets -= 1;
		else if (char === "," && parentheses === 0 && brackets === 0) {
			selectors.push(selectorText.slice(start, index));
			start = index + 1;
		}
	}
	selectors.push(selectorText.slice(start));
	return selectors;
}
