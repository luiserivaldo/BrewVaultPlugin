import { Notice, normalizePath, type Plugin } from "obsidian";
import {
	STYLESHEET_VERSION_PROPERTY,
	findStylesheetVersion,
	parseStylesheetVersion,
	stylesheetIsStale,
} from "../themes/stylesheetVersion";

/** A rule every BrewVault styles.css has always contained. */
const OWN_STYLESHEET_MARK = /\.brewvault-root\s*\{/;

/**
 * Repairs an out-of-date styles.css from the copy bundled in main.js.
 *
 * Obsidian's updater writes main.js, styles.css and manifest.json separately,
 * and sync tools copy them separately, so a vault can end up running new code
 * with an old stylesheet: the bundled themes then look as they did before the
 * update and no later update fixes it. When the loaded stylesheet is older
 * than the running plugin, BrewVault writes its bundled CSS to styles.css
 * (so other devices receive it through sync) and swaps it into the page.
 */
export async function repairStaleStylesheet(plugin: Plugin, bundledCss: string): Promise<void> {
	const version = plugin.manifest.version;
	const bundledVersion = findStylesheetVersion(bundledCss);
	// Only a stylesheet stamped with this exact version may replace another.
	if (bundledVersion !== version) return;

	const loaded = parseStylesheetVersion(
		getComputedStyle(activeDocument.body).getPropertyValue(STYLESHEET_VERSION_PROPERTY)
	);
	if (!stylesheetIsStale(loaded, version)) return;

	const dir = plugin.manifest.dir;
	if (!dir) return;
	const path = normalizePath(`${dir}/styles.css`);
	const adapter = plugin.app.vault.adapter;
	let onDisk: string | null = null;
	try {
		onDisk = (await adapter.exists(path)) ? findStylesheetVersion(await adapter.read(path)) : null;
	} catch {
		onDisk = null;
	}

	try {
		if (stylesheetIsStale(onDisk, version)) await adapter.write(path, bundledCss);
	} catch (error) {
		console.error("BrewVault could not update its styles.css", error);
	}

	swapLoadedStylesheet(plugin, bundledCss);
	new Notice(
		loaded
			? `BrewVault updated its stylesheet from version ${loaded} to ${version}.`
			: `BrewVault restored its stylesheet for version ${version}.`
	);
}

/**
 * Replaces the stale stylesheet's text in place, so it keeps its position in
 * the cascade (before themes and snippets). Obsidian removes that element
 * when the plugin unloads. If no BrewVault stylesheet was loaded at all, the
 * bundled CSS is added as a sheet this plugin removes on unload.
 */
function swapLoadedStylesheet(plugin: Plugin, bundledCss: string): void {
	const doc = activeDocument;
	const stale = Array.from(doc.head.querySelectorAll("style")).filter((element) =>
		OWN_STYLESHEET_MARK.test(element.textContent ?? "")
	);
	if (stale.length > 0) {
		stale[0].textContent = bundledCss;
		for (const extra of stale.slice(1)) extra.textContent = "";
		return;
	}
	if (typeof CSSStyleSheet === "undefined" || !("adoptedStyleSheets" in doc)) return;
	const sheet = new CSSStyleSheet();
	sheet.replaceSync(bundledCss);
	doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
	plugin.register(() => {
		doc.adoptedStyleSheets = doc.adoptedStyleSheets.filter((candidate) => candidate !== sheet);
	});
}
