import type { EditorView } from "@codemirror/view";
import {
	MarkdownView,
	Notice,
	normalizePath,
	Platform,
	Plugin,
	TFile,
	TFolder,
	WorkspaceLeaf,
} from "obsidian";
import {
	BrewVaultSettings,
	BrewTheme,
	DEFAULT_SETTINGS,
	type MobilePdfMethod,
	normalizeStoredSettings,
} from "./settings/types";
import { BrewVaultSettingTab } from "./settings/SettingTab";
import { HomebreweryView, HOMEBREWERY_VIEW_TYPE } from "./view/HomebreweryView";
import { paginateBrewPages } from "./renderer/paginateDom";
import { buildStandaloneHtml } from "./export/buildStandaloneHtml";
import { allocateExportPath, toExportBasename } from "./export/allocateExportPath";
import { BUNDLED_THEME_CSS as UNCHECKED_THEME_CSS } from "virtual:brewvault-theme-css";
import { refreshBlockDisplay } from "./editor/blockLabels";
import { homebreweryTagPreviewExtension } from "./editor/homebreweryTagPreview";
import { homebreweryBlockFoldService } from "./editor/homebreweryBlockFolding";
import { detectPlatform } from "./platform/detectPlatform";
import { createBackendProvider } from "./platform/createBackendProvider";
import type { ExportBackendProvider } from "./platform/ExportBackendProvider";
import { ExportCancelledError } from "./platform/types";
import { MobilePdfHandoffModal } from "./ui/MobilePdfHandoffModal";
import { renderNotePages, type RenderedNotePages } from "./obsidian/renderNotePages";
import type { BrewPage } from "./renderer/types";
import { findCustomStyle, type CustomStyleSubmission } from "./themes/customStyles";
import { askChoice, ImportStyleModal } from "./ui/StyleImportModals";
import { runStyleImport, type StyleImportHost } from "./ui/styleImportFlow";
import type { ManageStylesHost } from "./ui/ManageStylesModal";
import { setCustomThemeBaseLookup } from "./themes/registry";
import { repairStaleStylesheet } from "./obsidian/stylesheetRepair";
import { registerInsertSnippetCommands, syncEditionBlockCommands } from "./commands/insertSnippet";
import { openBookContents, registerBookCommands } from "./commands/bookCommands";
import { registerTocCommands } from "./commands/tocCommands";
import { registerTocNavigation } from "./obsidian/tocNavigation";
import { mountBrewMarkdown } from "./obsidian/brewBlockEmbed";
import { registerMonsterBlockReading } from "./obsidian/monsterBlockReading";
import { monsterBlockPreviewExtension } from "./editor/monsterBlockPreview";
import type { Edition } from "./snippets/catalog";
import { NOTE_EDITION_PROPERTY, resolveNoteEdition } from "./snippets/noteEdition";
import { readNoteFrontmatter } from "./obsidian/readNoteFrontmatter";
import {
	pageDimensions,
	type ExportOptions,
	type PartialExportOptions,
} from "./exportOptions/options";
import {
	formatInvalidPropertiesMessage,
	parseNoteExportOptions,
	type InvalidNoteProperty,
} from "./exportOptions/noteProperties";
import { resolveExportOptions, type ResolvedExportOptions } from "./exportOptions/resolve";
import { describeExportOptions } from "./exportOptions/describe";
import { ExportOptionsModal } from "./ui/ExportOptionsModal";

interface RenderedExportDocument {
	readonly html: string;
	readonly options: ExportOptions;
	/** Safe export file name derived from `bv_file_name` or the note name. */
	readonly basename: string;
	readonly pageWidthPx: number;
	readonly pageHeightPx: number;
	/** The theme is an online style: its images and fonts load from the web. */
	readonly loadsFromWeb: boolean;
}

/** Persistent notice shown only while a backend renders pages one by one. */
class ExportProgressNotice {
	private notice: Notice | null = null;

	update(rendered: number, total: number): void {
		const message = `Rendering PDF page ${rendered} of ${total}…`;
		if (this.notice) this.notice.setMessage(message);
		else this.notice = new Notice(message, 0);
	}

