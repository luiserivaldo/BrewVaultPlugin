import { requestUrl, type RequestUrlResponse } from "obsidian";
import {
	MAX_REMOTE_RESOURCE_BYTES,
	MAX_REMOTE_STYLESHEET_BYTES,
	bytesToDataUrl,
	embeddableMediaType,
	isWebUrl,
	type RemoteFetcher,
} from "../themes/remoteResources";

/**
 * BrewVault's only network access. It runs when the user imports a style
 * from Homebrewery or chooses to download a style's online images and fonts;
 * nothing else in the plugin fetches anything. Obsidian's `requestUrl` is
 * used because it is not subject to the browser's CORS rules, so any host
 * a Homebrewery theme links to can be downloaded.
 */
const REQUEST_TIMEOUT_MS = 30_000;

export function createRemoteFetcher(): RemoteFetcher {
	return {
		async text(url) {
			const response = await get(url);
			if (response.arrayBuffer.byteLength > MAX_REMOTE_STYLESHEET_BYTES) {
				throw new Error(`larger than ${MAX_REMOTE_STYLESHEET_BYTES / (1024 * 1024)} MB`);
			}
			return response.text;
		},
		async dataUrl(url) {
			const response = await get(url);
			const bytes = new Uint8Array(response.arrayBuffer);
			if (bytes.byteLength === 0) throw new Error("the server sent an empty file");
			if (bytes.byteLength > MAX_REMOTE_RESOURCE_BYTES) {
				throw new Error(`larger than ${MAX_REMOTE_RESOURCE_BYTES / (1024 * 1024)} MB`);
			}
			const contentType = header(response, "content-type");
			const mediaType = embeddableMediaType(url, contentType, bytes);
			if (!mediaType) {
				throw new Error(`not an image or font (the server sent ${contentType?.split(";")[0] || "an unknown file type"})`);
			}
			return bytesToDataUrl(bytes, mediaType);
		},
	};
}

async function get(url: string): Promise<RequestUrlResponse> {
	if (!isWebUrl(url)) throw new Error("not a web address");
	let timer: number | undefined;
	const timeout = new Promise<never>((_, reject) => {
		timer = window.setTimeout(
			() => reject(new Error(`no response within ${REQUEST_TIMEOUT_MS / 1000} seconds`)),
			REQUEST_TIMEOUT_MS
		);
	});
	try {
		let response: RequestUrlResponse;
		try {
			response = await Promise.race([requestUrl({ url, method: "GET", throw: false }), timeout]);
		} catch (error) {
			// Connection failures (offline, unknown host, refused) land here.
			throw new Error(`could not connect: ${error instanceof Error ? error.message : String(error)}`);
		}
		if (response.status < 200 || response.status >= 300) {
			throw new Error(`the server answered HTTP ${response.status}${STATUS_NAMES[response.status] ? ` (${STATUS_NAMES[response.status]})` : ""}`);
		}
		return response;
	} finally {
		if (timer !== undefined) window.clearTimeout(timer);
	}
}

const STATUS_NAMES: Record<number, string> = {
	401: "sign-in required",
	403: "access denied",
	404: "not found",
	410: "removed",
	429: "too many requests",
	500: "server error",
	502: "bad gateway",
	503: "unavailable",
};

function header(response: RequestUrlResponse, name: string): string | null {
	for (const [key, value] of Object.entries(response.headers ?? {})) {
		if (key.toLowerCase() === name) return value;
	}
	return null;
}
