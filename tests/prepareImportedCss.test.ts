import assert from "node:assert/strict";
import test from "node:test";
import {
	describeCssImport,
	prepareImportedCss,
	resolveVaultRelativePath,
	scopeSelectorList,
} from "../src/themes/prepareImportedCss";
import {
	extractCustomStyleBase,
	importCustomStyle,
	normalizeStoredCustomStyles,
	validateCustomStyleCss,
} from "../src/themes/customStyles";
import { getThemeClassNames, setCustomThemeBaseLookup } from "../src/themes/registry";

/** Shaped like a Homebrewery user theme: remote import, :root vars, nesting, remote images. */
const HOMEBREWERY_THEME = `
/* @brewvault-theme: Test Witchlight */
@import url('https://rawcdn.githack.com/someone/styles/fonts.css');

:root {
	--Accent: #6f1f11;
}

.page {
	background-image: url(https://ik.imagekit.io/someone/PageBackground.jpg);
	&::after {
		background-image: url('https://i.imgur.com/Footer.png');
	}
	h1 { color: var(--Accent); }
}

@media print {
	.page h2, body .note { color: black; }
}

@font-face {
	font-family: "Local Font";
	src: url("fonts/Local.woff2") format("woff2");
}

.page .banner { background: url("art/banner.png?v=2") no-repeat; }
`;

