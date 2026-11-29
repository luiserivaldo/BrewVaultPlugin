/**
 * Web resources a custom style refers to: stylesheets pulled in by `@import`
 * and the images and fonts named in `url()`. Network access itself lives in
 * src/obsidian/remoteFetcher.ts; this module only defines the contract and
 * the pure helpers around it, so it stays testable without Obsidian.
 */

export interface RemoteFetcher {
	/** Downloads a stylesheet (or JSON) as text. Rejects on any failure. */
	text(url: string): Promise<string>;
	/** Downloads an image or font as a `data:` URL. Rejects on any failure. */
	dataUrl(url: string): Promise<string>;
}

/** Largest single image or font BrewVault downloads into a style. */
export const MAX_REMOTE_RESOURCE_BYTES = 10 * 1024 * 1024;
/** Largest stylesheet text BrewVault downloads (web-font CSS often embeds fonts). */
export const MAX_REMOTE_STYLESHEET_BYTES = 5 * 1024 * 1024;

/** Only plain web addresses are ever fetched or kept. */
export function isWebUrl(target: string): boolean {
	return /^https?:\/\//i.test(target);
}

/** Resolves `target` against `base`; null when the result is not a web URL. */
export function resolveWebUrl(target: string, base: string): string | null {
	try {
		const resolved = new URL(target, base).href;
		return isWebUrl(resolved) ? resolved : null;
	} catch {
		return null;
	}
}

const EXTENSION_TYPES: Record<string, string> = {
	apng: "image/apng",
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

const ALLOWED_TYPES = new Set(Object.values(EXTENSION_TYPES));

/**
 * The media type to embed a download as. The server's Content-Type wins when
 * it names an allowed image or font; otherwise the file's signature and then
 * its extension decide. Returns null for anything else (HTML error pages,
 * scripts), which is then treated as a failed download.
 */
export function embeddableMediaType(
	url: string,
	contentType: string | null | undefined,
	bytes: Uint8Array
): string | null {
	const header = (contentType ?? "").split(";")[0].trim().toLowerCase();
	const normalizedHeader = header === "image/jpg" ? "image/jpeg" : header;
	if (ALLOWED_TYPES.has(normalizedHeader)) return normalizedHeader;

	const sniffed = sniffMediaType(bytes);
	if (sniffed) return sniffed;

	if (normalizedHeader.startsWith("text/html")) return null;
	const extension = /\.([a-z0-9]+)(?:[?#].*)?$/i.exec(new URL(url).pathname)?.[1]?.toLowerCase();
	return extension ? EXTENSION_TYPES[extension] ?? null : null;
}

function sniffMediaType(bytes: Uint8Array): string | null {
	const starts = (...signature: number[]) => signature.every((byte, index) => bytes[index] === byte);
	if (starts(0x89, 0x50, 0x4e, 0x47)) return "image/png";
	if (starts(0xff, 0xd8, 0xff)) return "image/jpeg";
	if (starts(0x47, 0x49, 0x46, 0x38)) return "image/gif";
	if (starts(0x52, 0x49, 0x46, 0x46) && bytes[8] === 0x57 && bytes[9] === 0x45) return "image/webp";
	if (starts(0x77, 0x4f, 0x46, 0x32)) return "font/woff2";
	if (starts(0x77, 0x4f, 0x46, 0x46)) return "font/woff";
	if (starts(0x4f, 0x54, 0x54, 0x4f)) return "font/otf";
	if (starts(0x00, 0x01, 0x00, 0x00)) return "font/ttf";
	return null;
}

/** Base64 `data:` URL for `bytes`, without Node's Buffer. */
export function bytesToDataUrl(bytes: Uint8Array, mediaType: string): string {
	let binary = "";
	const chunk = 0x8000;
	for (let index = 0; index < bytes.length; index += chunk) {
		binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
	}
	return `data:${mediaType};base64,${btoa(binary)}`;
}

/**
 * Remembers what a fetcher already downloaded, so retrying an import after
 * some files failed only asks for those files again. After
 * `stopRetryingFailures()`, files that failed once fail immediately.
 */
export interface CachingFetcher extends RemoteFetcher {
	stopRetryingFailures(): void;
}

export function createCachingFetcher(fetcher: RemoteFetcher): CachingFetcher {
	const texts = new Map<string, string>();
	const dataUrls = new Map<string, string>();
	const failed = new Map<string, Error>();
	let retryFailures = true;

	async function cached(
		cache: Map<string, string>,
		url: string,
		load: (url: string) => Promise<string>
	): Promise<string> {
		const hit = cache.get(url);
		if (hit !== undefined) return hit;
		const earlier = failed.get(url);
		if (!retryFailures && earlier) throw earlier;
		try {
			const value = await load(url);
			cache.set(url, value);
			failed.delete(url);
			return value;
		} catch (error) {
			failed.set(url, error instanceof Error ? error : new Error(String(error)));
			throw error;
		}
	}

	return {
		text: (url) => cached(texts, url, (target) => fetcher.text(target)),
		dataUrl: (url) => cached(dataUrls, url, (target) => fetcher.dataUrl(target)),
		stopRetryingFailures: () => {
			retryFailures = false;
		},
	};
}

/** "https://i.imgur.com/a.png" → "i.imgur.com"; lists at most three hosts. */
export function hostList(urls: readonly string[]): string {
	const hosts = new Set<string>();
	for (const url of urls) {
		const match = /^(?:[a-z][a-z0-9+.-]*:)?\/\/([^/?#]+)/i.exec(url);
		hosts.add(match ? match[1] : url);
	}
	const list = [...hosts];
	return list.length > 3 ? `${list.slice(0, 3).join(", ")} and others` : list.join(", ");
}
