import { App, Notice, TFile } from "obsidian";
import {
	createImportedStyle,
	defaultBaseTheme,
	extractCustomStyleBase,
	validateSourceText,
	type CustomStyleDefinition,
	type CustomStyleSource,
	type CustomStyleSubmission,
} from "../themes/customStyles";
import {
	describeCssImport,
	findRemoteResources,
	ImportCancelledError,
	prepareImportedCss,
	resolveVaultRelativePath,
	type CssResourceResolver,
	type PreparedCss,
	type RemoteResource,
	type RemoteResourcePolicy,
} from "../themes/prepareImportedCss";
import {
	fetchHomebreweryStyle,
	parseHomebreweryReference,
	shareUrl,
} from "../themes/homebreweryThemeSource";
import { createCachingFetcher, type CachingFetcher } from "../themes/remoteResources";
import type { SelectableThemeId } from "../themes/registry";
import { createRemoteFetcher } from "../obsidian/remoteFetcher";
import { vaultCssResourceResolver } from "../obsidian/vaultCssResources";
import { askChoice, ImportingModal, type StyleImportSource } from "./StyleImportModals";

/** What the import flow needs from the plugin. */
export interface StyleImportHost {
	readonly app: App;
	existingStyles(): readonly CustomStyleDefinition[];
	nextStyleNumber(): number;
	saveImportedStyle(submission: CustomStyleSubmission): Promise<void>;
	/** Opens the import window again with this Homebrewery link filled in. */
	reopenImport(reference: string): void;
}

/** A source to read again when updating a style that remembers where it came from. */
export type StyleUpdateSource = StyleImportSource | CustomStyleSource;

interface LoadedStylesheet {
	readonly css: string;
	readonly nameHint: string | null;
	/** Base theme the source itself determines (Homebrewery's theme), if any. */
	readonly baseTheme?: SelectableThemeId | null;
	readonly baseUrl: string | null;
	readonly resolver: CssResourceResolver | null;
	/** Vault folder relative paths are resolved from, for vault stylesheets. */
	readonly vaultFolder: string | null;
	readonly notes: readonly string[];
	readonly source: CustomStyleSource | null;
}

/**
 * Imports a style end to end: reads the source (fetching it from Homebrewery
 * when asked), asks whether the style's online files should be downloaded,
 * kept online, or left out, downloads them behind an "Importing…" window,
 * asks what to do about anything missing, then stores the style.
 *
 * When `replace` is given the style is updated in place, keeping its
 * online/offline choice. Resolves to the stored style, or null if the user
 * cancelled.
 */
export async function runStyleImport(
	host: StyleImportHost,
	source: StyleUpdateSource,
	replace: CustomStyleDefinition | null = null
): Promise<CustomStyleDefinition | null> {
	const fetcher = createCachingFetcher(createRemoteFetcher());
	const importing = new ImportingModal(host.app, sourceLabel(source));
	importing.open();
	const signal = importing.controller.signal;

	try {
		const loaded = await loadStylesheet(host.app, source, fetcher, signal);
		const policy = await chooseRemotePolicy(host.app, loaded, replace);
		if (!policy) return cancelled(importing);

		const prepared = await prepareWithMissingFiles(host.app, loaded, policy, fetcher, importing);
		if (!prepared) return cancelled(importing);

		importing.setStatus("Saving…");
		const submission = createImportedStyle(prepared.css, host.existingStyles(), host.nextStyleNumber(), {
			baseTheme:
				extractCustomStyleBase(loaded.css) !== undefined || loaded.baseTheme === undefined
					? defaultBaseTheme(loaded.css, prepared.report.scopedSelectors)
					: loaded.baseTheme,
			nameHint: loaded.nameHint,
			online: prepared.report.keptRemoteUrls.length > 0,
			source: loaded.source,
			replaceId: replace?.id ?? null,
		});
		await host.saveImportedStyle(submission);
		importing.finish();

		const details = [...loaded.notes, ...describeCssImport(prepared.report, loaded.resolver !== null)];
		new Notice(
			[`${replace ? "Updated" : "Added"} custom style "${submission.style.name}".`, ...details].join("\n"),
			details.length > 0 ? 15000 : undefined
		);
		return submission.style;
	} catch (error) {
		importing.finish();
		if (error instanceof ImportCancelledError || signal.aborted) {
			new Notice("Style import cancelled.");
			return null;
		}
		const message = error instanceof Error ? error.message : "The style could not be imported.";
		const typedLink = source.kind === "homebrewery" && "reference" in source ? source.reference : null;
		const next = await askChoice(host.app, {
			title: replace ? "Could not update style" : "Could not import style",
			message: [message],
			choices: [
				{ id: "retry", label: "Try again", cta: true },
				...(typedLink !== null ? [{ id: "change", label: "Change link" }] : []),
				{ id: "close", label: "Close" },
			],
		});
		if (next === "change" && typedLink !== null) host.reopenImport(typedLink);
		return next === "retry" ? runStyleImport(host, source, replace) : null;
	}
}