void test("Homebrewery theme CSS is scoped, made local, and reported", async () => {
	const requested: string[] = [];
	const prepared = await prepareImportedCss(HOMEBREWERY_THEME, async (path) => {
		requested.push(path);
		return path.startsWith("art/") ? "data:image/png;base64,AAAA" : null;
	});

	assert.doesNotMatch(prepared.css, /@import/);
	assert.doesNotMatch(prepared.css, /https?:/);
	assert.match(prepared.css, /\.brewvault-theme-custom \{\s*--Accent/);
	assert.match(prepared.css, /\.brewvault-theme-custom \.page \{/);
	assert.match(prepared.css, /@media print \{\s*\.brewvault-theme-custom \.page h2, \.brewvault-theme-custom \.note/);
	assert.match(prepared.css, /@font-face \{\s*font-family: "Local Font"/);
	assert.match(prepared.css, /url\("data:image\/png;base64,AAAA"\) no-repeat/);
	assert.match(prepared.css, /&::after \{\s*\}/);
	assert.doesNotMatch(prepared.css, /background-image/);
	assert.doesNotMatch(prepared.css, /src:/);
	assert.match(prepared.css, /h1 \{ color: var\(--Accent\); \}/);
	assert.match(prepared.css, /@brewvault-theme: Test Witchlight/);

	assert.deepEqual(requested.sort(), ["art/banner.png?v=2", "fonts/Local.woff2"]);
	assert.deepEqual(prepared.report.removedImports, [
		"https://rawcdn.githack.com/someone/styles/fonts.css",
	]);
	assert.equal(prepared.report.removedRemoteUrls.length, 2);
	assert.deepEqual(prepared.report.missingLocalUrls, ["fonts/Local.woff2"]);
	assert.deepEqual(prepared.report.embeddedLocalUrls, ["art/banner.png?v=2"]);
	assert.equal(prepared.report.scopedSelectors, true);
});

void test("only the declaration holding a missing resource is dropped", async () => {
	const prepared = await prepareImportedCss(
		'.page{color:red;background:url("data:image/png;base64,AA") , url(https://x.test/a.png);border:1px solid}',
		null
	);
	assert.equal(prepared.css, ".brewvault-theme-custom .page{color:red;border:1px solid}");
});

void test("already-scoped BrewVault CSS passes through unchanged", async () => {
	const css = '.brewvault-theme-custom .brewPage { background: url("data:image/png;base64,AAAA"); }\n';
	const prepared = await prepareImportedCss(css, null);
	assert.equal(prepared.css, css);
	assert.equal(prepared.report.scopedSelectors, false);
});

void test("document selectors map onto the theme container", () => {
	assert.equal(scopeSelectorList(":root"), ".brewvault-theme-custom");
	assert.equal(scopeSelectorList("html body .page"), ".brewvault-theme-custom .page");
	assert.equal(scopeSelectorList("body:has(.x)"), ".brewvault-theme-custom:has(.x)");
	assert.equal(scopeSelectorList(".bodyText"), ".brewvault-theme-custom .bodyText");
	assert.equal(
		scopeSelectorList(".a:is(.b, .c), .brewvault-theme-custom .d"),
		".brewvault-theme-custom .a:is(.b, .c), .brewvault-theme-custom .d"
	);
});

void test("an imported Homebrewery theme validates and builds on 5e PHB", async () => {
	const imported = await importCustomStyle(HOMEBREWERY_THEME, [], 1, null);
	assert.equal(imported.style.name, "Test Witchlight");
	assert.equal(imported.style.baseTheme, "phb");
	assert.equal(validateCustomStyleCss(imported.style.css).valid, true);

	const plain = await importCustomStyle(
		".brewvault-theme-custom .brewPage { color: navy; }",
		[imported.style],
		1,
		null
	);
	assert.equal(plain.style.baseTheme, undefined);
});

void test("@brewvault-base overrides the inferred base theme", async () => {
	assert.equal(extractCustomStyleBase("/* @brewvault-base: dmg */"), "dmg");
	assert.equal(extractCustomStyleBase("/* @brewvault-base: none */"), null);
	assert.equal(extractCustomStyleBase(".a {}"), undefined);
	assert.throws(() => extractCustomStyleBase("/* @brewvault-base: fancy */"), /must be/);

	const imported = await importCustomStyle(
		`/* @brewvault-base: none */\n${HOMEBREWERY_THEME.replace("Test Witchlight", "No base")}`,
		[],
		1,
		null
	);
	assert.equal(imported.style.baseTheme, undefined);
});

void test("malformed source is rejected before it is rewritten", async () => {
	await assert.rejects(importCustomStyle(".page { color: red;", [], 1, null), /unbalanced/);
});

void test("stored base themes survive normalization and drive theme classes", async () => {
	const imported = await importCustomStyle(HOMEBREWERY_THEME, [], 1, null);
	const [stored] = normalizeStoredCustomStyles([
		{ ...imported.style },
	]);
	assert.equal(stored.baseTheme, "phb");
	assert.equal(
		normalizeStoredCustomStyles([{ ...imported.style, baseTheme: "fancy" }])[0].baseTheme,
		undefined
	);

	const restore = setCustomThemeBaseLookup((id) => (id === stored.id ? "phb" : null));
	try {
		assert.deepEqual(getThemeClassNames(stored.id), [
			"brewvault-theme-blank",
			"brewvault-theme-phb",
			"brewvault-theme-custom",
		]);
		assert.deepEqual(getThemeClassNames("custom:99"), ["brewvault-theme-custom"]);
	} finally {
		restore();
	}
	assert.deepEqual(getThemeClassNames(stored.id), ["brewvault-theme-custom"]);
});

void test("stylesheet-relative paths resolve inside the vault only", () => {
	assert.equal(resolveVaultRelativePath("Themes/Witch", "art/bg.png"), "Themes/Witch/art/bg.png");
	assert.equal(resolveVaultRelativePath("Themes/Witch", "../shared/a%20b.png?v=1"), "Themes/shared/a b.png");
	assert.equal(resolveVaultRelativePath("Themes", "/Assets/x.webp"), "Assets/x.webp");
	assert.equal(resolveVaultRelativePath("/", "x.png"), "x.png");
	assert.equal(resolveVaultRelativePath("Themes", "../../x.png"), null);
	assert.equal(resolveVaultRelativePath("Themes", "#filter"), null);
});

void test("the import notice groups removed resources by host", async () => {
	const { report } = await prepareImportedCss(HOMEBREWERY_THEME, null);
	const lines = describeCssImport(report, false);
	assert.ok(lines.some((line) => /1 imported stylesheet from rawcdn\.githack\.com/.test(line)));
	assert.ok(lines.some((line) => /2 web files from ik\.imagekit\.io, i\.imgur\.com/.test(line)));
	assert.ok(lines.some((line) => /choose the stylesheet from the vault/.test(line)));
	assert.deepEqual(describeCssImport({
		removedImports: [],
		inlinedImports: [],
		removedRemoteUrls: [],
		keptRemoteUrls: [],
		downloadedUrls: [],
		failedRemoteUrls: [],
		missingLocalUrls: [],
		embeddedLocalUrls: [],
		scopedSelectors: false,
	}, true), []);
});

void test("untagged styles are named after their file", async () => {
	const css = ".page { color: navy; }";
	const first = await importCustomStyle(css, [], 1, null, "Witchlight Style.css");
	assert.equal(first.style.name, "Witchlight Style");
	const again = await importCustomStyle(css, [first.style], 1, null, "Witchlight Style.css");
	assert.equal(again.style.name, "Witchlight Style (2)");
});
