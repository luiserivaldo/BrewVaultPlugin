import { CUSTOM_THEME_CLASS_NAME } from "./registry";

import {
	hostList,
	isWebUrl,
	resolveWebUrl,
	type RemoteFetcher,
} from "./remoteResources";

/**
 * Turns a stylesheet written for Homebrewery (or any page CSS) into one that
 * BrewVault's custom-style validator accepts:
 *
 * - `@import` rules are downloaded and inlined when a fetcher is given (web
 *   fonts usually arrive this way); otherwise they are removed.
 * - Web `url()` resources follow the user's choice (`remote`): downloaded and
 *   embedded, kept to load from the web while rendering, or dropped. A
 *   dropped or failed declaration is removed whole, so whatever the base
 *   theme draws there (parchment, borders, fonts) shows instead.
 * - Relative `url()` paths resolve against `baseUrl` when the stylesheet came
 *   from the web; otherwise `resolveResource` may embed a vault file.
 * - Top-level selectors without `.brewvault-theme-custom` are scoped to it, so
 *   `.page`, `:root`, `html` and `body` rules apply only to BrewVault pages.
 *
 * Everything removed or missing is reported so the importer can ask the user
 * what to do. Pure: network access goes only through the injected fetcher.
 */

/** Returns a `data:` URL for a stylesheet-relative path, or null if unavailable. */
export type CssResourceResolver = (path: string) => Promise<string | null>;

/** What to do with images and fonts that live on the web. */
export type RemoteResourcePolicy = "download" | "keep" | "drop";

export interface CssImportProgress {
	readonly done: number;
	readonly total: number;
	/** The address being downloaded, when there is one. */
	readonly current: string | null;
}

export interface CssImportOptions {
	readonly remote?: RemoteResourcePolicy;
	/** Needed to inline `@import`s and to download resources. */
	readonly fetcher?: RemoteFetcher | null;
	/** Web address the stylesheet came from, for its relative paths. */
	readonly baseUrl?: string | null;
	readonly onProgress?: (progress: CssImportProgress) => void;
	readonly signal?: AbortSignal;
}

export interface CssImportReport {
	/** `@import` targets that were removed without being fetched. */
	readonly removedImports: readonly string[];
	/** `@import` targets that were downloaded and inlined. */
	readonly inlinedImports: readonly string[];
	/** Web `url()` resources that were left out by choice. */
	readonly removedRemoteUrls: readonly string[];
	/** Web `url()` resources kept, to load from the web while rendering. */
	readonly keptRemoteUrls: readonly string[];
	/** Web `url()` resources downloaded and embedded. */
	readonly downloadedUrls: readonly string[];
	/** Web stylesheets or resources that could not be downloaded. */
	readonly failedRemoteUrls: readonly string[];
	/** Why each of `failedRemoteUrls` failed, as reported by the fetcher. */
	readonly failureReasons?: Readonly<Record<string, string>>;
	/** Relative `url()` paths that could not be embedded. */
	readonly missingLocalUrls: readonly string[];
	/** Relative `url()` paths that were embedded from the vault. */
	readonly embeddedLocalUrls: readonly string[];
	/** True when at least one selector was scoped automatically. */
	readonly scopedSelectors: boolean;
}

export interface PreparedCss {
	readonly css: string;
	readonly report: CssImportReport;
}

const SCOPE = `.${CUSTOM_THEME_CLASS_NAME}`;

/** At-rules whose block holds ordinary rules that need scoping. */
const CONDITIONAL_AT_RULES = new Set(["media", "supports", "container", "layer", "document"]);

/** Imported stylesheets may import others; deeper chains are cut off. */
const MAX_IMPORT_DEPTH = 4;