function cancelled(importing: ImportingModal): null {
	importing.finish();
	new Notice("Style import cancelled.");
	return null;
}

function sourceLabel(source: StyleUpdateSource): string {
	switch (source.kind) {
		case "homebrewery":
			return "the Homebrewery brew";
		case "vault":
			return "file" in source ? source.file.name : source.path;
		case "file":
			return source.name;
	}
}

async function loadStylesheet(
	app: App,
	source: StyleUpdateSource,
	fetcher: CachingFetcher,
	signal: AbortSignal
): Promise<LoadedStylesheet> {
	if (source.kind === "homebrewery") {
		const parsed =
			"reference" in source
				? parseHomebreweryReference(source.reference)
				: { ok: true as const, reference: { origin: source.origin, shareId: source.shareId } };
		if (!parsed.ok) throw new Error(parsed.error);
		const style = await fetchHomebreweryStyle(parsed.reference, fetcher);
		if (signal.aborted) throw new ImportCancelledError();
		return checked({
			css: style.css,
			nameHint: style.name,
			baseTheme: style.baseTheme,
			baseUrl: shareUrl(parsed.reference),
			resolver: null,
			vaultFolder: null,
			notes: style.notes,
			source: { kind: "homebrewery", ...parsed.reference },
		});
	}

	if (source.kind === "vault") {
		const file = "file" in source ? source.file : app.vault.getAbstractFileByPath(source.path);
		if (!(file instanceof TFile)) {
			throw new Error(`The stylesheet "${"path" in source ? source.path : ""}" is no longer in the vault.`);
		}
		return checked({
			css: await app.vault.cachedRead(file),
			nameHint: file.name,
			baseUrl: null,
			resolver: vaultCssResourceResolver(app.vault, file),
			vaultFolder: file.parent?.path ?? "/",
			notes: [],
			source: { kind: "vault", path: file.path },
		});
	}

	if (!source.name.toLocaleLowerCase().endsWith(".css")) {
		throw new Error("Choose a file with the .css extension.");
	}
	return checked({
		css: source.text,
		nameHint: source.name,
		baseUrl: null,
		resolver: null,
		vaultFolder: null,
		notes: [],
		source: null,
	});
}

function checked(loaded: LoadedStylesheet): LoadedStylesheet {
	const problem = validateSourceText(loaded.css);
	if (problem) throw new Error(problem);
	return loaded;
}

type RemoteChoice = RemoteResourcePolicy | "cancel";

/** How the CSS uses each address, as written in it. */
const RESOURCE_USE_LABELS: Record<RemoteResource["use"], string> = {
	import: "@import",
	"font-face": "@font-face src",
	url: "url()",
};

/**
 * Asks how to treat a style's online files. Updates reuse the choice made
 * when the style was first imported.
 */
