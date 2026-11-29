import { App, Modal, type TFile } from "obsidian";
import { VaultStylesheetModal } from "./VaultStylesheetModal";

/** Where a style to import comes from. */
export type StyleImportSource =
	| { kind: "homebrewery"; reference: string }
	| { kind: "vault"; file: TFile }
	| { kind: "file"; name: string; text: string };

/**
 * "Import style" window: a Homebrewery share link or ID, a stylesheet in the
 * vault, or a stylesheet elsewhere on the computer.
 */
export class ImportStyleModal extends Modal {
	constructor(
		app: App,
		private readonly onChoose: (source: StyleImportSource) => void,
		private readonly initialReference = ""
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.addClass("brewvault-import-style");
		this.setTitle("Import style");

		contentEl.createEl("h3", { text: "From Homebrewery" });
		contentEl.createEl("p", {
			cls: "setting-item-description",
			text: "Paste the share link of a brew or theme. BrewVault reads its style and the themes it builds on.",
		});
		const row = contentEl.createDiv({ cls: "brewvault-import-style-row" });
		const input = row.createEl("input", {
			type: "text",
			attr: {
				placeholder: "Share link",
				"aria-label": "Homebrewery share link",
				spellcheck: "false",
			},
		});
		input.value = this.initialReference;
		const fetchButton = row.createEl("button", { text: "Import", cls: "mod-cta" });
		const submit = () => {
			const reference = input.value.trim();
			if (!reference) {
				input.focus();
				return;
			}
			this.close();
			this.onChoose({ kind: "homebrewery", reference });
		};
		fetchButton.addEventListener("click", submit);
		input.addEventListener("keydown", (event) => {
			if (event.key === "Enter") submit();
		});

		contentEl.createEl("h3", { text: "From a stylesheet file" });
		contentEl.createEl("p", {
			cls: "setting-item-description",
			text: "Choosing a stylesheet in the vault also includes the images and fonts saved beside it.",
		});
		const files = contentEl.createDiv({ cls: "brewvault-import-style-row" });
		files.createEl("button", { text: "Choose from vault…" }).addEventListener("click", () => {
			this.close();
			new VaultStylesheetModal(this.app, (file) => this.onChoose({ kind: "vault", file })).open();
		});
		const fileInput = files.createEl("input", {
			type: "file",
			cls: "brewvault-hidden-file-input",
			attr: { accept: ".css,text/css", "aria-label": "Choose a stylesheet from this computer" },
		});
		files.createEl("button", { text: "Choose from computer…" }).addEventListener("click", () => {
			fileInput.click();
		});
		fileInput.addEventListener("change", () => {
			const file = fileInput.files?.[0];
			if (!file) return;
			void file.text().then((text) => {
				this.close();
				this.onChoose({ kind: "file", name: file.name, text });
			});
		});

		window.setTimeout(() => input.focus(), 0);
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

/**
 * The "Importing…" window, shown while a style is fetched, downloaded and
 * checked. Closing it or pressing Cancel aborts the import.
 */
export class ImportingModal extends Modal {
	readonly controller = new AbortController();
	private statusEl: HTMLElement | null = null;
	private detailEl: HTMLElement | null = null;
	private progressEl: HTMLProgressElement | null = null;
	private finished = false;

	constructor(
		app: App,
		private readonly styleLabel: string
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.addClass("brewvault-importing");
		this.setTitle("Importing…");
		this.statusEl = contentEl.createEl("p", { text: `Reading ${this.styleLabel}…` });
		this.progressEl = contentEl.createEl("progress");
		this.progressEl.removeAttribute("value");
		this.detailEl = contentEl.createEl("p", { cls: "setting-item-description brewvault-importing-detail" });
		const actions = contentEl.createDiv({ cls: "modal-button-container" });
		actions.createEl("button", { text: "Cancel" }).addEventListener("click", () => this.close());
	}

	setStatus(status: string): void {
		this.statusEl?.setText(status);
		this.detailEl?.setText("");
		this.progressEl?.removeAttribute("value");
	}

	setProgress(done: number, total: number, current: string | null): void {
		if (!this.progressEl) return;
		if (total > 0) {
			this.progressEl.max = total;
			this.progressEl.value = done;
			this.statusEl?.setText(`Downloading ${Math.min(done + 1, total)} of ${total}…`);
		}
		this.detailEl?.setText(current ?? "");
	}

	/** Closes the window without cancelling the import. */
	finish(): void {
		this.finished = true;
		this.close();
	}

	onClose(): void {
		if (!this.finished) this.controller.abort();
		this.contentEl.empty();
	}
}

export interface ChoiceOption<T extends string> {
	readonly id: T;
	readonly label: string;
	readonly cta?: boolean;
	readonly warning?: boolean;
}

export interface ChoiceRequest<T extends string> {
	readonly title: string;
	readonly message: readonly string[];
	/** Shown as a list, such as missing file names. */
	readonly items?: readonly string[];
	readonly choices: readonly ChoiceOption<T>[];
}

/** Asks the user to pick one of `choices`; null when the window is closed. */
export function askChoice<T extends string>(app: App, request: ChoiceRequest<T>): Promise<T | null> {
	return new Promise((resolve) => {
		new ChoiceModal(app, request, resolve).open();
	});
}

class ChoiceModal<T extends string> extends Modal {
	private answered = false;

	constructor(
		app: App,
		private readonly request: ChoiceRequest<T>,
		private readonly resolve: (choice: T | null) => void
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl, request } = this;
		contentEl.empty();
		contentEl.addClass("brewvault-choice");
		this.setTitle(request.title);
		for (const paragraph of request.message) contentEl.createEl("p", { text: paragraph });
		if (request.items && request.items.length > 0) {
			const list = contentEl.createEl("ul", { cls: "brewvault-choice-items" });
			for (const item of request.items) list.createEl("li", { text: item });
		}
		const actions = contentEl.createDiv({ cls: "modal-button-container" });
		for (const choice of request.choices) {
			const button = actions.createEl("button", { text: choice.label });
			if (choice.cta) button.addClass("mod-cta");
			if (choice.warning) button.addClass("mod-warning");
			button.addEventListener("click", () => {
				this.answered = true;
				this.close();
				this.resolve(choice.id);
			});
		}
	}

	onClose(): void {
		this.contentEl.empty();
		if (!this.answered) this.resolve(null);
	}
}
