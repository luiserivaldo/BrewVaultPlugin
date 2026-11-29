import type { BrewPage } from "./types";
import type { BrewTheme } from "../settings/types";
import { getThemeClassNames } from "../themes/registry";
import { appendRenderedHtml } from "./renderedHtml";

export interface PaginationOptions {
	theme: BrewTheme;
	pageWidthPx: number;
	pageHeightPx: number;
}

/** What decides whether a page's columns hold more than fits. */
export interface ColumnLayout {
	/** The column wrapper's scroll and client height. */
	readonly scrollHeight: number;
	readonly clientHeight: number;
	/** The x position where the wrapper's last column ends. */
	readonly columnsRight: number;
	/** The x position where each fragment of in-flow content starts. */
	readonly fragmentLefts: readonly number[];
}

export interface ImageReadinessTarget {
	readonly complete: boolean;
	decode?: () => Promise<void>;
	addEventListener?: (type: "load" | "error", listener: () => void) => void;
	removeEventListener?: (type: "load" | "error", listener: () => void) => void;
}

export interface TimerHost {
	setTimeout(callback: () => void, timeoutMs: number): unknown;
	clearTimeout(handle: unknown): void;
}

const IMAGE_READY_TIMEOUT_MS = 3_000;
const BROWSER_TIMER_HOST: TimerHost = {
	setTimeout: (callback, timeoutMs) => window.setTimeout(callback, timeoutMs),
	clearTimeout: (handle) => window.clearTimeout(handle as number),
};

/**
 * Converts explicitly-delimited renderer pages into physical pages by measuring
 * them with the same CSS used by preview/export. The source Markdown is never
 * changed: automatic breaks exist only in the rendered page array, equivalent
 * to inserting virtual `\\page` markers at safe top-level block boundaries.
 *
 * This deliberately splits only between top-level rendered blocks. It avoids
 * tearing tables, lists, callouts, and other structured blocks in half. A
 * single block that is taller/wider than a whole page is left intact so the
 * caller can surface it as an unavoidable overflow instead of corrupting it.
 */
export async function paginateBrewPages(
	pages: BrewPage[],
	options: PaginationOptions
): Promise<BrewPage[]> {
	if (typeof document === "undefined" || !document.body) return pages;

	await settleFontLoading(document.fonts);

	const host = createDiv({
		cls: [
			"brewvault-pages",
			...getThemeClassNames(options.theme),
			"brewvault-measure-pages",
		],
	});
	host.setCssProps({
		"--brew-page-width": `${options.pageWidthPx}px`,
		"--brew-page-height": `${options.pageHeightPx}px`,
	});
	document.body.appendChild(host);

	const output: BrewPage[] = [];

	try {
		for (const explicitPage of pages) {
			const source = createDiv();
			appendRenderedHtml(source, explicitPage.html);
			const nodes = Array.from(source.childNodes).filter(
				(node) => node.nodeType !== Node.TEXT_NODE || (node.textContent ?? "").trim().length > 0
			);

			let measurementPage = createMeasurementPage(host);
			let columnWrapper = getColumnWrapper(measurementPage);
			let hasContent = false;

			for (const node of nodes) {
				const clone = node.cloneNode(true);
				columnWrapper.appendChild(clone);
				await waitForImages(clone);
				// Bundled font faces load only once text first uses them, so a
				// block that introduces a new face (a bold run, a heading font)
				// would otherwise be measured with fallback metrics. Laying the
				// page out starts those loads; wait for them before measuring.
				measurementPage.getBoundingClientRect();
				await settleFontLoading(document.fonts);

				if (pageOverflows(measurementPage) && hasContent) {
					columnWrapper.removeChild(clone);
					pushMeasuredPage(output, measurementPage);
					measurementPage.remove();

					measurementPage = createMeasurementPage(host);
					columnWrapper = getColumnWrapper(measurementPage);
					columnWrapper.appendChild(clone);
				}

				hasContent = true;
			}

			// Keep explicit blank pages as real pages.
			pushMeasuredPage(output, measurementPage);
			measurementPage.remove();
		}
	} finally {
		host.remove();
	}

	return output.map((page, index) => ({ ...page, index: index + 1 }));
}

function createMeasurementPage(host: HTMLElement): HTMLElement {
	const page = createDiv({ cls: "page brewPage brewPageMeasurement" });
	page.createDiv({ cls: "columnWrapper" });
	host.appendChild(page);
	return page;
}

function getColumnWrapper(page: HTMLElement): HTMLElement {
	const wrapper = page.querySelector<HTMLElement>(":scope > .columnWrapper");
	if (!wrapper) throw new Error("BrewVault measurement page is missing its column wrapper.");
	return wrapper;
}

/** True when `page`'s in-flow content does not fit its columns. */
export function pageOverflows(page: HTMLElement): boolean {
	const wrapper = page.querySelector<HTMLElement>(":scope > .columnWrapper");
	if (!wrapper) return false;
	return measureInFlow(page, () => columnLayoutOverflows(readColumnLayout(wrapper)));
}