export async function prepareImportedCss(
	source: string,
	resolveResource: CssResourceResolver | null,
	options: CssImportOptions = {}
): Promise<PreparedCss> {
	const remote = options.remote ?? "drop";
	const fetcher = remote === "drop" ? null : options.fetcher ?? null;
	const baseUrl = options.baseUrl ?? null;
	const progress = createProgress(options);

	const imports: ImportResult = { removed: [], inlined: [], failed: [], reasons: {} };
	const expanded = await expandImports(
		baseUrl ? absolutizeUrls(source, baseUrl) : source,
		baseUrl,
		fetcher,
		imports,
		progress,
		options.signal,
		0
	);

	let scopedSelectors = false;
	const scoped = scopeItems(splitTopLevel(expanded), () => {
		scopedSelectors = true;
	});

	const urls = await rewriteUrls(scoped, {
		remote,
		fetcher,
		resolveResource,
		progress,
		signal: options.signal,
	});
	return {
		css: urls.css,
		report: {
			removedImports: imports.removed,
			inlinedImports: imports.inlined,
			removedRemoteUrls: urls.removedRemote,
			keptRemoteUrls: urls.keptRemote,
			downloadedUrls: urls.downloaded,
			failedRemoteUrls: [...imports.failed, ...urls.failedRemote],
			failureReasons: { ...imports.reasons, ...urls.reasons },
			missingLocalUrls: urls.missingLocal,
			embeddedLocalUrls: urls.embeddedLocal,
			scopedSelectors,
		},
	};
}

/** A web address a stylesheet names, and how the CSS uses it. */
export interface RemoteResource {
	readonly url: string;
	/** `@import` target, `src` of an `@font-face` rule, or any other `url()`. */
	readonly use: "import" | "font-face" | "url";
}

/**
 * Lists the web addresses a stylesheet names, before anything is fetched, so
 * the importer can show them and ask whether to download, keep, or drop them.
 * Only this stylesheet is read: files named inside the stylesheets it imports
 * are not known until those are downloaded.
 */
export function findRemoteResources(source: string, baseUrl: string | null = null): RemoteResource[] {
	const css = baseUrl ? absolutizeUrls(source, baseUrl) : source;
	const resources: RemoteResource[] = [];
	const seen = new Set<string>();
	const add = (url: string, use: RemoteResource["use"]) => {
		if (!isWebUrl(url) || seen.has(url)) return;
		seen.add(url);
		resources.push({ url, use });
	};

	const fontFaces: Array<[number, number]> = [];
	for (const match of css.matchAll(/@font-face\s*\{[^}]*\}/gi)) {
		const start = match.index ?? 0;
		fontFaces.push([start, start + match[0].length]);
	}
	for (const item of splitTopLevel(css)) {
		if (item.kind === "statement" && atRuleName(item.prelude) === "import") {
			add(importTarget(item.prelude), "import");
		}
	}
	for (const match of css.matchAll(URL_PATTERN)) {
		const at = match.index ?? 0;
		const inFontFace = fontFaces.some(([start, end]) => at >= start && at < end);
		add(match[2].trim(), inFontFace ? "font-face" : "url");
	}
	return resources;
}

interface ImportResult {
	removed: string[];
	inlined: string[];
	failed: string[];
	reasons: Record<string, string>;
}

interface Progress {
	add(count: number): void;
	step(current: string | null): void;
}

function createProgress(options: CssImportOptions): Progress {
	let done = 0;
	let total = 0;
	return {
		add(count) {
			total += count;
			options.onProgress?.({ done, total, current: null });
		},
		step(current) {
			done += 1;
			options.onProgress?.({ done, total, current });
		},
	};
}

function throwIfAborted(signal: AbortSignal | undefined): void {
	if (signal?.aborted) throw new ImportCancelledError();
}

function reasonOf(error: unknown): string {
	const message = error instanceof Error ? error.message : String(error);
	return message.replace(/\s+/g, " ").trim() || "unknown error";
}

export class ImportCancelledError extends Error {
	constructor() {
		super("Import cancelled.");
		this.name = "ImportCancelledError";
	}
}

/**
 * Replaces each `@import` with the stylesheet it names (recursively), or
 * removes it when it cannot or should not be fetched. `@charset` goes too.
 */
