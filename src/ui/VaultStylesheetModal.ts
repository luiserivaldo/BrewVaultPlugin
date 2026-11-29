import { App, FuzzySuggestModal, TFile } from "obsidian";

/** Picks a `.css` file from the vault, so its relative `url()` files can be embedded. */
export class VaultStylesheetModal extends FuzzySuggestModal<TFile> {
	constructor(app: App, private readonly onChoose: (file: TFile) => void) {
		super(app);
		this.setPlaceholder("Choose a stylesheet from the vault…");
		this.emptyStateText = "No .css files in this vault. Folders starting with a dot are not listed.";
	}

	getItems(): TFile[] {
		return this.app.vault
			.getFiles()
			.filter((file) => file.extension.toLowerCase() === "css")
			.sort((a, b) => a.path.localeCompare(b.path));
	}

	getItemText(file: TFile): string {
		return file.path;
	}

	onChooseItem(file: TFile): void {
		this.onChoose(file);
	}
}
