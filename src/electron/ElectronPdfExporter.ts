import { copyValidatedPdf } from "../export/pdfBytes";

const PDF_EXPORT_TIMEOUT_MS = 30_000;

export const ELECTRON_PDF_PRINT_OPTIONS = Object.freeze({
	displayHeaderFooter: false,
	landscape: false,
	margins: { top: 0, bottom: 0, left: 0, right: 0 },
	pageSize: "Letter",
	preferCSSPageSize: true,
	printBackground: true,
});

interface ElectronRemote {
	BrowserWindow: new (options: Record<string, unknown>) => ElectronBrowserWindow;
}

interface ElectronBrowserWindow {
	destroy(): void;
	isDestroyed(): boolean;
	loadURL(url: string): Promise<void>;
	webContents: ElectronWebContents;
}

interface ElectronWebContents {
	executeJavaScript<T>(code: string): Promise<T>;
	isDestroyed(): boolean;
	printToPDF(options: Record<string, unknown>): Promise<Uint8Array>;
	setWindowOpenHandler(
		handler: () => { action: "deny" }
	): void;
}

export interface PrintOptions {
	/**
	 * Wait for the web images and fonts an online style uses and report the
	 * ones that failed. Offline documents have none, so the scan is skipped.
	 */
	readonly checkWebResources?: boolean;
	/** Called with the files that failed; rejecting cancels the export. */
	readonly confirmUnavailable?: (resources: readonly string[]) => Promise<void>;
}

interface ObsidianElectronWindow extends Window {
	electron?: {
		remote?: ElectronRemote;
	};
}

/**
 * Narrow boundary around Obsidian desktop's bundled Electron runtime.
 * Rendered documents run in an isolated hidden BrowserWindow and the window is
 * always destroyed on success, failure, timeout, or plugin unload.
 */
export class ElectronPdfExporter {
	private readonly activeWindows = new Set<ElectronBrowserWindow>();
	private disposed = false;

	async renderHtmlToPdf(html: string, options: PrintOptions = {}): Promise<ArrayBuffer> {
		if (this.disposed) {
			throw new Error("BrewVault PDF exporter is unavailable after plugin unload.");
		}

		const remote = getElectronRemote();
		const printWindow = new remote.BrowserWindow({
			show: false,
			width: 816,
			height: 1056,
			skipTaskbar: true,
			webPreferences: {
				contextIsolation: true,
				devTools: false,
				nodeIntegration: false,
				partition: createEphemeralPartitionName(),
				sandbox: true,
				webSecurity: true,
			},
		});
		this.activeWindows.add(printWindow);

		try {
			printWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));

			// The document is written into a blank page rather than loaded from a
			// `data:` URL: Chromium rejects URLs over about 2 MB (ERR_INVALID_URL),
			// and the inlined theme alone is most of that.
			await withTimeout(
				printWindow.loadURL("about:blank"),
				PDF_EXPORT_TIMEOUT_MS,
				"loading the print renderer"
			);
			ensureUsable(printWindow);

			await withTimeout(
				printWindow.webContents.executeJavaScript<void>(buildDocumentWriteScript(html)),
				PDF_EXPORT_TIMEOUT_MS,
				"loading the document into the print renderer"
			);
			ensureUsable(printWindow);

			const unavailable = await withTimeout(
				printWindow.webContents.executeJavaScript<unknown>(
					buildPrintReadyScript(options.checkWebResources === true)
				),
				PDF_EXPORT_TIMEOUT_MS,
				"waiting for print resources"
			);
			ensureUsable(printWindow);
			const missing = Array.isArray(unavailable)
				? unavailable.filter((entry): entry is string => typeof entry === "string")
				: [];
			if (missing.length > 0 && options.confirmUnavailable) {
				await options.confirmUnavailable(missing);
				ensureUsable(printWindow);
			}

			const pdfBytes = await withTimeout(
				printWindow.webContents.printToPDF(ELECTRON_PDF_PRINT_OPTIONS),
				PDF_EXPORT_TIMEOUT_MS,
				"generating the PDF"
			);

