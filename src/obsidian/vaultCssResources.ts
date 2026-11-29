import { TFile, type Vault } from "obsidian";
import { resolveVaultRelativePath, type CssResourceResolver } from "../themes/prepareImportedCss";
import { encodeBase64 } from "./resolveVaultImageEmbeds";

const RESOURCE_MIME_TYPES: Readonly<Record<string, string>> = {
	avif: "image/avif",
	bmp: "image/bmp",
	gif: "image/gif",
	jpeg: "image/jpeg",
	jpg: "image/jpeg",
	png: "image/png",
	svg: "image/svg+xml",
	webp: "image/webp",
	otf: "font/otf",
	ttf: "font/ttf",
	woff: "font/woff",
	woff2: "font/woff2",
};

/**
 * Resolves `url()` paths in a vault stylesheet to embedded data URLs, through
 * the public Vault API. Paths are relative to the stylesheet's folder; a
 * leading `/` means the vault root. Only image and font files are embedded.
 */
export function vaultCssResourceResolver(vault: Vault, stylesheet: TFile): CssResourceResolver {
	const folder = stylesheet.parent?.path ?? "";
	return async (rawPath) => {
		const vaultPath = resolveVaultRelativePath(folder, rawPath);
		if (vaultPath === null) return null;

		const file = vault.getAbstractFileByPath(vaultPath);
		if (!(file instanceof TFile)) return null;
		const mimeType = RESOURCE_MIME_TYPES[file.extension.toLowerCase()];
		if (!mimeType) return null;

		try {
			return `data:${mimeType};base64,${encodeBase64(await vault.readBinary(file))}`;
		} catch (error) {
			console.warn(`BrewVault could not read stylesheet resource "${file.path}".`, error);
			return null;
		}
	};
}
