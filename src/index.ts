import { Hono } from "hono";
import { admin } from "./admin.tsx";
import { agent } from "./agent.ts";
import { catalogOf, refreshCatalog } from "./catalog.ts";
import { notFound, site } from "./site.tsx";
import { tick } from "./work.ts";

// The agent has a key, so it skips the site's checks on forms and cookies.
const open = new Hono<{ Bindings: Env }>()
	.route("/agent", agent)
	.route("/", site)
	.notFound(notFound);

/** `formsTo` is another site that a form may end up on, because browsers check that too. */
function secured(response: Response, formsTo = "") {
	const secure = new Response(response.body, response);
	secure.headers.set("x-robots-tag", "noindex, nofollow");
	secure.headers.set("x-content-type-options", "nosniff");
	secure.headers.set("referrer-policy", "same-origin");
	secure.headers.set("strict-transport-security", "max-age=31536000");
	if (!secure.headers.has("content-security-policy")) {
		secure.headers.set(
			"content-security-policy",
			`default-src 'self'; form-action 'self' ${formsTo}; base-uri 'none'; frame-ancestors 'none'`,
		);
	}
	return secure;
}

export default {
	async fetch(request, env, ctx) {
		const { host } = new URL(request.url);
		if (host === new URL(env.ADMIN_URL).host) {
			// "Review as yourself" goes from the dashboard to the site.
			return secured(await admin.fetch(request, env, ctx), env.SITE_URL);
		}
		if (host === new URL(env.SITE_URL).host) {
			return secured(await open.fetch(request, env, ctx));
		}
		return new Response("Not found", { status: 404 });
	},
	async scheduled(event, env) {
		const at = new Date(event.scheduledTime);
		await tick(env, at);
		const isDaily = at.getUTCHours() === 8 && at.getUTCMinutes() < 5;
		// A new site doesn't wait until 08:00 for its first catalog.
		if (isDaily || !(await catalogOf(env.DB)).length) await refreshCatalog(env);
	},
} satisfies ExportedHandler<Env>;