function readColumnLayout(wrapper: HTMLElement): ColumnLayout {
	const bounds = wrapper.getBoundingClientRect();
	const scale = wrapper.offsetWidth > 0 ? bounds.width / wrapper.offsetWidth : 1;
	const fragmentLefts: number[] = [];
	for (const child of Array.from(wrapper.children)) {
		for (const rect of Array.from(child.getClientRects())) fragmentLefts.push(rect.left);
	}
	return {
		scrollHeight: wrapper.scrollHeight,
		clientHeight: wrapper.clientHeight,
		columnsRight: bounds.left + wrapper.clientWidth * scale,
		fragmentLefts,
	};
}

/**
 * Runs `measure` with absolutely and fixed-positioned elements inside `root`
 * taken out of layout. Such elements do not take up room in the text flow,
 * but their boxes still count toward scroll sizes: Homebrewery themes place
 * cover art, decals and rotated credits this way, often deliberately past the
 * page edge where the page clips them. Counting them would push the content
 * that holds them onto a page of its own. Hiding them cannot move in-flow
 * content, so the measurement is otherwise unchanged.
 */
export function measureInFlow<T>(root: HTMLElement, measure: () => T): T {
	const hidden: HTMLElement[] = [];
	for (const element of Array.from(root.querySelectorAll<HTMLElement>("*"))) {
		if (hidden.some((ancestor) => ancestor.contains(element))) continue;
		const position = getComputedStyle(element).position;
		if (position === "absolute" || position === "fixed") hidden.push(element);
	}
	for (const element of hidden) element.classList.add(OUT_OF_FLOW_MEASURE_CLASS);
	try {
		return measure();
	} finally {
		for (const element of hidden) element.classList.remove(OUT_OF_FLOW_MEASURE_CLASS);
	}
}

/** Defined in styles/base.css as `display: none !important`. */
const OUT_OF_FLOW_MEASURE_CLASS = "brewvault-measure-out-of-flow";

/**
 * With CSS columns of fixed height, content that no longer fits flows into an
 * extra column to the right of the page's columns; a `column-span: all`
 * element that is too tall overflows downward instead. Only those two count.
 * Content that deliberately bleeds sideways (a PHB monster frame's border, a
 * Homebrewery theme's full-width cover heading with negative margins) starts
 * inside a column, so it does not start a new page.
 */
export function columnLayoutOverflows(layout: ColumnLayout): boolean {
	return (
		layout.scrollHeight > layout.clientHeight + 1 ||
		layout.fragmentLefts.some((left) => left >= layout.columnsRight - 1)
	);
}

/** The part of `document.fonts` that pagination depends on. */
export interface FontLoadingSet {
	readonly status: "loading" | "loaded";
	readonly ready: Promise<unknown>;
}

/**
 * Waits for font faces that are currently loading. Resolves at once when none
 * are, so measuring a block that needs no new face costs nothing extra.
 */
export async function settleFontLoading(fonts: FontLoadingSet | undefined): Promise<void> {
	if (!fonts || fonts.status !== "loading") return;
	try {
		await fonts.ready;
	} catch {
		// Font readiness is an optimization; pagination still works with fallbacks.
	}
}

async function waitForImages(root: Node): Promise<void> {
	if (root.nodeType !== Node.ELEMENT_NODE) return;

	const element = root as Element;
	const images = Array.from(element.querySelectorAll<HTMLImageElement>("img"));
	if (element.tagName === "IMG") images.unshift(element as HTMLImageElement);
	await Promise.all(images.map((image) => waitForImageReadiness(image)));
}

export async function waitForImageReadiness(
	image: ImageReadinessTarget,
	timeoutMs = IMAGE_READY_TIMEOUT_MS,
	timerHost: TimerHost = BROWSER_TIMER_HOST
): Promise<void> {
	if (image.decode) {
		const decoded = await settlesWithin(image.decode(), timeoutMs, timerHost);
		if (decoded || image.complete) return;
	} else if (image.complete) {
		return;
	}

	if (!image.addEventListener || !image.removeEventListener) return;

	await new Promise<void>((resolve) => {
		let timeoutId: unknown;
		const finish = (): void => {
			timerHost.clearTimeout(timeoutId);
			image.removeEventListener?.("load", finish);
			image.removeEventListener?.("error", finish);
			resolve();
		};

		image.addEventListener?.("load", finish);
		image.addEventListener?.("error", finish);
		timeoutId = timerHost.setTimeout(finish, timeoutMs);
	});
}

async function settlesWithin(
	promise: Promise<void>,
	timeoutMs: number,
	timerHost: TimerHost
): Promise<boolean> {
	return new Promise((resolve) => {
		let settled = false;
		const finish = (result: boolean): void => {
			if (settled) return;
			settled = true;
			timerHost.clearTimeout(timeoutId);
			resolve(result);
		};
		const timeoutId = timerHost.setTimeout(() => finish(false), timeoutMs);
		void promise.then(() => finish(true), () => finish(false));
	});
}

function pushMeasuredPage(output: BrewPage[], page: HTMLElement): void {
	output.push({ html: page.innerHTML.trim(), index: output.length + 1 });
}
