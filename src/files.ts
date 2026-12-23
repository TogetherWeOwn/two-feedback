import type { Context } from "hono";
import { findMedia, type OWNER } from "./items.ts";
import type { Viewer } from "./people.ts";

const FILE_POLICY = "default-src 'none'; style-src 'unsafe-inline'; sandbox";

/** A small page people can play with. It runs alone: no cookies, no network, nothing of ours. */
const PLAY_POLICY = [
	"default-src 'none'",
	// A game's rules can be compiled code. It still can't reach anything outside its page.
	"script-src 'unsafe-inline' 'wasm-unsafe-eval'",
	"style-src 'unsafe-inline'",
	"img-src data: blob:",
	"media-src data: blob:",
	"font-src data:",
	"frame-ancestors 'self'",
	"sandbox allow-scripts allow-downloads allow-pointer-lock",
].join("; ");

type Range = { offset?: number; length?: number; suffix?: number };

/** R2 returns all three fields and leaves the ones it didn't use undefined. */
function rangeOf({ offset = 0, length, suffix }: Range, size: number) {
	if (suffix !== undefined) return { start: size - suffix, end: size - 1 };
	return { start: offset, end: offset + (length ?? size - offset) - 1 };
}

/** Sends one picture or film. Phones ask for films in parts, so ranges have to work. */
export async function sendMedia(c: Context<{ Bindings: Env }>, viewer: Viewer | typeof OWNER) {
	const { version, name } = c.req.param() as { version: string; name: string };
	const file = await findMedia(c.env.DB, viewer, Number(version), name);
	if (!file) return c.notFound();
	const asked = c.req.raw.headers;
	const object = await c.env.MEDIA.get(file.hash, { range: asked, onlyIf: asked });
	if (!object) return c.notFound();
	const headers = new Headers({
		"content-type": file.type,
		etag: object.httpEtag,
		"accept-ranges": "bytes",
		// A browser asks every time, so a file closes for everyone at once when Rick hides its item.
		"cache-control": "private, no-cache",
		"content-security-policy": file.type.startsWith("text/html") ? PLAY_POLICY : FILE_POLICY,
	});
	if (!("body" in object)) return new Response(null, { status: 304, headers });
	if (!asked.has("range") || !object.range) {
		headers.set("content-length", String(object.size));
		return new Response(object.body, { headers });
	}
	const { start, end } = rangeOf(object.range, object.size);
	headers.set("content-range", `bytes ${start}-${end}/${object.size}`);
	headers.set("content-length", String(end - start + 1));
	return new Response(object.body, { status: 206, headers });
}
