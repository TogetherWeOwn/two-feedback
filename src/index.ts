import { Hono } from "hono";
import { admin } from "./admin.tsx";
import { agent } from "./agent.ts";
import { notFound, site } from "./site.tsx";
import { tick } from "./work.ts";

// The agent has a key, so it skips the site's checks on forms and cookies.
const open = new Hono<{ Bindings: Env }>()
	.route("/agent", agent)
	.route("/", site)
	.notFound(notFound);

function secured(response: Response) {
	const secure = new Response(response.body, response);
	secure.headers.set("x-robots-tag", "noindex, nofollow");
	secure.headers.set("x-content-type-options", "nosniff");
	secure.headers.set("referrer-policy", "same-origin");
	secure.headers.set("strict-transport-security", "max-age=31536000");
	if (!secure.headers.has("content-security-policy")) {
		secure.headers.set(
			"content-security-policy",
			"default-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
		);
	}
	return secure;
}

export default {
	async fetch(request, env, ctx) {
		const { host } = new URL(request.url);
		if (host === new URL(env.ADMIN_URL).host) {
			return secured(await admin.fetch(request, env, ctx));
		}
		if (host === new URL(env.SITE_URL).host) {
			return secured(await open.fetch(request, env, ctx));
		}
		return new Response("Not found", { status: 404 });
	},
	async scheduled(event, env) {
		await tick(env, new Date(event.scheduledTime));
	},
} satisfies ExportedHandler<Env>;