	hide(): void {
		this.notice?.hide();
		this.notice = null;
	}
}

/** A short reason for an export failure, so the notice is useful without the console. */
function describeExportError(error: unknown): string {
	const message = error instanceof Error ? error.message : String(error);
	const text = message.replace(/\s+/g, " ").trim() || "unknown error";
	return text.length > 200 ? `${text.slice(0, 197)}…` : text;
}

// The community reviewer analyzes source without running BrewVault's esbuild
// virtual-module loader. Narrow through `unknown` so both that environment and
// the production bundle have a verified string at every renderer call site.
const uncheckedThemeCss: unknown = UNCHECKED_THEME_CSS;
if (typeof uncheckedThemeCss !== "string") {
	throw new TypeError("BrewVault's bundled theme CSS is not a string.");
}
const BUNDLED_THEME_CSS: string = uncheckedThemeCss;

export default class BrewVaultPlugin extends Plugin {
	settings: BrewVaultSettings = DEFAULT_SETTINGS;
	private exportBackendProvider: ExportBackendProvider | null = null;
	private customStyleSheet: CSSStyleSheet | null = null;
	private customStyleSheetTheme: BrewTheme = DEFAULT_SETTINGS.theme;
	/** The theme in-note blocks were last drawn with, and a counter bumped when it changes. */
	private inNoteBlocksTheme: BrewTheme = DEFAULT_SETTINGS.theme;
	private inNoteBlocksGeneration = 0;

	async onload(): Promise<void> {
		await this.loadSettings();
		this.register(
			setCustomThemeBaseLookup(
				(theme) => findCustomStyle(theme, this.settings.customStyles)?.baseTheme ?? null
			)
		);
		this.installCustomStyleSheet();
		this.app.workspace.onLayoutReady(() => {
			void repairStaleStylesheet(this, BUNDLED_THEME_CSS);
		});
		const platform = detectPlatform(Platform);
		this.exportBackendProvider = createBackendProvider(platform, {
			getMobilePdfMethod: () => this.settings.mobilePdfMethod,
		});
		this.registerEditorExtension([
			homebreweryTagPreviewExtension(() => this.settings.showBlockLabels),
			homebreweryBlockFoldService,
		]);

		this.registerView(HOMEBREWERY_VIEW_TYPE, (leaf) => new HomebreweryView(leaf, this));

		this.addRibbonIcon("scroll", "Open preview", () => {
			void this.activateView();
		});

		this.addCommand({
			id: "import-style",
			name: "Import style…",
			callback: () => this.openImportStyle(),
		});

		this.addCommand({
			id: "open-homebrewery-preview",
			name: "Open preview",
			callback: () => {
				void this.activateView();
			},
		});

		this.addSettingTab(new BrewVaultSettingTab(this.app, this));
		registerInsertSnippetCommands(this, () => this.getActiveNoteEdition());
		syncEditionBlockCommands(this, this.settings.editionBlockCommands);
		registerBookCommands(this);
		if (this.settings.monsterBlocksInNotes) {
			this.registerEditorExtension(
				monsterBlockPreviewExtension(
					(host, sourcePath, markdown) => mountBrewMarkdown(this, host, sourcePath, markdown),
					() => ({
						showLabels: this.settings.showBlockLabels,
						generation: this.inNoteBlocksGeneration,
					})
				)
			);
			registerMonsterBlockReading(this);
		}
		registerTocNavigation(this);
		registerTocCommands(this, (file) => {
			const options = this.resolveNoteExportOptions(file).resolved.values;
			const size = pageDimensions(options.pageSize, this.settings);
			return {
				firstPageNumber: options.firstPageNumber,
				paginate: (pages) => this.paginateWithTheme(pages, options.theme, size),
			};
		});

		this.addCommand({
			id: "show-export-options",
			name: "Show export options",
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				const canRun = file instanceof TFile && file.extension === "md";
				if (canRun && !checking) this.openExportOptions(file);
				return canRun;
			},
		});

