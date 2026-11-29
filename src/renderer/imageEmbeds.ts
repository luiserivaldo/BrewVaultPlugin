export interface ResolvedImageEmbed {
	readonly src: string;
}

export interface BrewRenderOptions {
	readonly imageEmbeds?: ReadonlyMap<string, ResolvedImageEmbed>;
	/** Vault path of the note being rendered, marked on its headings. */
	readonly headingSource?: string;
	/**
	 * Show Markdown images that link to web addresses. When false they render
	 * as their alt text, so nothing loads from the web. Defaults to true.
	 */
	readonly webImages?: boolean;
}

export interface BrewRenderEnvironment {
	readonly imageEmbeds?: ReadonlyMap<string, ResolvedImageEmbed>;
	readonly headingSource?: string;
	readonly webImages?: boolean;
}

export function isBrewRenderEnvironment(
	value: unknown
): value is BrewRenderEnvironment {
	if (typeof value !== "object" || value === null) return false;
	const candidate = value as {
		imageEmbeds?: unknown;
		headingSource?: unknown;
		webImages?: unknown;
	};
	return (
		(candidate.imageEmbeds === undefined || candidate.imageEmbeds instanceof Map) &&
		(candidate.headingSource === undefined || typeof candidate.headingSource === "string") &&
		(candidate.webImages === undefined || typeof candidate.webImages === "boolean")
	);
}
