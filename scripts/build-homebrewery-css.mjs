import less from "less";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { createJiti } from "jiti";

/**
 * Compiles Homebrewery's own V3 theme sources (vendor/homebrewery/V3) into
 * CSS that BrewVault layers underneath its hand-tuned theme files:
 *
 * - every selector is scoped to the theme's class (`.brewvault-theme-phb`),
 *   with `:root`, `html` and `body` mapped to that element;
 * - `/assets/...` URLs point at the vendored files, which esbuild then embeds
 *   as data URLs; references to files that are not vendored are dropped;
 * - Homebrewery's @font-face rules are left out, because styles/homebrewery/
 *   fonts.css already declares the same families from the same files.
 *
 * Output goes to styles/homebrewery/upstream/ (generated, not committed).
 */
const ROOT = process.cwd();
const VENDOR = join(ROOT, "vendor/homebrewery");
const OUTPUT = join(ROOT, "styles/homebrewery/upstream");

const THEMES = [
	{ id: "blank", source: "Blank" },
	{ id: "phb", source: "5ePHB" },
	{ id: "dmg", source: "5eDMG" },
];

export async function buildHomebreweryCss() {
	const jiti = createJiti(import.meta.url);
	const { scopeStylesheet } = await jiti.import(join(ROOT, "src/themes/prepareImportedCss.ts"));
	mkdirSync(OUTPUT, { recursive: true });

	for (const theme of THEMES) {
		const file = join(VENDOR, "V3", theme.source, "style.less");
		// Upstream imports are written relative to the Homebrewery repository
		// root ("./themes/assets/assets.less"); the vendor folder mirrors
		// themes/ without that prefix.
		// Font imports are skipped: fonts.css declares the families BrewVault
		// bundles, and icon fonts are not supported.
		const source = readFileSync(file, "utf8")
			.replace(/^@import[^;]*\/fonts\/[^;]*;\s*$/gm, "")
			.replace(/(['"])\.\/themes\//g, `$1${VENDOR}/`);
		const result = await less.render(source, {
			filename: file,
			rewriteUrls: "off",
			math: "parens-division",
		});

		const css = localizeAssets(withoutFontFaces(result.css), OUTPUT);
		const scoped = scopeStylesheet(css, `brewvault-theme-${theme.id}`);
		writeFileSync(
			join(OUTPUT, `${theme.id}.css`),
			`/* Generated from vendor/homebrewery/V3/${theme.source}/style.less by scripts/build-homebrewery-css.mjs. Do not edit. */\n${scoped}`
		);
	}
}

function withoutFontFaces(css) {
	return css.replace(/@font-face\s*\{[^}]*\}/g, "");
}

/** Points `/assets/x` at vendor/homebrewery/assets/x; drops declarations using files that are not vendored. */
function localizeAssets(css, outputDir) {
	const localized = css.replace(/url\((['"]?)\/assets\/([^'")]+)\1\)/g, (whole, _quote, asset) => {
		const path = join(VENDOR, "assets", asset);
		if (!existsSync(path)) return whole;
		return `url("${relative(outputDir, path).split("\\").join("/")}")`;
	});
	return localized.replace(/[\w-]+\s*:[^;{}]*url\((['"]?)\/assets\/[^;{}]*;?/g, "");
}

if (import.meta.url === `file://${process.argv[1]}`) {
	await buildHomebreweryCss();
	process.stdout.write(`Wrote ${THEMES.map((theme) => `${theme.id}.css`).join(", ")} to ${relative(ROOT, OUTPUT)}\n`);
}

