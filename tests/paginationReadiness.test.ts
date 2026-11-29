import assert from "node:assert/strict";
import test from "node:test";
import {
	clearTimeout as clearNodeTimeout,
	setTimeout as setNodeTimeout,
} from "node:timers";
import {
	columnLayoutOverflows,
	settleFontLoading,
	type TimerHost,
	waitForImageReadiness,
} from "../src/renderer/paginateDom";

const nodeTimerHost: TimerHost = {
	setTimeout: (callback, timeoutMs) => setNodeTimeout(callback, timeoutMs),
	clearTimeout: (handle) =>
		clearNodeTimeout(handle as ReturnType<typeof setNodeTimeout>),
};

const COLUMNS = { scrollHeight: 928, clientHeight: 928, columnsRight: 744 };

void test("content starting past the last column overflows", () => {
	// Two 8cm columns end at x=744; a third column would start near x=1088.
	assert.equal(columnLayoutOverflows({ ...COLUMNS, fragmentLefts: [72, 412, 1088] }), true);
});

void test("content that bleeds sideways from inside a column does not overflow", () => {
	// A PHB monster frame in column 2 (6px border bleed), or a Homebrewery
	// cover heading 816px wide with -72px margins: both start inside a column.
	assert.equal(columnLayoutOverflows({ ...COLUMNS, fragmentLefts: [72, 406, 0] }), false);
});

void test("a full-width block taller than the page overflows by a pixel or more", () => {
	assert.equal(
		columnLayoutOverflows({ ...COLUMNS, scrollHeight: 930, fragmentLefts: [72] }),
		true
	);
});

void test("waits for an embedded image to decode before measuring", async () => {
	let decoded = false;
	await waitForImageReadiness({
		complete: false,
		decode: async () => {
			decoded = true;
		},
	}, 100, nodeTimerHost);

	assert.equal(decoded, true);
});

void test("falls back to image load events when decode is unavailable", async () => {
	const listeners = new Map<string, () => void>();
	const waiting = waitForImageReadiness(
		{
			complete: false,
			addEventListener: (type, listener) => listeners.set(type, listener),
			removeEventListener: (type) => listeners.delete(type),
		},
		100,
		nodeTimerHost
	);

	listeners.get("load")?.();
	await waiting;
	assert.equal(listeners.size, 0);
});

void test("waits for font faces that are still loading before measuring", async () => {
	let loaded = false;
	const ready = new Promise<void>((resolve) => setNodeTimeout(() => {
		loaded = true;
		resolve();
	}, 5));
	await settleFontLoading({ status: "loading", ready });
	assert.equal(loaded, true);
});

void test("does not wait when no font face is loading", async () => {
	const never = new Promise<never>(() => undefined);
	await settleFontLoading({ status: "loaded", ready: never });
	await settleFontLoading(undefined);
});
