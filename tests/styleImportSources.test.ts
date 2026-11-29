import assert from "node:assert/strict";
import test from "node:test";
import { Script } from "node:vm";
import {
	findRemoteResources,
	ImportCancelledError,
	prepareImportedCss,
} from "../src/themes/prepareImportedCss";
import {
	createImportedStyle,
	normalizeStoredCustomStyles,
	validateCustomStyleCss,
	type CustomStyleDefinition,
} from "../src/themes/customStyles";
import {
	assembleHomebreweryStyle,
	fetchHomebreweryStyle,
	parseHomebreweryReference,
} from "../src/themes/homebreweryThemeSource";
import {
	bytesToDataUrl,
	createCachingFetcher,
	embeddableMediaType,
	type RemoteFetcher,
} from "../src/themes/remoteResources";
import { buildPrintReadyScript } from "../src/electron/ElectronPdfExporter";
import { contentSecurityPolicy } from "../src/export/buildStandaloneHtml";

const PNG = "data:image/png;base64,iVBORw0KGgo=";

/** A fetcher over fixed responses that records what was requested. */
function fakeFetcher(
	texts: Record<string, string>,
	files: Record<string, string> = {}
): RemoteFetcher & { requested: string[] } {
	const requested: string[] = [];
	return {
		requested,
		text(url) {
			requested.push(url);
			return url in texts ? Promise.resolve(texts[url]) : Promise.reject(new Error(`404 ${url}`));
		},
		dataUrl(url) {
			requested.push(url);
			return url in files ? Promise.resolve(files[url]) : Promise.reject(new Error(`404 ${url}`));
		},
	};
}

const THEME = `
@import url('https://cdn.example/fonts.css');
.page { background-image: url(https://img.example/paper.jpg); }
.page h1 { color: red; }
`;
const FONTS = `@font-face { font-family: "Ice"; src: url("ice.woff2") format("woff2"); }`;