async function chooseRemotePolicy(
	app: App,
	loaded: LoadedStylesheet,
	replace: CustomStyleDefinition | null
): Promise<RemoteResourcePolicy | null> {
	const remote = findRemoteResources(loaded.css, loaded.baseUrl);
	if (remote.length === 0) return "drop";
	if (replace) return replace.online ? "keep" : "download";

	const imports = remote.filter((resource) => resource.use === "import").length;
	const choice = await askChoice<RemoteChoice>(app, {
		title: "This style uses web addresses",
		message: [
			remote.length === 1
				? "Its CSS names this web address. BrewVault has not contacted it yet."
				: `Its CSS names these ${remote.length} web addresses. BrewVault has not contacted any of them yet.`,
			...(imports > 0
				? ["Stylesheets it imports may name more addresses; they are handled the same way once downloaded."]
				: []),
			`Download ${remote.length === 1 ? "it" : "them"} now to keep the style working offline, or load ${remote.length === 1 ? "it" : "them"} from the web each time pages are rendered, as Homebrewery does. Loading from the web needs an internet connection; without one, ${remote.length === 1 ? "that file is" : "those files are"} missing from the preview and PDFs.`,
		],
		items: remote.map((resource) => `${RESOURCE_USE_LABELS[resource.use]}: ${resource.url}`),
		choices: [
			{ id: "download", label: "Download now", cta: true },
			{ id: "keep", label: "Load from the web" },
			{ id: "drop", label: remote.length === 1 ? "Leave it out" : "Leave them out" },
			{ id: "cancel", label: "Cancel" },
		],
	});
	return choice === null || choice === "cancel" ? null : choice;
}

type MissingChoice = "retry" | "online" | "without" | "cancel";

/**
 * Prepares the CSS, and while files are missing asks the user to retry
 * (after fixing the connection or adding the files), switch to loading
 * online, go on without them, or cancel.
 */
async function prepareWithMissingFiles(
	app: App,
	loaded: LoadedStylesheet,
	initialPolicy: RemoteResourcePolicy,
	fetcher: CachingFetcher,
	importing: ImportingModal
): Promise<PreparedCss | null> {
	let policy = initialPolicy;
	for (;;) {
		importing.setStatus(policy === "download" ? "Downloading files…" : "Preparing the style…");
		const prepared = await prepareImportedCss(loaded.css, loaded.resolver, {
			remote: policy,
			fetcher,
			baseUrl: loaded.baseUrl,
			signal: importing.controller.signal,
			onProgress: ({ done, total, current }) => importing.setProgress(done, total, current),
		});
		const { failedRemoteUrls, missingLocalUrls } = prepared.report;
		if (failedRemoteUrls.length === 0 && missingLocalUrls.length === 0) return prepared;

		const message: string[] = [];
		if (failedRemoteUrls.length > 0) {
			message.push(
				failedRemoteUrls.length === 1
					? "This web address could not be downloaded, for the reason shown after it."
					: `These ${failedRemoteUrls.length} web addresses could not be downloaded, for the reasons shown after each.`
			);
		}
		if (missingLocalUrls.length > 0) {
			message.push(
				loaded.resolver
					? `${missingLocalUrls.length === 1 ? "This file is" : `These ${missingLocalUrls.length} files are`} not in the vault at the path shown. Add ${missingLocalUrls.length === 1 ? "it" : "them"} there, then try again.`
					: `${missingLocalUrls.length === 1 ? "This file is" : `These ${missingLocalUrls.length} files are`} named relative to the stylesheet, which BrewVault cannot read from outside the vault. Put the stylesheet and its files in the vault and use Choose from vault.`
			);
		}
		message.push("Declarations that use a missing file are left out, so the base theme shows there instead.");
		const reasons = prepared.report.failureReasons ?? {};

		const choices: Array<{ id: MissingChoice; label: string; cta?: boolean }> = [
			{ id: "retry", label: "Try again", cta: true },
		];
		if (policy === "download" && failedRemoteUrls.length > 0) {
			choices.push({ id: "online", label: "Load from the web instead" });
		}
		const single = failedRemoteUrls.length + missingLocalUrls.length === 1;
		choices.push(
			{ id: "without", label: single ? "Import without it" : "Import without them" },
			{ id: "cancel", label: "Cancel" }
		);

		const choice = await askChoice<MissingChoice>(app, {
			title: "Some files are missing",
			message,
			items: [
				...failedRemoteUrls.map((url) => `${url} — ${reasons[url] ?? "download failed"}`),
				...missingLocalUrls.map((path) => {
					const vaultPath = loaded.vaultFolder !== null ? resolveVaultRelativePath(loaded.vaultFolder, path) : null;
					return vaultPath ? `${path} — looked for ${vaultPath}` : path;
				}),
			],
			choices,
		});
		if (choice === null || choice === "cancel") return null;
		if (choice === "without") return prepared;
		if (choice === "online") policy = "keep";
	}
}