		// --- Milestone 4: export ---
		this.addCommand({
			id: "export-current-file-as-html",
			name: "Export current file as HTML",
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				const canRun = file instanceof TFile && file.extension === "md";
				if (canRun && !checking) {
					void this.exportFileAsHtml(file);
				}
				return canRun;
			},
		});

		// Default PDF export uses the theme selected in BrewVault settings.
		this.addPdfExportCommand(
			"export-current-file-as-pdf",
			"Export current file as BrewVault PDF"
		);

		// Curated theme-specific commands are intentionally limited to the four
		// baseline styles. Besides being convenient in the command palette, the
		// stable command IDs are suitable for Obsidian CLI invocation.
		this.addPdfExportCommand(
			"export-current-file-as-pdf-phb",
			"Export current file as BrewVault PDF in PHB style",
			"phb"
		);
		this.addPdfExportCommand(
			"export-current-file-as-pdf-dmg",
			"Export current file as BrewVault PDF in DMG style",
			"dmg"
		);
		this.addPdfExportCommand(
			"export-current-file-as-pdf-srd",
			"Export current file as BrewVault PDF in SRD style",
			"srd"
		);
		this.addPdfExportCommand(
			"export-current-file-as-pdf-blank",
			"Export current file as BrewVault PDF in Blank style",
			"blank"
		);

		// Mobile-only commands choose the PDF method for one export, so either
		// method stays one command away regardless of the saved setting.
		if (platform === "mobile") {
			this.addPdfExportCommand(
				"export-current-file-as-pdf-mobile-browser",
				"Export current file as BrewVault PDF via browser",
				undefined,
				"browser"
			);
			this.addPdfExportCommand(
				"export-current-file-as-pdf-mobile-direct",
				"Export current file as BrewVault PDF directly (image pages)",
				undefined,
				"native"
			);
		}
	}

	private addPdfExportCommand(
		id: string,
		name: string,
		theme?: BrewTheme,
		mobilePdfMethod?: MobilePdfMethod
	): void {
		this.addCommand({
			id,
			name,
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				const canRun = file instanceof TFile && file.extension === "md";
				if (canRun && !checking) {
					void this.exportFileAsPdf(file, theme, mobilePdfMethod);
				}
				return canRun;
			},
		});
	}

	/**
	 * Renders `file` the same way the live preview does, then writes a
	 * self-contained HTML file (theme CSS inlined) into the configured vault
	 * export folder, named "<note-name>.brew.html". See ARCHITECTURE.md §8/§9.1.
	 */
	async exportFileAsHtml(file: TFile): Promise<void> {
		try {
			const { html, basename, options } = await this.renderExportDocument(file);

			const exportFolder = await this.ensureExportFolder(options.exportSubfolder);
			const outPath = this.allocateExportPath(exportFolder, basename, ".brew.html");
			await this.app.vault.create(outPath, html);

			new Notice(
				`Exported "${outPath}". Open it in a browser and use Print → Save as PDF.`
			);
		} catch (err) {
			console.error("BrewVault export failed", err);
			new Notice(`BrewVault export failed: ${describeExportError(err)}`);
		}
	}

	/** Export directly on desktop or preserve and hand off HTML on mobile. */
	async exportFileAsPdf(
		file: TFile,
		themeOverride?: BrewTheme,
		mobilePdfMethod?: MobilePdfMethod
	): Promise<void> {
		try {
			const backend = await this.getExportBackendProvider().getBackend();
			const rendered = await this.renderExportDocument(file, { theme: themeOverride });
			const { html, basename, pageWidthPx, pageHeightPx, loadsFromWeb } = rendered;
			const exportFolder = await this.ensureExportFolder(rendered.options.exportSubfolder);

			const progress = new ExportProgressNotice();
			let result;
			try {
				result = await backend.export({
					html,
					basename,
					pageWidthPx,
					pageHeightPx,
					mobilePdfMethod,
					onProgress: (rendered, total) => progress.update(rendered, total),
					loadsFromWeb,
					confirmUnavailableResources: (resources) =>
						this.confirmUnavailableResources(resources, progress),
				});
			} finally {
				progress.hide();
			}
			if (result.kind === "html-handoff") {
				const outPath = this.allocateExportPath(exportFolder, basename, ".brew.html");
				await this.app.vault.create(outPath, result.html);

				new MobilePdfHandoffModal(this.app, outPath).open();
				return;
			}

			if (result.kind === "unsupported") {
				new Notice(result.reason);
				return;
			}

			const outPath = this.allocateExportPath(exportFolder, basename, ".pdf");
			await this.app.vault.createBinary(outPath, result.bytes);

			new Notice(`Exported to ${outPath}`);
		} catch (err) {
			if (err instanceof ExportCancelledError) {
				new Notice("PDF export cancelled.");
				return;
			}
			console.error("BrewVault PDF export failed", err);
			new Notice(`BrewVault PDF export failed: ${describeExportError(err)}`);
		}
	}

	/**
	 * Resolves a note's export options from the command, the note's `bv_*`
	 * properties, and settings, in that order. Invalid properties are listed
	 * so the caller can tell the user.
	 */
	resolveNoteExportOptions(
		file: TFile,
		command?: PartialExportOptions
	): { resolved: ResolvedExportOptions; invalid: readonly InvalidNoteProperty[] } {
		const note = parseNoteExportOptions(readNoteFrontmatter(file, this.app.metadataCache), {
			customStyles: this.settings.customStyles,
		});
		const resolved = resolveExportOptions({
			command,
			note: note.options,
			defaults: this.getDefaultExportOptions(file),
		});
		return { resolved, invalid: note.invalid };
	}

	/**
	 * Edition for insert commands that don't name one: the active note's
	 * `bv_edition`, else the default edition from settings.
	 */
	private getActiveNoteEdition(): Edition {
		const file = this.app.workspace.getActiveFile();
		if (!file) return this.settings.defaultEdition;
		const { edition, invalidValue } = this.resolveNoteEditionFor(file);
		if (invalidValue !== null) {
			new Notice(
				`BrewVault ignored invalid ${NOTE_EDITION_PROPERTY} "${invalidValue}" in "${file.basename}" and used the default edition.`
			);
		}
		return edition;
	}

	resolveNoteEditionFor(file: TFile): {
		edition: Edition;
		fromNote: boolean;
		invalidValue: string | null;
	} {
		const note = resolveNoteEdition(readNoteFrontmatter(file, this.app.metadataCache));
		if (note.kind === "edition") {
			return { edition: note.edition, fromNote: true, invalidValue: null };
		}
		return {
			edition: this.settings.defaultEdition,
			fromNote: false,
			invalidValue: note.kind === "invalid" ? note.value : null,
		};
	}

	/** Opens a table of the note's export options and where each came from. */
	openExportOptions(file: TFile): void {
		const { resolved, invalid } = this.resolveNoteExportOptions(file);
		const edition = this.resolveNoteEditionFor(file);
		const invalidProperties = edition.invalidValue === null
			? invalid
			: [...invalid, { property: NOTE_EDITION_PROPERTY, value: edition.invalidValue }];
		new ExportOptionsModal(this.app, {
			noteName: file.basename,
			rows: describeExportOptions(resolved, {
				customStyles: this.settings.customStyles,
				pageWidthPx: this.settings.pageWidthPx,
				pageHeightPx: this.settings.pageHeightPx,
				exportFolder: this.settings.exportFolder,
			}),
			edition: {
				value: edition.edition,
				source: edition.fromNote ? `Note property ${NOTE_EDITION_PROPERTY}` : "Settings",
			},
			invalid: invalidProperties,
		}).open();
	}

	/** Opens the notes a `{{bookContent}}` block includes, and any problems. */
	openBookContents(file: TFile): void {
		openBookContents(this.app, file);
	}

	private getDefaultExportOptions(file: TFile): ExportOptions {
		return {
			theme: this.settings.theme,
			footer: "",
			showPageNumbers: true,
			firstPageNumber: 1,
			pageSize: "settings",
			fileName: file.basename,
			exportSubfolder: "",
		};
	}

	/**
	 * Renders `file` into one self-contained HTML document with its resolved
	 * export options. Both HTML and PDF export start here, so they always
	 * agree with each other.
	 */
	private async renderExportDocument(
		file: TFile,
		command?: PartialExportOptions
	): Promise<RenderedExportDocument> {
		const { resolved, invalid } = this.resolveNoteExportOptions(file, command);
		if (invalid.length > 0) new Notice(formatInvalidPropertiesMessage(file.basename, invalid));
		const options = resolved.values;

		const { pageWidthPx, pageHeightPx } = pageDimensions(options.pageSize, this.settings);
		const rendered = await this.renderNotePages(file, (pages) =>
			this.paginateWithTheme(pages, options.theme, { pageWidthPx, pageHeightPx })
		);
		const bookWarnings = rendered.book?.plan.diagnostics.filter(
			(diagnostic) => diagnostic.severity === "warning"
		).length ?? 0;
		if (bookWarnings > 0) {
			new Notice(
				`BrewVault found ${bookWarnings} ${bookWarnings === 1 ? "problem" : "problems"} with included notes in "${file.basename}". Run "Show included notes" for details.`
			);
		}

		const loadsFromWeb = this.themeLoadsFromWeb(options.theme) || this.settings.webImagesInNotes;
		const html = buildStandaloneHtml(
			rendered.pages,
			options.theme,
			this.getThemeCss(options.theme),
			options.fileName,
			pageWidthPx,
			pageHeightPx,
			options,
			loadsFromWeb
		);
		const basename = toExportBasename(options.fileName, file.basename);
		return { html, options, basename, pageWidthPx, pageHeightPx, loadsFromWeb };
	}

	/**
	 * Renders a note into paginated pages, compiling the notes its
	 * `{{bookContent}}` block includes. The preview and both exports use this,
	 * so compiled notes look the same everywhere.
	 */
	renderNotePages(
		file: TFile,
		paginate: (pages: BrewPage[]) => Promise<BrewPage[]>,
		source?: string
	): Promise<RenderedNotePages> {
		return renderNotePages(this.app, {
			file,
			source,
			paginate,
			webImages: this.settings.webImagesInNotes,
		});
	}

	onunload(): void {
		this.exportBackendProvider?.dispose();
		this.exportBackendProvider = null;
	}

	private getExportBackendProvider(): ExportBackendProvider {
		if (!this.exportBackendProvider) {
			throw new Error("BrewVault export backends have not been initialized.");
		}
		return this.exportBackendProvider;
	}

	async loadSettings(): Promise<void> {
		const stored = (await this.loadData()) as Record<string, unknown> | null;
		const normalized = normalizeStoredSettings(stored);
		this.settings = normalized.settings;
		this.inNoteBlocksTheme = this.settings.theme;

		// Persist normalized defaults on first install (and repair invalid legacy
		// data) so preview rendering never receives an undefined/unknown theme.
		if (normalized.shouldPersist) {
			await this.saveData(this.settings);
		}
	}

	/**
	 * Creates the export folder, plus an optional `bv_export_folder`
	 * subfolder inside it, and returns the folder to write into. The
	 * subfolder was already validated by normalizeExportSubfolder().
	 */
	private async ensureExportFolder(subfolder = ""): Promise<string> {
		const configured = this.settings.exportFolder.trim() || DEFAULT_SETTINGS.exportFolder;
		const normalized = normalizePath(configured)
			.replace(/^\/+/, "")
			.replace(/\/+$/, "");

		if (!normalized || normalized === "." || normalized.startsWith("../")) {
			throw new Error("BrewVault export folder must be a vault-relative folder path.");
		}

		const target = subfolder ? `${normalized}/${subfolder}` : normalized;
		let current = "";
		for (const segment of target.split("/").filter(Boolean)) {
			current = current ? `${current}/${segment}` : segment;
			const existing = this.app.vault.getAbstractFileByPath(current);
			if (!existing) {
				await this.app.vault.createFolder(current);
			} else if (!(existing instanceof TFolder)) {
				throw new Error(`BrewVault export path is not a folder: ${current}`);
			}
		}

		if (this.settings.exportFolder !== normalized) {
			this.settings.exportFolder = normalized;
			await this.saveSettings();
		}

		return target;
	}

	private allocateExportPath(folder: string, basename: string, suffix: string): string {
		return allocateExportPath(
			folder,
			basename,
			suffix,
			(path) => this.app.vault.getAbstractFileByPath(path) !== null
		);
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
		this.syncCustomStyleSheet(this.settings.theme);
		if (this.settings.theme !== this.inNoteBlocksTheme) {
			this.inNoteBlocksTheme = this.settings.theme;
			this.redrawInNoteBlocks();
		}
	}

	/** Opens the "Import style" window; `onImported` runs after a style is stored. */
	openImportStyle(onImported?: () => void, initialReference = ""): void {
		new ImportStyleModal(
			this.app,
			(source) => {
				void runStyleImport(this.styleImportHost(), source).then((style) => {
					if (style) onImported?.();
				});
			},
			initialReference
		).open();
	}

	/** Reads a style again from where it was imported, keeping its choices. */
	async updateCustomStyle(theme: BrewTheme): Promise<boolean> {
		const style = findCustomStyle(theme, this.settings.customStyles);
		if (!style?.source) return false;
		return (await runStyleImport(this.styleImportHost(), style.source, style)) !== null;
	}

	/** Callbacks for the Manage styles window. */
	manageStylesHost(): ManageStylesHost {
		return {
			styles: () => this.settings.customStyles,
			selectedTheme: () => this.settings.theme,
			openImport: (onImported) => this.openImportStyle(onImported),
			update: (id) => this.updateCustomStyle(id),
			remove: (id) => this.removeCustomStyle(id),
		};
	}

	private styleImportHost(): StyleImportHost {
		return {
			app: this.app,
			existingStyles: () => this.settings.customStyles,
			nextStyleNumber: () => this.settings.nextCustomStyleNumber,
			saveImportedStyle: (submission) => this.saveImportedStyle(submission),
			reopenImport: (reference) => this.openImportStyle(undefined, reference),
		};
	}

	private async saveImportedStyle(submission: CustomStyleSubmission): Promise<void> {
		if (!this.customStyleSheet) {
			throw new Error("This Obsidian runtime does not support custom stylesheets.");
		}
		const { style } = submission;
		const index = this.settings.customStyles.findIndex((existing) => existing.id === style.id);
		this.settings.customStyles =
			index === -1
				? [...this.settings.customStyles, style]
				: this.settings.customStyles.map((existing) => (existing.id === style.id ? style : existing));
		this.settings.nextCustomStyleNumber = submission.nextCustomStyleNumber;
		await this.saveSettings();
		this.refreshAllViews();
	}

	/**
	 * Asks whether to export although some of an online style's files could
	 * not be loaded (usually because the computer is offline).
	 */
	private async confirmUnavailableResources(
		resources: readonly string[],
		progress: ExportProgressNotice
	): Promise<boolean> {
		progress.hide();
		const single = resources.length === 1;
		const choice = await askChoice(this.app, {
			title: single ? "A web file could not be loaded" : "Some web files could not be loaded",
			message: [
				single
					? "This document loads the file below from the web, through its style or its images, and it did not load."
					: `This document loads the ${resources.length} files below from the web, through its style or its images, and they did not load.`,
				"The PDF renderer is not told why. Usually the computer is offline, or the file was moved or deleted at that address.",
				`Exporting anyway leaves ${single ? "it" : "them"} out. A style imported with Download now, or Web images in notes turned off, never needs the web.`,
			],
			items: resources,
			choices: [
				{ id: "cancel", label: "Cancel export", cta: true },
				{ id: "export", label: single ? "Export without it" : "Export without them" },
			],
		});
		return choice === "export";
	}

	/** True when `theme` is a custom style whose files load from the web. */
	themeLoadsFromWeb(theme: BrewTheme): boolean {
		return findCustomStyle(theme, this.settings.customStyles)?.online === true;
	}

	async removeCustomStyle(theme: BrewTheme): Promise<void> {
		const remaining = this.settings.customStyles.filter((style) => style.id !== theme);
		if (remaining.length === this.settings.customStyles.length) return;

		this.settings.customStyles = remaining;
		if (this.settings.theme === theme) this.settings.theme = DEFAULT_SETTINGS.theme;
		await this.saveSettings();
		this.refreshAllViews();
	}

	getCustomCssForTheme(theme: BrewTheme): string {
		return findCustomStyle(theme, this.settings.customStyles)?.css ?? "";
	}

	private getThemeCss(theme: BrewTheme): string {
		const customCss = this.getCustomCssForTheme(theme);
		return customCss ? `${BUNDLED_THEME_CSS}\n${customCss}` : BUNDLED_THEME_CSS;
	}

	private installCustomStyleSheet(): void {
		if (typeof CSSStyleSheet === "undefined" || !("adoptedStyleSheets" in document)) return;
		const sheet = new CSSStyleSheet();
		document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
		this.customStyleSheet = sheet;
		this.syncCustomStyleSheet(this.settings.theme);
		this.register(() => {
			document.adoptedStyleSheets = document.adoptedStyleSheets.filter(
				(candidate) => candidate !== sheet
			);
			if (this.customStyleSheet === sheet) this.customStyleSheet = null;
		});
	}

	/**
	 * Loads `theme`'s custom CSS into the shared document stylesheet. The
	 * preview calls this so a note's custom `bv_theme` styles what it shows.
	 */
	syncCustomStyleSheet(theme: BrewTheme): void {
		this.customStyleSheetTheme = theme;
		this.customStyleSheet?.replaceSync(this.getCustomCssForTheme(theme));
	}

	private async paginateWithTheme(
		pages: BrewPage[],
		theme: BrewTheme,
		size: { pageWidthPx: number; pageHeightPx: number }
	): Promise<BrewPage[]> {
		const selectedTheme = this.customStyleSheetTheme;
		this.syncCustomStyleSheet(theme);
		try {
			return await paginateBrewPages(pages, {
				theme,
				pageWidthPx: size.pageWidthPx,
				pageHeightPx: size.pageHeightPx,
			});
		} finally {
			this.syncCustomStyleSheet(selectedTheme);
		}
	}

	/** Tells every open editor to re-read the "Show block labels" setting. */
	refreshBlockLabels(): void {
		this.forEachMarkdownView((view) => this.refreshEditorBlocks(view));
	}

	/**
	 * Redraws the stat blocks and other Homebrewery blocks shown in open notes,
	 * after a change to how they look (the theme). Live Preview cards are
	 * replaced, and Reading view is rendered again, since Obsidian otherwise
	 * keeps the sections it already drew.
	 */
	redrawInNoteBlocks(): void {
		this.inNoteBlocksGeneration += 1;
		this.forEachMarkdownView((view) => {
			this.refreshEditorBlocks(view);
			if (view.getMode() === "preview") view.previewMode.rerender(true);
		});
	}

	private forEachMarkdownView(callback: (view: MarkdownView) => void): void {
		this.app.workspace.iterateAllLeaves((leaf) => {
			if (leaf.view instanceof MarkdownView) callback(leaf.view);
		});
	}

	private refreshEditorBlocks(view: MarkdownView): void {
		const cm = (view.editor as unknown as { cm?: EditorView }).cm;
		if (cm) refreshBlockDisplay(cm);
	}

	/** Re-render every open BrewVault preview leaf (e.g. after a settings change). */
	refreshAllViews(): void {
		for (const leaf of this.app.workspace.getLeavesOfType(HOMEBREWERY_VIEW_TYPE)) {
			const view = leaf.view;
			if (view instanceof HomebreweryView) {
				void view.renderNow();
			}
		}
	}

	/** Opens (or reveals) the BrewVault preview view in a new right-hand leaf. */
	async activateView(): Promise<HomebreweryView> {
		const existing = this.app.workspace.getLeavesOfType(HOMEBREWERY_VIEW_TYPE);
		let leaf: WorkspaceLeaf;

		if (existing.length > 0) {
			leaf = existing[0];
		} else {
			leaf = this.app.workspace.getRightLeaf(false) ?? this.app.workspace.getLeaf(true);
			await leaf.setViewState({ type: HOMEBREWERY_VIEW_TYPE, active: true });
		}

		await this.app.workspace.revealLeaf(leaf);
		return leaf.view as HomebreweryView;
	}
}