			return copyValidatedPdf(pdfBytes);
		} finally {
			this.activeWindows.delete(printWindow);
			destroyWindow(printWindow);
		}
	}

	dispose(): void {
		this.disposed = true;
		for (const printWindow of this.activeWindows) {
			destroyWindow(printWindow);
		}
		this.activeWindows.clear();
	}
}

/**
 * Script that replaces a blank page's contents with `html`. The document is a
 * JSON string literal, which keeps any markup, Unicode, or `</script>` in it
 * inert until `document.write` parses it.
 */
export function buildDocumentWriteScript(html: string): string {
	return `document.open();document.write(${JSON.stringify(html)});document.close();`;
}

/**
 * Waits until the document, its fonts and its images have loaded, and
 * resolves to the web resources that failed. With `checkWebResources`, the
 * CSS images an online style names (page backgrounds, masks, borders) are
 * loaded too: Chromium does not count them in `document.images`, so without
 * this a PDF could be printed before a remote page texture arrived.
 */
export function buildPrintReadyScript(checkWebResources: boolean): string {
	return `
(async () => {
	if (document.readyState !== "complete") {
		await new Promise((resolve) => window.addEventListener("load", resolve, { once: true }));
	}
	const failed = [];
	const settle = (image, url) => new Promise((resolve) => {
		const timer = setTimeout(() => { failed.push(url); resolve(); }, 20000);
		image.addEventListener("load", () => { clearTimeout(timer); resolve(); }, { once: true });
		image.addEventListener("error", () => { clearTimeout(timer); failed.push(url); resolve(); }, { once: true });
	});
	if (${checkWebResources ? "true" : "false"}) {
		const urls = new Set();
		const properties = ["background-image", "mask-image", "-webkit-mask-image", "border-image-source", "list-style-image", "content"];
		for (const element of document.querySelectorAll("body *")) {
			for (const pseudo of [null, "::before", "::after"]) {
				const style = getComputedStyle(element, pseudo);
				for (const property of properties) {
					for (const match of style.getPropertyValue(property).matchAll(/url\\("([^"]+)"\\)/g)) {
						if (/^https?:/i.test(match[1])) urls.add(match[1]);
					}
				}
			}
		}
		await Promise.all(Array.from(urls, (url) => {
			const image = new Image();
			const done = settle(image, url);
			image.src = url;
			return done;
		}));
	}
	await Promise.all(Array.from(document.images).map((image) => {
		if (image.complete) {
			if (image.naturalWidth === 0 && /^https?:/i.test(image.currentSrc || image.src)) failed.push(image.currentSrc || image.src);
			return Promise.resolve();
		}
		return settle(image, image.currentSrc || image.src);
	}));
	if (document.fonts && document.fonts.ready) {
		await document.fonts.ready;
		for (const font of document.fonts) {
			if (font.status === "error") failed.push("Font: " + font.family.replace(/^["']|["']$/g, ""));
		}
	}
	return ${checkWebResources ? "Array.from(new Set(failed))" : "[]"};
})()
`;
}

function getElectronRemote(): ElectronRemote {
	const electronWindow = window as ObsidianElectronWindow;
	const remote = electronWindow.electron?.remote;
	if (!remote?.BrowserWindow) {
		throw new Error(
			"BrewVault could not access Obsidian desktop's Electron BrowserWindow API."
		);
	}
	return remote;
}

function createEphemeralPartitionName(): string {
	return `brewvault-print-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function ensureUsable(printWindow: ElectronBrowserWindow): void {
	if (printWindow.isDestroyed() || printWindow.webContents.isDestroyed()) {
		throw new Error("BrewVault's print renderer closed before PDF generation finished.");
	}
}

function destroyWindow(printWindow: ElectronBrowserWindow): void {
	if (!printWindow.isDestroyed()) {
		printWindow.destroy();
	}
}

async function withTimeout<T>(
	operation: Promise<T>,
	timeoutMs: number,
	description: string
): Promise<T> {
	let timeoutHandle: number | undefined;
	const timeout = new Promise<never>((_, reject) => {
		timeoutHandle = window.setTimeout(() => {
			reject(new Error(`Timed out while ${description}.`));
		}, timeoutMs);
	});

	try {
		return await Promise.race([operation, timeout]);
	} finally {
		if (timeoutHandle !== undefined) window.clearTimeout(timeoutHandle);
	}
}
