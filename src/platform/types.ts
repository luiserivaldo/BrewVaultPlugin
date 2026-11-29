import type { MobilePdfMethod } from "../settings/types";

export type BrewVaultPlatform = "desktop" | "mobile";

export interface ExportRequest {
	readonly html: string;
	readonly basename: string;
	readonly pageWidthPx: number;
	readonly pageHeightPx: number;
	/** Mobile method for this export only; the saved setting applies when omitted. */
	readonly mobilePdfMethod?: MobilePdfMethod;
	/** Called as pages finish when a backend renders them one at a time. */
	readonly onProgress?: (renderedPages: number, totalPages: number) => void;
	/** The document's style loads images and fonts from the web. */
	readonly loadsFromWeb?: boolean;
	/**
	 * Asked when some of those web files could not be loaded; resolving to
	 * false cancels the export with an ExportCancelledError.
	 */
	readonly confirmUnavailableResources?: (resources: readonly string[]) => Promise<boolean>;
}

/** The user cancelled an export, for example after files failed to load. */
export class ExportCancelledError extends Error {
	constructor() {
		super("Export cancelled.");
		this.name = "ExportCancelledError";
	}
}

export type ExportResult =
	| { readonly kind: "pdf"; readonly bytes: ArrayBuffer }
	| {
			readonly kind: "html-handoff";
			readonly html: string;
			readonly suggestedName: string;
	  }
	| { readonly kind: "unsupported"; readonly reason: string };

export interface ExportBackend {
	readonly platform: BrewVaultPlatform;
	readonly supportsDirectPdf: boolean;
	export(request: ExportRequest): Promise<ExportResult>;
	dispose(): void;
}

export interface BackendLoaders {
	loadDesktop(): Promise<ExportBackend>;
	loadMobile(): Promise<ExportBackend>;
}
