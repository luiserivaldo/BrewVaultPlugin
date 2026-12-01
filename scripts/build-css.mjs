import esbuild from "esbuild";
import { buildHomebreweryCss } from "./build-homebrewery-css.mjs";
import { readFileSync, writeFileSync } from "node:fs";

export const CSS_COMPATIBILITY_CONTROL =
	"/* stylelint-disable plugin/no-unsupported-browser-features -- Homebrewery requires fixed-page columns and basic first-line indentation. */\n";

/**
 * Standalone CSS build step. The control comment records two intentional,
 * layout-critical Homebrewery features so Obsidian's compatibility scanner
 * does not repeatedly report partial-support notices for them.
 */
export async function buildCss(prod = false) {
	await buildHomebreweryCss();
	await esbuild.build({
		entryPoints: ["styles/index.css"],
		bundle: true,
		outfile: "styles.css",
		loader: {
			".jpeg": "dataurl",
			".jpg": "dataurl",
			".png": "dataurl",
			".svg": "dataurl",
			".webp": "dataurl",
			".woff": "dataurl",
			".woff2": "dataurl",
		},
		minify: prod,
		logLevel: "silent",
	});

	const cssContent = shareRepeatedImages(readFileSync("styles.css", "utf8"));
	writeFileSync("styles.css", CSS_COMPATIBILITY_CONTROL + versionStamp() + cssContent);
}

/**
 * Stamps the stylesheet with the plugin version. BrewVault compares it with
 * the running version at startup and repairs a styles.css that an update or
 * vault sync left behind (src/obsidian/stylesheetRepair.ts). It comes first,
 * before the large shared-image block, so it can be found cheaply.
 */
export function versionStamp() {
	const { version } = JSON.parse(readFileSync("package.json", "utf8"));
	return `body{--brewvault-styles-version:"${version}"}\n`;
}

/**
 * esbuild embeds an image once per `url()` that names it, and Homebrewery's
 * theme sources plus BrewVault's overrides name several (parchment,
 * watercolors, borders) more than once. Each repeated image is defined once
 * as a custom property on :root and referenced with var(). Fonts are left
 * alone because @font-face cannot use var().
 */
export function shareRepeatedImages(css) {
	const pattern = /url\((["']?)(data:image\/[\w+.-]+;base64,[A-Za-z0-9+/=]+)\1\)/g;
	const counts = new Map();
	for (const match of css.matchAll(pattern)) counts.set(match[2], (counts.get(match[2]) ?? 0) + 1);

	const names = new Map();
	for (const [dataUrl, count] of counts) {
		if (count > 1) names.set(dataUrl, `--brewvault-image-${names.size + 1}`);
	}
	if (names.size === 0) return css;

	const replaced = css.replace(pattern, (whole, _quote, dataUrl) =>
		names.has(dataUrl) ? `var(${names.get(dataUrl)})` : whole
	);
	const definitions = [...names].map(([dataUrl, name]) => `${name}:url("${dataUrl}")`).join(";");
	return `:root{${definitions}}\n${replaced}`;
}

// Allow `node scripts/build-css.mjs` directly.
if (import.meta.url === `file://${process.argv[1]}`) {
	await buildCss(process.argv[2] === "production");
}
