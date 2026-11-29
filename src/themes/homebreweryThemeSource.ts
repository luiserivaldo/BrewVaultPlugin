import type { SelectableThemeId } from "./registry";
import type { RemoteFetcher } from "./remoteResources";

/**
 * Reads a Homebrewery brew's style (its CSS, plus any user themes it is built
 * on) through Homebrewery's public share API:
 *
 * - `GET /api/fetch/<shareId>` returns `{ brew }` with `style`, `theme`,
 *   `renderer` and `title`;
 * - `GET /api/theme/<renderer>/<shareId>` returns a user theme's CSS chain,
 *   oldest parent first, ending in Homebrewery's built-in theme as
 *   `@import url("/themes/V3/5ePHB/style.css")`.
 *
 * Built-in Homebrewery themes are not downloaded: BrewVault bundles them and
 * draws the brew's CSS over the matching one.
 */

export const HOMEBREWERY_ORIGIN = "https://homebrewery.naturalcrit.com";

export interface HomebreweryReference {
	/** Site the brew lives on; self-hosted Homebrewery instances work too. */
	readonly origin: string;
	readonly shareId: string;
}

export type HomebreweryReferenceResult =
	| { readonly ok: true; readonly reference: HomebreweryReference }
	| { readonly ok: false; readonly error: string };