void test("downloading inlines imported stylesheets and embeds every web file", async () => {
	const fetcher = fakeFetcher(
		{ "https://cdn.example/fonts.css": FONTS },
		{ "https://cdn.example/ice.woff2": "data:font/woff2;base64,d09GMg==", "https://img.example/paper.jpg": PNG }
	);
	const { css, report } = await prepareImportedCss(THEME, null, { remote: "download", fetcher });
	assert.doesNotMatch(css, /@import|https:/);
	assert.match(css, /font-family: "Ice"; src: url\("data:font\/woff2/);
	assert.match(css, /\.brewvault-theme-custom \.page \{ background-image: url\("data:image\/png/);
	assert.deepEqual(report.inlinedImports, ["https://cdn.example/fonts.css"]);
	assert.deepEqual([...report.downloadedUrls].sort(), ["https://cdn.example/ice.woff2", "https://img.example/paper.jpg"]);
	assert.deepEqual(report.failedRemoteUrls, []);
	assert.equal(validateCustomStyleCss(css).valid, true);
});

void test("loading from the web keeps addresses, still inlining imports", async () => {
	const fetcher = fakeFetcher({ "https://cdn.example/fonts.css": FONTS });
	const { css, report } = await prepareImportedCss(THEME, null, { remote: "keep", fetcher });
	assert.match(css, /url\("https:\/\/cdn\.example\/ice\.woff2"\)/);
	assert.match(css, /url\(https:\/\/img\.example\/paper\.jpg\)/);
	assert.deepEqual([...report.keptRemoteUrls].sort(), ["https://cdn.example/ice.woff2", "https://img.example/paper.jpg"]);
	assert.equal(validateCustomStyleCss(css).valid, false, "offline validation refuses web URLs");
	assert.equal(validateCustomStyleCss(css, undefined, true).valid, true);
	assert.deepEqual(fetcher.requested, ["https://cdn.example/fonts.css"], "no files are downloaded");
});

void test("failed downloads are reported and their declarations dropped", async () => {
	const fetcher = fakeFetcher({ "https://cdn.example/fonts.css": FONTS });
	const { css, report } = await prepareImportedCss(THEME, null, { remote: "download", fetcher });
	assert.doesNotMatch(css, /background-image/);
	assert.doesNotMatch(css, /src:/);
	assert.match(css, /h1 \{ color: red; \}/);
	assert.deepEqual([...report.failedRemoteUrls].sort(), ["https://cdn.example/ice.woff2", "https://img.example/paper.jpg"]);
});

void test("leaving web files out never touches the network", async () => {
	const fetcher = fakeFetcher({});
	const { report } = await prepareImportedCss(THEME, null, { remote: "drop", fetcher });
	assert.deepEqual(fetcher.requested, []);
	assert.deepEqual(report.removedImports, ["https://cdn.example/fonts.css"]);
	assert.deepEqual(report.removedRemoteUrls, ["https://img.example/paper.jpg"]);
});

void test("relative paths in web stylesheets resolve against their address", async () => {
	const css = `.page { background: url("/assets/parchment.jpg"); }`;
	assert.deepEqual(findRemoteResources(css, "https://homebrewery.naturalcrit.com/share/abc123"), [
		{ url: "https://homebrewery.naturalcrit.com/assets/parchment.jpg", use: "url" },
	]);
	assert.deepEqual(findRemoteResources(THEME), [
		{ url: "https://cdn.example/fonts.css", use: "import" },
		{ url: "https://img.example/paper.jpg", use: "url" },
	]);
	assert.deepEqual(findRemoteResources(`@font-face { font-family: X; src: url(https://f.example/x.woff2); }`), [
		{ url: "https://f.example/x.woff2", use: "font-face" },
	]);
});

void test("an import with a media query stays conditional", async () => {
	const fetcher = fakeFetcher({ "https://cdn.example/print.css": ".x { color: red; }" });
	const { css } = await prepareImportedCss(`@import url("https://cdn.example/print.css") print;`, null, {
		remote: "keep",
		fetcher,
	});
	assert.match(css, /^@media print\{\.brewvault-theme-custom \.x \{ color: red; \}\}/);
});

void test("an aborted import stops with ImportCancelledError", async () => {
	const controller = new AbortController();
	controller.abort();
	await assert.rejects(
		prepareImportedCss(THEME, null, { remote: "download", fetcher: fakeFetcher({}), signal: controller.signal }),
		ImportCancelledError
	);
});

void test("the caching fetcher retries only what failed, until told to stop", async () => {
	let attempts = 0;
	const cached = createCachingFetcher({
		text: () => Promise.reject(new Error("never")),
		dataUrl: () => {
			attempts += 1;
			return attempts === 1 ? Promise.reject(new Error("offline")) : Promise.resolve(PNG);
		},
	});
	await assert.rejects(cached.dataUrl("https://a/x.png"));
	assert.equal(await cached.dataUrl("https://a/x.png"), PNG);
	assert.equal(await cached.dataUrl("https://a/x.png"), PNG);
	assert.equal(attempts, 2);

	const stopped = createCachingFetcher({ text: () => Promise.reject(new Error("down")), dataUrl: () => Promise.resolve(PNG) });
	await assert.rejects(stopped.text("https://a/y.css"));
	stopped.stopRetryingFailures();
	await assert.rejects(stopped.text("https://a/y.css"), /down/);
});

void test("downloads are embedded only as images or fonts", () => {
	const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);
	assert.equal(embeddableMediaType("https://i.imgur.com/a.png", "image/png", png), "image/png");
	assert.equal(embeddableMediaType("https://x/a", "application/octet-stream", png), "image/png");
	assert.equal(embeddableMediaType("https://x/font.woff2?v=2", null, new Uint8Array([1, 2])), "font/woff2");
	assert.equal(embeddableMediaType("https://x/a.png", "text/html", new Uint8Array([0x3c, 0x68])), null);
	assert.equal(embeddableMediaType("https://x/script.js", "text/javascript", new Uint8Array([1])), null);
	assert.equal(bytesToDataUrl(new Uint8Array([104, 105]), "image/png"), "data:image/png;base64,aGk=");
});

void test("Homebrewery share links, print links and bare ids are accepted", () => {
	const share = parseHomebreweryReference("https://homebrewery.naturalcrit.com/share/tyl4b20vH9uJ");
	assert.deepEqual(share, {
		ok: true,
		reference: { origin: "https://homebrewery.naturalcrit.com", shareId: "tyl4b20vH9uJ" },
	});
	assert.equal(parseHomebreweryReference("homebrewery.naturalcrit.com/print/tyl4b20vH9uJ?dialog=true").ok, true);
	assert.deepEqual(parseHomebreweryReference("  tyl4b20vH9uJ "), share);
	const selfHosted = parseHomebreweryReference("http://localhost:8000/share/abcdef123456");
	assert.ok(selfHosted.ok && selfHosted.reference.origin === "http://localhost:8000");

	const edit = parseHomebreweryReference("https://homebrewery.naturalcrit.com/edit/abc123def456");
	assert.ok(!edit.ok && /Share link/.test(edit.error));
	assert.equal(parseHomebreweryReference("https://example.com/").ok, false);
	assert.equal(parseHomebreweryReference("").ok, false);
	assert.equal(parseHomebreweryReference("javascript:alert(1)").ok, false);
});

const REFERENCE = { origin: "https://homebrewery.naturalcrit.com", shareId: "brew12345678" };

void test("a brew on a built-in theme is drawn over the matching bundled theme", () => {
	const phb = assembleHomebreweryStyle(REFERENCE, { title: "Frostmaiden Style", style: ".page{}", theme: "5ePHB", renderer: "V3" }, null);
	assert.deepEqual([phb.name, phb.baseTheme, phb.notes], ["Frostmaiden Style", "phb", []]);
	const dmg = assembleHomebreweryStyle(REFERENCE, { title: "", style: ".page{}", theme: "5eDMG", renderer: "V3" }, null);
	assert.deepEqual([dmg.name, dmg.baseTheme], ["Homebrewery brew12345678", "dmg"]);
	const journal = assembleHomebreweryStyle(REFERENCE, { title: "J", style: ".page{}", theme: "Journal", renderer: "V3" }, null);
	assert.equal(journal.baseTheme, "blank");
	assert.match(journal.notes[0], /Journal/);
	assert.throws(
		() => assembleHomebreweryStyle(REFERENCE, { title: "x", style: "  ", theme: "5ePHB", renderer: "V3" }, null),
		/no CSS/
	);
});

void test("a brew on a user theme includes that theme's CSS chain first", async () => {
	const fetcher = fakeFetcher({
		"https://homebrewery.naturalcrit.com/api/fetch/brew12345678": JSON.stringify({
			brew: { title: "My Adventure", style: ".brew { color: red; }", theme: "theme1234567", renderer: "V3" },
		}),
		"https://homebrewery.naturalcrit.com/api/theme/V3/theme1234567": JSON.stringify({
			styles: [
				`/* From Theme 5eDMG */\n\n@import url("/themes/V3/5eDMG/style.css");`,
				"/* From Brew: https://homebrewery.naturalcrit.com/share/theme1234567 */\n\n.theme { color: blue; }",
			],
		}),
	});
	const style = await fetchHomebreweryStyle(REFERENCE, fetcher);
	assert.equal(style.baseTheme, "dmg");
	assert.equal(style.name, "My Adventure");
	assert.ok(style.css.indexOf(".theme") < style.css.indexOf(".brew"));
	assert.doesNotMatch(style.css, /@import/);
});

void test("Homebrewery errors become readable messages", async () => {
	await assert.rejects(fetchHomebreweryStyle(REFERENCE, fakeFetcher({})), /404/);
	const html = fakeFetcher({ "https://homebrewery.naturalcrit.com/api/fetch/brew12345678": "<html>" });
	await assert.rejects(fetchHomebreweryStyle(REFERENCE, html), /could not read/);
});

void test("online styles and their source are stored and survive reload", () => {
	const imported = createImportedStyle(".brewvault-theme-custom .page { background: url(https://i.imgur.com/a.jpg); }", [], 1, {
		baseTheme: "phb",
		nameHint: "Frostmaiden Style",
		online: true,
		source: { kind: "homebrewery", ...REFERENCE },
	});
	assert.equal(imported.style.online, true);
	assert.deepEqual(normalizeStoredCustomStyles([imported.style]), [imported.style]);
	assert.throws(
		() => createImportedStyle(imported.style.css, [], 1, { baseTheme: null, nameHint: null }),
		/embedded data URLs/
	);
	const tampered = { ...imported.style, online: undefined };
	assert.deepEqual(normalizeStoredCustomStyles([tampered]), [], "an offline style may not name web files");
});

void test("updating a style keeps its id and name", () => {
	const original: CustomStyleDefinition = {
		id: "custom:3",
		name: "Renamed by me",
		css: ".brewvault-theme-custom .page { color: red; }\n",
		source: { kind: "vault", path: "Themes/frost.css" },
	};
	const other: CustomStyleDefinition = { id: "custom:4", name: "frost", css: original.css };
	const updated = createImportedStyle(".brewvault-theme-custom .page { color: blue; }", [original, other], 5, {
		baseTheme: null,
		nameHint: "frost.css",
		source: original.source,
		replaceId: "custom:3",
	});
	assert.equal(updated.style.id, "custom:3");
	assert.equal(updated.style.name, "Renamed by me");
	assert.match(updated.style.css, /blue/);
});

void test("exports allow web files only for online styles", () => {
	const offline = contentSecurityPolicy("sha256-x", false);
	assert.match(offline, /img-src data: blob:;/);
	assert.match(offline, /font-src data:;/);
	const online = contentSecurityPolicy("sha256-x", true);
	assert.match(online, /img-src data: blob: https: http:;/);
	assert.match(online, /font-src data: https: http:;/);
	assert.match(online, /connect-src 'none'/);
	assert.match(online, /script-src 'sha256-x'/);
});

void test("the print-ready script scans CSS images only for online styles", () => {
	const online = buildPrintReadyScript(true);
	assert.match(online, /if \(true\)/);
	assert.match(online, /url\\\("\(\[\^"\]\+\)"\\\)/);
	assert.doesNotThrow(() => new Script(online), "online script compiles");
	const offline = buildPrintReadyScript(false);
	assert.match(offline, /if \(false\)/);
	assert.match(offline, /return \[\];/);
	assert.doesNotThrow(() => new Script(offline), "offline script compiles");
});
