import type { Context } from "hono";
import { contentType } from "./round.ts";

const PAGE_POLICY = [
	"default-src 'self'",
	"script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com",
	"style-src 'self' 'unsafe-inline'",
	"img-src 'self' blob: data:",
	"frame-src https://challenges.cloudflare.com",
	"form-action 'self'",
	"base-uri 'none'",
	"frame-ancestors 'none'",
].join("; ");

type Range = { offset?: number; length?: number; suffix?: number };

/** R2 returns all three fields and leaves the ones it didn't use undefined. */
function rangeOf({ offset = 0, length, suffix }: Range, size: number) {
	if (suffix !== undefined) return { start: size - suffix, end: size - 1 };
	return { start: offset, end: offset + (length ?? size - offset) - 1 };
}

/** Sends one stored file. Phones ask for films in parts, so ranges have to work. */
export async function sendFile(c: Context<{ Bindings: Env }>, path: string, hash: string) {
	const asked = c.req.raw.headers;
	const object = await c.env.MEDIA.get(hash, { range: asked, onlyIf: asked });
	if (!object) return c.notFound();
	const type = contentType(path) ?? "application/octet-stream";
	const headers = new Headers({
		"content-type": type,
		etag: object.httpEtag,
		"accept-ranges": "bytes",
		"cache-control": type.startsWith("text/html") ? "private, no-cache" : "private, max-age=3600",
		"content-security-policy": type.startsWith("text/html")
			? PAGE_POLICY
			: "default-src 'none'; style-src 'unsafe-inline'; sandbox",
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

export async function hashOf(db: D1Database, roundId: number, path: string) {
	const file = await db
		.prepare("SELECT hash FROM files WHERE round_id = ? AND path = ?")
		.bind(roundId, path)
		.first<{ hash: string }>();
	return file?.hash ?? null;
}

/** The picture, film or poster that `which` names: "image", "2" or "2-poster". */
export function mediaPath(
	version: { image: string | null; media: { src: string; poster?: string }[] },
	which: string,
) {
	if (which === "image") return version.image;
	const [index, poster] = which.split("-");
	const item = version.media[Number(index)];
	return (poster ? item?.poster : item?.src) ?? null;
}