const SHARE_ID = /^[A-Za-z0-9_-]{6,64}$/;
/** Paths that end in a share id: /share/<id>, /print/<id>, /css/<id>, ... */
const SHARE_PATH = /^\/(?:share|print|source|download|css|metadata|api\/fetch)\/([^/?#]+)\/?$/;

/** Accepts a share link (or print/source/download link) or a bare share id. */
export function parseHomebreweryReference(input: string): HomebreweryReferenceResult {
	const trimmed = input.trim();
	if (!trimmed) return { ok: false, error: "Paste a Homebrewery share link or ID." };

	if (SHARE_ID.test(trimmed)) {
		return { ok: true, reference: { origin: HOMEBREWERY_ORIGIN, shareId: trimmed } };
	}

	let url: URL;
	try {
		url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
	} catch {
		return { ok: false, error: "That is not a Homebrewery link or share ID." };
	}
	if (url.protocol !== "https:" && url.protocol !== "http:") {
		return { ok: false, error: "Homebrewery links start with https://." };
	}
	if (/^\/edit\//.test(url.pathname)) {
		return {
			ok: false,
			error: "That is an edit link, which is private. Use the brew's Share link instead.",
		};
	}
	const match = SHARE_PATH.exec(url.pathname);
	if (!match || !SHARE_ID.test(match[1])) {
		return {
			ok: false,
			error: "Use the brew's Share link, such as https://homebrewery.naturalcrit.com/share/abc123.",
		};
	}
	return { ok: true, reference: { origin: url.origin, shareId: match[1] } };
}

export function brewApiUrl(reference: HomebreweryReference): string {
	return `${reference.origin}/api/fetch/${encodeURIComponent(reference.shareId)}`;
}

export function themeBundleUrl(origin: string, renderer: string, themeId: string): string {
	return `${origin}/api/theme/${encodeURIComponent(renderer)}/${encodeURIComponent(themeId)}`;
}

export function shareUrl(reference: HomebreweryReference): string {
	return `${reference.origin}/share/${encodeURIComponent(reference.shareId)}`;
}

export interface HomebreweryBrew {
	readonly title: string;
	readonly style: string;
	/** Built-in theme name ("5ePHB") or a user theme's share id. */
	readonly theme: string;
	readonly renderer: string;
}

/** Type guard for `/api/fetch` responses. */
export function parseFetchedBrew(json: unknown): HomebreweryBrew {
	const brew = isRecord(json) && isRecord(json.brew) ? json.brew : null;
	if (!brew) throw new Error("Homebrewery did not return a brew for that link.");
	return {
		title: typeof brew.title === "string" ? brew.title : "",
		style: typeof brew.style === "string" ? brew.style : "",
		theme: typeof brew.theme === "string" ? brew.theme : "5ePHB",
		renderer: typeof brew.renderer === "string" ? brew.renderer : "V3",
	};
}

/** Type guard for `/api/theme` responses: the CSS chain, oldest parent first. */
export function parseThemeBundle(json: unknown): string[] {
	if (!isRecord(json) || !Array.isArray(json.styles)) {
		throw new Error("Homebrewery did not return the theme this brew is built on.");
	}
	return json.styles.filter((style): style is string => typeof style === "string");
}

/** Homebrewery's built-in V3 themes and the bundled BrewVault theme drawn for each. */
const BUILT_IN_THEMES: Record<string, { base: SelectableThemeId; note?: string }> = {
	Blank: { base: "blank" },
	"5ePHB": { base: "phb" },
	"5eDMG": { base: "dmg" },
	UnearthedArcana: { base: "srd" },
	Journal: {
		base: "blank",
		note: "BrewVault does not include Homebrewery's Journal theme, so this style is drawn over Blank.",
	},
};

export function isBuiltInHomebreweryTheme(theme: string): boolean {
	return Object.prototype.hasOwnProperty.call(BUILT_IN_THEMES, theme);
}

export interface HomebreweryStyle {
	readonly name: string;
	readonly css: string;
	readonly baseTheme: SelectableThemeId;
	/** Anything the user should know about how the style was adapted. */
	readonly notes: readonly string[];
}

const BUILT_IN_IMPORT = /^@import\s+url\(\s*["']?\/themes\/[^/]+\/([^/]+)\/style\.css["']?\s*\)\s*;?$/m;

/**
 * Combines a brew's CSS with the user themes it is built on, as Homebrewery
 * renders it: built-in theme first (bundled here, so only named), then each
 * user theme, then the brew's own style.
 */
export function assembleHomebreweryStyle(
	reference: HomebreweryReference,
	brew: HomebreweryBrew,
	themeChain: readonly string[] | null
): HomebreweryStyle {
	const notes: string[] = [];
	let builtIn = isBuiltInHomebreweryTheme(brew.theme) ? brew.theme : null;
	const parentStyles: string[] = [];

	for (const style of themeChain ?? []) {
		const match = BUILT_IN_IMPORT.exec(style);
		if (match) {
			builtIn = match[1];
			const rest = style.replace(BUILT_IN_IMPORT, "").replace(/\/\*[^*]*From Theme[^*]*\*\//, "").trim();
			if (rest) parentStyles.push(rest);
		} else if (style.trim()) {
			parentStyles.push(style);
		}
	}

	if (brew.renderer.toLowerCase() === "legacy") {
		notes.push("This brew uses Homebrewery's Legacy renderer; BrewVault renders it like a V3 brew.");
	}
	const known = builtIn ? BUILT_IN_THEMES[builtIn] : undefined;
	if (known?.note) notes.push(known.note);
	if (builtIn && !known) {
		notes.push(`BrewVault does not include Homebrewery's ${builtIn} theme, so this style is drawn over 5e PHB.`);
	}

	const css = [...parentStyles, brew.style].map((part) => part.trim()).filter(Boolean).join("\n\n");
	if (!css) throw new Error("That brew has no CSS in its Style tab, so there is no style to import.");

	return {
		name: cleanTitle(brew.title) ?? `Homebrewery ${reference.shareId}`,
		css,
		baseTheme: known?.base ?? "phb",
		notes,
	};
}

/** Fetches and assembles a brew's style. Network goes only through `fetcher`. */
export async function fetchHomebreweryStyle(
	reference: HomebreweryReference,
	fetcher: RemoteFetcher
): Promise<HomebreweryStyle> {
	const brewUrl = brewApiUrl(reference);
	const brew = parseFetchedBrew(parseJson(await fetchText(fetcher, brewUrl, "the brew")));
	let chain: string[] | null = null;
	if (brew.theme && !isBuiltInHomebreweryTheme(brew.theme)) {
		const renderer = brew.renderer.toLowerCase() === "legacy" ? "Legacy" : "V3";
		const themeUrl = themeBundleUrl(reference.origin, renderer, brew.theme);
		chain = parseThemeBundle(
			parseJson(await fetchText(fetcher, themeUrl, `the theme it uses (${brew.theme})`))
		);
	}
	return assembleHomebreweryStyle(reference, brew, chain);
}

async function fetchText(fetcher: RemoteFetcher, url: string, what: string): Promise<string> {
	try {
		return await fetcher.text(url);
	} catch (error) {
		const reason = error instanceof Error ? error.message : String(error);
		throw new Error(`Could not get ${what} from ${url}: ${reason}.`);
	}
}

function parseJson(text: string): unknown {
	try {
		return JSON.parse(text) as unknown;
	} catch {
		throw new Error("Homebrewery sent a reply BrewVault could not read. Check the link and try again.");
	}
}

function cleanTitle(title: string): string | null {
	const cleaned = [...title]
		.filter((character) => {
			const code = character.charCodeAt(0);
			return code >= 32 && code !== 127;
		})
		.join("")
		.replace(/\s+/g, " ")
		.trim()
		.slice(0, 80)
		.trim();
	return cleaned || null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
