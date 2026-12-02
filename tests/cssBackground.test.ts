import assert from "node:assert/strict";
import test from "node:test";
import { isTransparentCssColor, paintsOwnBackground } from "../src/themes/cssBackground";

void test("transparent colours are recognised in every computed form", () => {
	for (const value of ["transparent", "rgba(0, 0, 0, 0)", "rgb(0 0 0 / 0)", "rgba(255, 255, 255, 0.0)", ""]) {
		assert.equal(isTransparentCssColor(value), true, value);
	}
});

void test("visible colours are not transparent", () => {
	for (const value of ["rgb(238, 229, 206)", "rgba(0, 0, 0, 0.5)", "rgb(0 0 0 / 0.1)", "#fff"]) {
		assert.equal(isTransparentCssColor(value), false, value);
	}
});

void test("a block paints its own background with an image or a visible colour", () => {
	assert.equal(paintsOwnBackground("rgba(0, 0, 0, 0)", 'url("parchment.jpg")'), true);
	assert.equal(paintsOwnBackground("rgb(242, 229, 181)", "none"), true);
	assert.equal(paintsOwnBackground("rgba(0, 0, 0, 0)", "none"), false);
});
