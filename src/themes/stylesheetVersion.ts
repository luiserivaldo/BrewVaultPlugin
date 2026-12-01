/**
 * The build stamps styles.css with the plugin version as a custom property on
 * <body> (scripts/build-css.mjs). Obsidian's plugin updater can leave an old
 * styles.css next to a new main.js (and vault sync can do the same), which
 * shows the bundled themes as they were in the old version. Comparing the
 * stamp with the running version tells BrewVault when that happened.
 */
export const STYLESHEET_VERSION_PROPERTY = "--brewvault-styles-version";

const VERSION = /^(\d+)\.(\d+)\.(\d+)$/;

/** Reads a stamp as returned by getComputedStyle (`"0.10.2"`, quoted). */
export function parseStylesheetVersion(value: string | null | undefined): string | null {
	const unquoted = (value ?? "").trim().replace(/^(["'])(.*)\1$/, "$2").trim();
	return VERSION.test(unquoted) ? unquoted : null;
}

/** Finds the stamp in a stylesheet's text, as written by the build. */
export function findStylesheetVersion(css: string): string | null {
	const match = /--brewvault-styles-version:\s*("[^"]*"|'[^']*')/.exec(css.slice(0, 4096));
	return match ? parseStylesheetVersion(match[1]) : null;
}

/**
 * True when the loaded stylesheet is missing its stamp or is older than the
 * running plugin. A newer stylesheet is left alone: sync may deliver a newer
 * styles.css before the matching main.js, and that one is already right.
 */
export function stylesheetIsStale(loaded: string | null, plugin: string): boolean {
	const running = VERSION.exec(plugin);
	if (!running) return false;
	const current = loaded ? VERSION.exec(loaded) : null;
	if (!current) return true;
	for (let part = 1; part <= 3; part++) {
		const difference = Number(current[part]) - Number(running[part]);
		if (difference !== 0) return difference < 0;
	}
	return false;
}
