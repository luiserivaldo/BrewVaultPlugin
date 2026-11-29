import type { StateCore, Token } from "markdown-it";
import { applyBrewTags, parseBrewTags, type BrewTags } from "./brewTags";

const IMAGE_TOKEN_TYPES = new Set(["image", "brew_vault_image"]);
/**
 * Applies Homebrewery-style `{width:300px,right:20px,transform:rotate(-8deg)}`
 * attributes to the image token immediately before them: styles, classes and
 * an id, filtered by brewTags.ts so nothing can load a resource. `{}` is
 * consumed and adds nothing, as in Homebrewery.
 */
export function imageAttributeRule(state: StateCore): void {
	for (const blockToken of state.tokens) {
		if (blockToken.type !== "inline" || !blockToken.children) continue;
		applyImageAttributes(blockToken.children);
	}
}

export function applyImageAttributes(tokens: Token[]): void {
	for (let index = 0; index < tokens.length - 1; index += 1) {
		const image = tokens[index];
		const following = tokens[index + 1];
		if (!IMAGE_TOKEN_TYPES.has(image.type) || following.type !== "text") continue;

		const attribute = readAttributePrefix(following.content);
		if (!attribute) continue;

		applyBrewTags(image, attribute.tags, attribute.tags.classes.join(" "));
		following.content = following.content.slice(attribute.consumedLength);
		if (!following.content) {
			tokens.splice(index + 1, 1);
		}
	}
}

function readAttributePrefix(
	text: string
): { readonly tags: BrewTags; readonly consumedLength: number } | null {
	const match = /^(\s*)\{([^{}\n]*)\}/.exec(text);
	if (!match) return null;
	const tags = parseBrewTags(match[2], /[,;]/);
	if (!tags) return null;
	return { tags, consumedLength: match[0].length };
}
