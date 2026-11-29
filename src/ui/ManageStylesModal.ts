import { App, Modal, Notice, Setting, setIcon, setTooltip } from "obsidian";
import type { CustomStyleDefinition } from "../themes/customStyles";
import type { CustomThemeId } from "../themes/registry";
import { askChoice } from "./StyleImportModals";

/** What the window needs from the plugin. */
export interface ManageStylesHost {
	styles(): readonly CustomStyleDefinition[];
	/** Id of the style selected in Choose theme, if it is a custom one. */
	selectedTheme(): string;
	/** Opens the import window; `onImported` runs after a style is stored. */
	openImport(onImported: () => void): void;
	update(id: CustomThemeId): Promise<boolean>;
	remove(id: CustomThemeId): Promise<void>;
}

/**
 * Lists imported styles in one place, with a filter, so settings show a
 * single "Custom styles" row however many styles there are. Each style can
 * be updated from where it came from, or removed after confirmation.
 */
export class ManageStylesModal extends Modal {
	private filter = "";
	private listEl: HTMLElement | null = null;
	private changed = false;

	constructor(
		app: App,
		private readonly host: ManageStylesHost,
		/** Runs on close when styles were added, updated or removed. */
		private readonly onChanged: () => void
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.addClass("brewvault-manage-styles");
		this.setTitle("Custom styles");

		const toolbar = contentEl.createDiv({ cls: "brewvault-manage-styles-toolbar" });
		const search = toolbar.createEl("input", {
			type: "search",
			attr: { placeholder: "Filter styles", "aria-label": "Filter styles" },
		});
		search.addEventListener("input", () => {
			this.filter = search.value.trim().toLocaleLowerCase();
			this.renderList();
		});
		toolbar.createEl("button", { text: "Import style…", cls: "mod-cta" }).addEventListener("click", () => {
			this.host.openImport(() => {
				this.changed = true;
				this.renderList();
			});
		});

		this.listEl = contentEl.createDiv({ cls: "brewvault-manage-styles-list" });
		this.renderList();
		window.setTimeout(() => search.focus(), 0);
	}

	private renderList(): void {
		const list = this.listEl;
		if (!list) return;
		list.empty();

		const styles = this.host.styles();
		if (styles.length === 0) {
			list.createEl("p", {
				cls: "brewvault-manage-styles-empty",
				text: "No custom styles yet. Use Import style… to add one from a Homebrewery share link or a .css file.",
			});
			return;
		}

		const shown = styles.filter((style) => matches(style, this.filter));
		if (shown.length === 0) {
			list.createEl("p", { cls: "brewvault-manage-styles-empty", text: "No styles match the filter." });
			return;
		}

		const selected = this.host.selectedTheme();
		for (const style of shown) {
			const row = new Setting(list).setName(
				style.id === selected ? `${style.name} (selected theme)` : style.name
			);
			if (style.online) {
				const badge = row.nameEl.createSpan({ cls: "brewvault-online-style-icon" });
				setIcon(badge, "globe");
				setTooltip(badge, "Needs internet: this style loads files from the web each time pages render.");
				badge.setAttr("aria-label", "Needs internet");
			}
			if (style.source) {
				row.addButton((button) =>
					button
						.setButtonText("Update")
						.setTooltip(
							style.source?.kind === "homebrewery"
								? "Read the style from Homebrewery again"
								: "Read the stylesheet from the vault again"
						)
						.onClick(async () => {
							if (await this.host.update(style.id)) {
								this.changed = true;
								this.renderList();
							}
						})
				);
			}
			row.addButton((button) =>
				button
					.setButtonText("Remove")
					.onClick(async () => {
						if (!(await this.confirmRemove(style, selected))) return;
						await this.host.remove(style.id);
						this.changed = true;
						new Notice(`Removed custom style "${style.name}".`);
						this.renderList();
					})
			);
		}
	}

	private async confirmRemove(style: CustomStyleDefinition, selected: string): Promise<boolean> {
		const message = [
			`"${style.name}" will be deleted from BrewVault. This cannot be undone${style.source ? "; you can import it again from its source" : ""}.`,
		];
		if (style.id === selected) {
			message.push("It is the selected theme, so Choose theme returns to Player's Handbook.");
		}
		message.push("Notes that name it in bv_theme fall back to the selected theme.");
		const choice = await askChoice(this.app, {
			title: "Remove style?",
			message,
			choices: [
				{ id: "remove", label: "Remove", warning: true },
				{ id: "cancel", label: "Cancel" },
			],
		});
		return choice === "remove";
	}

	onClose(): void {
		this.contentEl.empty();
		if (this.changed) this.onChanged();
	}
}

function matches(style: CustomStyleDefinition, filter: string): boolean {
	return !filter || style.name.toLocaleLowerCase().includes(filter);
}
