/**
 * True when a computed `background-color` draws nothing: the `transparent`
 * keyword or any colour whose alpha is zero (`rgba(0, 0, 0, 0)`,
 * `rgb(0 0 0 / 0)`, `rgba(255, 255, 255, 0.0)`).
 */
export function isTransparentCssColor(value: string): boolean {
	const color = value.trim().toLowerCase();
	if (color === "" || color === "transparent") return true;
	const match = /^rgba?\((.*)\)$/.exec(color);
	if (!match?.[1]) return false;
	const parts = match[1].split(/[\s,/]+/).filter(Boolean);
	if (parts.length < 4) return false;
	const alpha = parts[3] ?? "";
	return parseFloat(alpha) === 0;
}

/**
 * True when computed background values paint the element: an image (texture,
 * gradient) or a colour that is not fully transparent. A Homebrewery block
 * that paints its own background (a framed stat block, a PHB note) is a box;
 * one that does not is ink straight on the page.
 */
export function paintsOwnBackground(backgroundColor: string, backgroundImage: string): boolean {
	const image = backgroundImage.trim().toLowerCase();
	return (image !== "" && image !== "none") || !isTransparentCssColor(backgroundColor);
}