async function expandImports(
	css: string,
	baseUrl: string | null,
	fetcher: RemoteFetcher | null,
	result: ImportResult,
	progress: Progress,
	signal: AbortSignal | undefined,
	depth: number
): Promise<string> {
	const items = splitTopLevel(css);
	const pending = items.filter(
		(item) => item.kind === "statement" && atRuleName(item.prelude) === "import"
	).length;
	if (fetcher && pending > 0) progress.add(pending);

	const parts: string[] = [];
	for (const item of items) {
		if (item.kind === "block") {
			parts.push(`${item.prelude}{${item.body}}`);
			continue;
		}
		if (item.kind === "text") {
			parts.push(item.text);
			continue;
		}
		const name = atRuleName(item.prelude);
		if (name === "charset") continue;
		if (name !== "import") {
			parts.push(item.text);
			continue;
		}

		const target = importTarget(item.prelude);
		const url = isWebUrl(target) ? target : baseUrl ? resolveWebUrl(target, baseUrl) : null;
		if (!fetcher || !url || depth >= MAX_IMPORT_DEPTH) {
			result.removed.push(target);
			if (fetcher) progress.step(null);
			continue;
		}

		throwIfAborted(signal);
		let text: string;
		try {
			text = await fetcher.text(url);
		} catch (error) {
			throwIfAborted(signal);
			result.failed.push(url);
			result.reasons[url] = reasonOf(error);
			progress.step(url);
			continue;
		}
		progress.step(url);
		result.inlined.push(url);
		const inner = await expandImports(
			absolutizeUrls(text, url),
			url,
			fetcher,
			result,
			progress,
			signal,
			depth + 1
		);
		const media = importMedia(item.prelude);
		parts.push(media ? `@media ${media}{${inner}}` : inner);
	}
	return parts.join("");
}

