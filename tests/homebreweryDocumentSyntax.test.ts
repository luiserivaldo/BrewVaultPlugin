import assert from "node:assert/strict";
import test from "node:test";
import { renderBrewDocumentHtml, stripObsidianComments } from "../src/renderer";
import { parseBrewTags } from "../src/renderer/rules/brewTags";

void test("HTML comments are hidden like Obsidian comments", () => {
	const source = "<!---\nTemplate notes\n--->\n\n{{frontCover}}\n\nText <!-- aside --> here\n\n`<!-- kept -->`";
	const html = renderBrewDocumentHtml(source);
	assert.doesNotMatch(html, /Template notes|aside|&lt;!--+(?!\s*kept)/);
	assert.match(html, /<code>&lt;!-- kept --&gt;<\/code>/);
	assert.equal(stripObsidianComments("A\n<!-- unclosed\nB"), "A");
});

void test("empty marker spans render so themes can detect them", () => {
	const html = renderBrewDocumentHtml("{{frontCover}}\n\n{{pageNumber,auto}}");
	assert.match(html, /<span class="frontCover brew-frontCover"><\/span>/);
	assert.match(html, /<span class="pageNumber brew-pageNumber auto brew-auto"><\/span>/);
});

void test("span and block tags carry styles and ids", () => {
	const html = renderBrewDocumentHtml(
		"{{color,background-color:#0098c2,opacity:100%}}\n\n{{watercolor9,top:150px,right:-20px}}\n\n{{columns:2,#credits\nText\n}}"
	);
	assert.match(html, /<span class="color brew-color" style="background-color:#0098c2;opacity:100%"><\/span>/);
	assert.match(html, /class="watercolor9 brew-watercolor9" style="top:150px;right:-20px"/);
	assert.match(html, /<div class="brewBlock" id="credits" style="columns:2">/);
});

void test("spans keep their content and nest", () => {
	const html = renderBrewDocumentHtml("{{banner HOMEBREW}} and {{a {{b x}} y}}");
	assert.match(html, /<span class="banner brew-banner">HOMEBREW<\/span>/);
	assert.match(html, /<span class="a brew-a"><span class="b brew-b">x<\/span> y<\/span>/);
});

void test("image attributes accept positioning and empty braces", () => {
	const html = renderBrewDocumentHtml(
		"![mug](mug.png) {right:20px,bottom:-60px,top:unset,height:500px,z-index:0,transform:rotate(-16deg)}\n\n![x](x.png) {}"
	);
	assert.match(html, /style="right:20px;bottom:-60px;top:unset;height:500px;z-index:0;transform:rotate\(-16deg\)"/);
	assert.doesNotMatch(html, /\{\}|\{right/);
});

void test("tags that could load resources or escape the page are refused", () => {
	for (const tags of [
		"x,background:url(a.png)",
		"x,background:image-set(a.png 1x)",
		"x,position:fixed",
		"x,onclick=alert(1)",
		"x,color:red;}",
		"x,#a,#b",
	]) {
		assert.equal(parseBrewTags(tags), null, tags);
	}
	assert.deepEqual(parseBrewTags('note,#n1,title="Hi there",color:"dark red",bg:rgba(0,0,0,0.5)'), {
		classes: ["note"],
		id: "n1",
		style: "color:dark red;bg:rgba(0,0,0,0.5)",
		attributes: [["title", "Hi there"]],
	});
	const html = renderBrewDocumentHtml("{{x,background:url(a.png) text}}");
	assert.doesNotMatch(html, /<span/);
});

void test("a small set of attribute-free HTML tags passes through", () => {
	const html = renderBrewDocumentHtml(
		"For use with <br> the <caps>*Player's Handbook*</caps>.\n\n<span onclick=\"x\">no</span> <script>no</script>"
	);
	assert.match(html, /For use with <br>\s*the <caps><em>Player’s Handbook<\/em><\/caps>\./);
	assert.match(html, /&lt;span onclick=“x”&gt;no&lt;\/span&gt;/);
	assert.match(html, /&lt;script&gt;no&lt;\/script&gt;/);
});

void test("web images can be turned off so rendering contacts no website", () => {
	const source = "![Frozen lake](https://i.imgur.com/lake.png) and ![](https://x.example/a.png)";
	const shown = renderBrewDocumentHtml(source);
	assert.match(shown, /<img src="https:\/\/i\.imgur\.com\/lake\.png" alt="Frozen lake">/);
	const hidden = renderBrewDocumentHtml(source, { webImages: false });
	assert.doesNotMatch(hidden, /<img/);
	assert.match(hidden, /<span class="brewvault-web-image-off">Frozen lake<\/span>/);
	assert.match(hidden, /<span class="brewvault-web-image-off">Web image<\/span>/);
});
