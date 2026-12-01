import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
	findStylesheetVersion,
	parseStylesheetVersion,
	stylesheetIsStale,
} from "../src/themes/stylesheetVersion";

void test("computed stamps are read with or without quotes", () => {
	assert.equal(parseStylesheetVersion(' "0.10.2"'), "0.10.2");
	assert.equal(parseStylesheetVersion("'1.0.0'"), "1.0.0");
	assert.equal(parseStylesheetVersion("0.9.3"), "0.9.3");
	assert.equal(parseStylesheetVersion(""), null);
	assert.equal(parseStylesheetVersion(undefined), null);
	assert.equal(parseStylesheetVersion('"latest"'), null);
});

void test("a missing or older stylesheet is stale; the same or newer is not", () => {
	assert.equal(stylesheetIsStale(null, "0.10.2"), true, "pre-stamp releases have no version");
	assert.equal(stylesheetIsStale("0.9.3", "0.10.2"), true, "0.9 is older than 0.10, not newer");
	assert.equal(stylesheetIsStale("0.10.1", "0.10.2"), true);
	assert.equal(stylesheetIsStale("0.10.2", "0.10.2"), false);
	assert.equal(stylesheetIsStale("0.11.0", "0.10.2"), false, "sync may deliver styles.css first");
	assert.equal(stylesheetIsStale("1.0.0", "0.10.2"), false);
	assert.equal(stylesheetIsStale(null, "not-a-version"), false, "never act on an unknown version");
});

void test("the stamp is found near the top of the stylesheet only", () => {
	assert.equal(findStylesheetVersion('/* c */\nbody{--brewvault-styles-version:"0.10.2"}\n.x{}'), "0.10.2");
	assert.equal(findStylesheetVersion(".brewvault-root{height:100%}"), null);
	assert.equal(
		findStylesheetVersion(`${"a".repeat(5000)}body{--brewvault-styles-version:"0.10.2"}`),
		null
	);
});

void test("the built styles.css carries the package version", async () => {
	const [css, pkg] = await Promise.all([readFile("styles.css", "utf8"), readFile("package.json", "utf8")]);
	const { version } = JSON.parse(pkg) as { version: string };
	assert.equal(findStylesheetVersion(css), version);
	assert.match(css, /\.brewvault-root\s*\{/, "repair recognises the loaded stylesheet by this rule");
});