/** Media query after an `@import` target, such as `screen`; null when none. */
function importMedia(prelude: string): string | null {
	const match = /@import\s+(?:url\(\s*(['"]?)[^'")]*\1\s*\)|(['"])[^'"]*\2)\s*(.*)$/is.exec(prelude.trim());
	const rest = match?.[3]?.replace(/;\s*$/, "").trim() ?? "";
	if (!rest || /^(?:layer|supports)\b/i.test(rest)) return null;
	return rest;
}

/** Rewrites relative `url()` paths in CSS fetched from `baseUrl` to absolute ones. */
function absolutizeUrls(css: string, baseUrl: string): string {
	const rewritten = css.replace(URL_PATTERN, (whole: string, quote: string, target: string) => {
		const trimmed = target.trim();
		if (!trimmed || /^(?:data:|#)/i.test(trimmed) || isWebUrl(trimmed)) return whole;
		const resolved = resolveWebUrl(trimmed, baseUrl);
		return resolved ? `url(${quote}${resolved}${quote})` : whole;
	});
	// `@import "x.css"` without url() is a plain string.
	return rewritten.replace(
		/(@import\s+)(['"])([^'"]+)\2/gi,
		(whole: string, keyword: string, quote: string, target: string) => {
			if (isWebUrl(target)) return whole;
			const resolved = resolveWebUrl(target, baseUrl);
			return resolved ? `${keyword}${quote}${resolved}${quote}` : whole;
		}
	);
}

type TopLevelItem =
	| { kind: "text"; text: string }
	| { kind: "statement"; prelude: string; text: string }
	| { kind: "block"; prelude: string; body: string };

/**
 * Splits CSS into top-level comments/whitespace, `;` statements, and
 * `prelude { body }` blocks, honouring strings and comments. Callers validate
 * structure separately, so an unterminated block simply runs to the end.
 */
function splitTopLevel(css: string): TopLevelItem[] {
	const items: TopLevelItem[] = [];
	let index = 0;

	while (index < css.length) {
		const gap = skipTrivia(css, index);
		if (gap > index) {
			items.push({ kind: "text", text: css.slice(index, gap) });
			index = gap;
			continue;
		}

		let cursor = index;
		while (cursor < css.length && css[cursor] !== "{" && css[cursor] !== ";") {
			cursor = skipToken(css, cursor);
		}
		const prelude = css.slice(index, cursor);
		if (cursor >= css.length || css[cursor] === ";") {
			items.push({ kind: "statement", prelude, text: css.slice(index, cursor + 1) });
			index = cursor + 1;
			continue;
		}

		const bodyStart = cursor + 1;
		let depth = 1;
		cursor = bodyStart;
		while (cursor < css.length && depth > 0) {
			const char = css[cursor];
			if (char === "{") depth += 1;
			else if (char === "}") depth -= 1;
			if (depth === 0) break;
			cursor = skipToken(css, cursor);
		}
		items.push({ kind: "block", prelude, body: css.slice(bodyStart, cursor) });
		index = cursor + 1;
	}

	return items;
}

/** Skips whitespace and comments starting at `index`. */
function skipTrivia(css: string, index: number): number {
	let cursor = index;
	for (;;) {
		while (cursor < css.length && /\s/.test(css[cursor])) cursor += 1;
		if (css.startsWith("/*", cursor)) {
			const end = css.indexOf("*/", cursor + 2);
			cursor = end === -1 ? css.length : end + 2;
			continue;
		}
		return cursor;
	}
}

/** Advances past one character, or past a whole string or comment. */
function skipToken(css: string, index: number): number {
	const char = css[index];
	if (char === "'" || char === '"') {
		let cursor = index + 1;
		while (cursor < css.length && css[cursor] !== char) {
			cursor += css[cursor] === "\\" ? 2 : 1;
		}
		return cursor + 1;
	}
	if (css.startsWith("/*", index)) {
		const end = css.indexOf("*/", index + 2);
		return end === -1 ? css.length : end + 2;
	}
	return index + 1;
}

function atRuleName(prelude: string): string | null {
	const match = /^\s*@(-[a-z]+-)?([a-z-]+)/i.exec(prelude);
	return match ? match[2].toLowerCase() : null;
}

function importTarget(prelude: string): string {
	const match = /@import\s+(?:url\(\s*)?(['"]?)([^'")\s]+)\1/i.exec(prelude);
	return match ? match[2] : prelude.trim();
}

/**
 * Scopes every top-level selector of `css` under the class `scopeClass`, the same
 * way imported custom CSS is scoped. Used by the build to scope Homebrewery's
 * own theme sources to BrewVault's per-theme classes.
 */
export function scopeStylesheet(css: string, scopeClass: string): string {
	return scopeItems(splitTopLevel(css), () => undefined, `.${scopeClass}`);
}

function scopeItems(
	items: readonly TopLevelItem[],
	onScoped: () => void,
	scope: string = SCOPE
): string {
	return items
		.map((item) => {
			if (item.kind !== "block") return item.text;

			const name = atRuleName(item.prelude);
			if (name !== null) {
				if (!CONDITIONAL_AT_RULES.has(name)) return `${item.prelude}{${item.body}}`;
				const inner = scopeItems(splitTopLevel(item.body), onScoped, scope);
				return `${item.prelude}{${inner}}`;
			}

			const selector = scopeSelectorList(item.prelude, onScoped, scope);
			return `${selector}{${item.body}}`;
		})
		.join("");
}

/** Prefixes each selector that lacks the custom-theme class. */
export function scopeSelectorList(
	selectorList: string,
	onScoped: () => void = () => undefined,
	scope: string = SCOPE
): string {
	const leading = /^\s*/.exec(selectorList)?.[0] ?? "";
	const trailing = /\s*$/.exec(selectorList)?.[0] ?? "";
	const selectors = splitSelectors(selectorList.trim());
	const scoped = selectors.map((raw) => {
		const selector = raw.trim();
		if (selector.includes(scope)) return selector;
		onScoped();
		return scopeSelector(selector, scope);
	});
	return `${leading}${scoped.join(", ")}${trailing}`;
}

/**
 * `:root`, `html` and `body` stand for the document in page CSS; in BrewVault
 * the theme class sits on the element that contains the pages, so they map to
 * that element. Anything else becomes a descendant of it.
 */
function scopeSelector(selector: string, scope: string): string {
	const documentRoot = /^(?:(?::root|html)(?:\s+body)?|body)(?![\w-])/i;
	const match = documentRoot.exec(selector);
	if (match) return `${scope}${selector.slice(match[0].length)}`;
	return `${scope} ${selector}`;
}

function splitSelectors(selectorList: string): string[] {
	const selectors: string[] = [];
	let start = 0;
	let depth = 0;
	for (let index = 0; index < selectorList.length; index = skipToken(selectorList, index)) {
		const char = selectorList[index];
		if (char === "(" || char === "[") depth += 1;
		else if (char === ")" || char === "]") depth -= 1;
		else if (char === "," && depth === 0) {
			selectors.push(selectorList.slice(start, index));
			start = index + 1;
		}
	}
	selectors.push(selectorList.slice(start));
	return selectors;
}

interface UrlRewrite {
	css: string;
	removedRemote: string[];
	keptRemote: string[];
	downloaded: string[];
	failedRemote: string[];
	reasons: Record<string, string>;
	missingLocal: string[];
	embeddedLocal: string[];
}

interface UrlRewriteOptions {
	remote: RemoteResourcePolicy;
	fetcher: RemoteFetcher | null;
	resolveResource: CssResourceResolver | null;
	progress: Progress;
	signal: AbortSignal | undefined;
}

const URL_PATTERN = /url\(\s*(['"]?)(.*?)\1\s*\)/gi;

async function rewriteUrls(css: string, options: UrlRewriteOptions): Promise<UrlRewrite> {
	const { remote, fetcher, resolveResource, progress, signal } = options;
	const removedRemote = new Set<string>();
	const keptRemote = new Set<string>();
	const downloaded = new Set<string>();
	const failedRemote = new Set<string>();
	const missingLocal = new Set<string>();
	const embeddedLocal = new Set<string>();
	const resolved = new Map<string, string>();
	const unavailable = new Set<string>();
	const reasons: Record<string, string> = {};

	const targets = new Set<string>();
	for (const match of css.matchAll(URL_PATTERN)) {
		const target = match[2].trim();
		if (target && !isDataUrl(target) && !target.startsWith("#")) targets.add(target);
	}
	const downloads = [...targets].filter((target) => isWebUrl(target));
	if (remote === "download" && fetcher) progress.add(downloads.length);

	for (const target of targets) {
		throwIfAborted(signal);
		if (isWebUrl(target)) {
			if (remote === "keep") {
				keptRemote.add(target);
				continue;
			}
			if (remote === "download" && fetcher) {
				try {
					const dataUrl = await fetcher.dataUrl(target);
					if (!isDataUrl(dataUrl)) throw new Error("not a data URL");
					resolved.set(target, dataUrl);
					downloaded.add(target);
				} catch (error) {
					throwIfAborted(signal);
					failedRemote.add(target);
					reasons[target] = reasonOf(error);
					unavailable.add(target);
				}
				progress.step(target);
				continue;
			}
			removedRemote.add(target);
			unavailable.add(target);
			continue;
		}
		if (isRemote(target)) {
			// file:, app:, javascript: and similar never load.
			removedRemote.add(target);
			unavailable.add(target);
			continue;
		}
		const dataUrl = resolveResource ? await resolveResource(target) : null;
		if (dataUrl && isDataUrl(dataUrl)) {
			resolved.set(target, dataUrl);
			embeddedLocal.add(target);
		} else {
			missingLocal.add(target);
			unavailable.add(target);
		}
	}

	// A declaration whose resource is unavailable is dropped whole rather than
	// pointed at an empty image, so the base theme's own background, border or
	// font still shows instead of being overridden by nothing.
	const delimiters = declarationDelimiters(css);
	const dropped: Array<[number, number]> = [];
	for (const match of css.matchAll(URL_PATTERN)) {
		if (unavailable.has(match[2].trim())) {
			dropped.push(declarationAround(delimiters, css, match.index ?? 0));
		}
	}

	const embedded = removeRanges(css, dropped).replace(
		URL_PATTERN,
		(whole: string, _quote: string, target: string) => {
			const dataUrl = resolved.get(target.trim());
			return dataUrl ? `url("${dataUrl}")` : whole;
		}
	);

	return {
		css: embedded,
		removedRemote: [...removedRemote],
		keptRemote: [...keptRemote],
		downloaded: [...downloaded],
		failedRemote: [...failedRemote],
		reasons,
		missingLocal: [...missingLocal],
		embeddedLocal: [...embeddedLocal],
	};
}

/**
 * Positions of `;`, `{` and `}` that end or start declarations, skipping any
 * inside strings, comments, or `url(...)` (data URLs contain `;`).
 */
function declarationDelimiters(css: string): number[] {
	const positions: number[] = [];
	let index = 0;
	while (index < css.length) {
		if (/^url\(/i.test(css.slice(index, index + 4))) {
			const close = css.indexOf(")", index);
			index = close === -1 ? css.length : close + 1;
			continue;
		}
		const char = css[index];
		if (char === ";" || char === "{" || char === "}") positions.push(index);
		index = skipToken(css, index);
	}
	return positions;
}

/** The `[start, end)` range of the declaration containing `at`, including its `;`. */
function declarationAround(delimiters: readonly number[], css: string, at: number): [number, number] {
	let before = -1;
	let after = css.length;
	for (const position of delimiters) {
		if (position < at) before = position;
		else {
			after = position;
			break;
		}
	}
	return [before + 1, css[after] === ";" ? after + 1 : after];
}

/** Removes possibly overlapping `[start, end)` ranges from `css`. */
function removeRanges(css: string, ranges: ReadonlyArray<[number, number]>): string {
	const sorted = [...ranges].sort((a, b) => a[0] - b[0]);
	let kept = "";
	let cursor = 0;
	for (const [start, end] of sorted) {
		if (start > cursor) kept += css.slice(cursor, start);
		cursor = Math.max(cursor, end);
	}
	return kept + css.slice(cursor);
}

function isDataUrl(target: string): boolean {
	return /^data:/i.test(target);
}

/** Any scheme (https:, file:, app:) or protocol-relative URL is not vault-local. */
function isRemote(target: string): boolean {
	return /^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith("//");
}

/**
 * One line per kind of outcome, for the import notice. Web resources are
 * grouped by host so a theme with twenty imgur images reads as one line.
 */
export function describeCssImport(report: CssImportReport, fromVault: boolean): string[] {
	const lines: string[] = [];
	if (report.embeddedLocalUrls.length > 0) {
		lines.push(`Embedded ${countLabel(report.embeddedLocalUrls.length, "file")} from the vault.`);
	}
	if (report.inlinedImports.length > 0) {
		lines.push(
			`Included ${countLabel(report.inlinedImports.length, "imported stylesheet")} from ${hostList(report.inlinedImports)}.`
		);
	}
	if (report.downloadedUrls.length > 0) {
		lines.push(
			`Downloaded ${countLabel(report.downloadedUrls.length, "file")} from ${hostList(report.downloadedUrls)}; the style works offline.`
		);
	}
	if (report.keptRemoteUrls.length > 0) {
		lines.push(
			`${countLabel(report.keptRemoteUrls.length, "file")} from ${hostList(report.keptRemoteUrls)} load from the web; they are missing while offline.`
		);
	}
	if (report.removedImports.length > 0) {
		lines.push(
			`Left out ${countLabel(report.removedImports.length, "imported stylesheet")} from ${hostList(report.removedImports)}.`
		);
	}
	if (report.removedRemoteUrls.length > 0) {
		lines.push(
			`Left out ${countLabel(report.removedRemoteUrls.length, "web file")} from ${hostList(report.removedRemoteUrls)}.`
		);
	}
	if (report.failedRemoteUrls.length > 0) {
		lines.push(
			`Left out ${countLabel(report.failedRemoteUrls.length, "file")} that could not be downloaded from ${hostList(report.failedRemoteUrls)}.`
		);
	}
	if (report.missingLocalUrls.length > 0) {
		lines.push(
			fromVault
				? `Could not find ${countLabel(report.missingLocalUrls.length, "file")} in the vault: ${report.missingLocalUrls.slice(0, 3).join(", ")}${report.missingLocalUrls.length > 3 ? ", …" : ""}.`
				: `Left out ${countLabel(report.missingLocalUrls.length, "local file")}; choose the stylesheet from the vault to embed files beside it.`
		);
	}
	return lines;
}

function countLabel(count: number, singular: string, plural = `${singular}s`): string {
	return `${count} ${count === 1 ? singular : plural}`;
}

/**
 * Joins a CSS `url()` path onto a vault folder. Returns null for fragments
 * (`#id`) and for paths that climb above the vault root.
 */
export function resolveVaultRelativePath(folder: string, rawPath: string): string | null {
	const withoutSuffix = rawPath.replace(/[?#].*$/, "");
	if (!withoutSuffix) return null;

	let decoded: string;
	try {
		decoded = decodeURIComponent(withoutSuffix);
	} catch {
		decoded = withoutSuffix;
	}

	const fromRoot = decoded.startsWith("/");
	const parts = fromRoot || folder === "/" ? [] : folder.split("/").filter(Boolean);
	for (const segment of decoded.split("/")) {
		if (!segment || segment === ".") continue;
		if (segment === "..") {
			if (parts.length === 0) return null;
			parts.pop();
		} else {
			parts.push(segment);
		}
	}
	return parts.length > 0 ? parts.join("/") : null;
}
