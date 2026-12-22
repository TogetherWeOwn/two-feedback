import {
	createExecutionContext,
	createScheduledController,
	waitOnExecutionContext,
} from "cloudflare:test";
import { env } from "cloudflare:workers";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { vi } from "vitest";
import worker from "../src/index.ts";
import { sha256 } from "../src/people.ts";
import type { Round } from "../src/round.ts";

type Sent = { to: string; subject: string; text: string };

const OPTIONS = [
	{ value: "love", label: "I love it", tone: "good" as const },
	{ value: "no", label: "Not for me", tone: "bad" as const },
];

export const question = (id: string, extra: Partial<Round["questions"][number]> = {}) => ({
	id,
	label: `Design ${id}`,
	image: `img/${id}.webp`,
	media: [{ src: `img/${id}.webp`, alt: `The ${id} design` }],
	options: OPTIONS,
	picks: [],
	...extra,
});

export const revision = (id: string, revises: string) =>
	question(id, {
		revises,
		changed: `What changed in ${id}`,
		why: `Why ${id} changed`,
	});

const signing = await generateKeyPair("RS256", { extractable: true });
const stranger = await generateKeyPair("RS256");

const accessToken = (key: CryptoKey, audience: string, email?: string) =>
	new SignJWT(email ? { email } : {})
		.setProtectedHeader({ alg: "RS256", kid: "test" })
		.setIssuer("https://access.test")
		.setAudience(audience)
		.setExpirationTime("10y")
		.sign(key);

export const tokens = {
	good: await accessToken(signing.privateKey, "test-audience", "Rick@example.com"),
	otherApp: await accessToken(signing.privateKey, "another-app", "rick@example.com"),
	forged: await accessToken(stranger.privateKey, "test-audience", "rick@example.com"),
	someoneElse: await accessToken(signing.privateKey, "test-audience", "sam@example.com"),
	nobody: await accessToken(signing.privateKey, "test-audience"),
};

/** One running site with its outside world: email, Turnstile, Access and Poppy. */
export function openWorld() {
	const mails: Sent[] = [];
	const hooks: { batch: string; round: string }[] = [];
	const outside = { poppyAnswers: true, isHuman: true, afterMail: async () => {} };
	const bindings = {
		...env,
		EMAIL: {
			send: async (mail: Sent) => {
				mails.push(mail);
				await outside.afterMail();
				return { messageId: "test" };
			},
		},
	} as unknown as Env;

	vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = String(input instanceof Request ? input.url : input);
		if (url === "https://access.test/cdn-cgi/access/certs") {
			const key = {
				...(await exportJWK(signing.publicKey)),
				kid: "test",
				alg: "RS256",
			};
			return Response.json({ keys: [key] });
		}
		if (url === "https://poppy.test/hook") {
			if (!outside.poppyAnswers) return new Response("Down", { status: 503 });
			hooks.push(JSON.parse(String(init?.body)));
			return new Response("OK");
		}
		if (url === "https://challenges.cloudflare.com/turnstile/v0/siteverify") {
			return Response.json({ success: outside.isHuman });
		}
		throw new Error(`Unexpected request to ${url}`);
	});

	async function send(request: Request) {
		const ctx = createExecutionContext();
		const response = await worker.fetch(
			request as Parameters<typeof worker.fetch>[0],
			bindings,
			ctx,
		);
		await waitOnExecutionContext(ctx);
		return response;
	}

	function openDevice() {
		let cookie = "";
		const go = async (path: string, init: RequestInit = {}) => {
			const headers = new Headers(init.headers);
			if (cookie) headers.set("cookie", cookie);
			if (init.method && !headers.has("origin")) headers.set("origin", env.SITE_URL);
			const response = await send(new Request(new URL(path, env.SITE_URL), { ...init, headers }));
			const set = response.headers.get("set-cookie");
			if (set) cookie = set.split(";")[0] ?? "";
			return response;
		};
		return {
			go,
			round: async (path: string) => (await go(`/api/round/${path}`)).json<RoundJson>(),
			submit: async (path: string, given: Partial<Given> = {}) => {
				const response = await go(`/api/round/${path}`, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({
						name: "Sam",
						email: "sam@example.com",
						updates: false,
						mayTakePart: true,
						note: "",
						answers: {},
						turnstile: "token",
						...given,
					}),
				});
				return {
					status: response.status,
					...(await response.json<{ error?: string }>()),
				};
			},
			open: async (link: string) => go(link, { method: "POST" }),
		};
	}

	async function dash(path: string, form?: Record<string, string | string[]>, token = tokens.good) {
		const body = new FormData();
		for (const [name, value] of Object.entries(form ?? {})) {
			for (const each of [value].flat()) body.append(name, each);
		}
		return send(
			new Request(new URL(path, env.ADMIN_URL), {
				method: form ? "POST" : "GET",
				headers: { "cf-access-jwt-assertion": token, origin: env.ADMIN_URL },
				body: form ? body : undefined,
			}),
		);
	}

	const agent = async (path: string, init: { method?: string; body?: BodyInit } = {}) =>
		send(
			new Request(new URL(`/agent${path}`, env.SITE_URL), {
				...init,
				headers: { authorization: "Bearer agent-key" },
			}),
		);

	async function publish(slug: string, questions: ReturnType<typeof question>[], type = "merch") {
		const round = {
			type,
			slug,
			title: `Title of ${slug}`,
			description: "Tell us what you think.",
			cover: "img/cover.webp",
			made: "2026-12-22",
			questions,
		};
		const paths = ["index.html", "img/cover.webp", ...questions.map((q) => q.image)];
		const files = await Promise.all(
			[...new Set(paths)].map(async (path) => {
				const text = `${slug} ${path}`;
				const bytes = new TextEncoder().encode(text);
				return { path, bytes, hash: await sha256(text) };
			}),
		);
		const put = () =>
			agent("/rounds", {
				method: "PUT",
				body: JSON.stringify({
					type: { title: "Merch", description: "Shirts and more." },
					round,
					files: files.map(({ path, hash }) => ({ path, hash })),
				}),
			});
		const first = await put();
		if (!first.ok) return first;
		const { missing } = await first.clone().json<{ missing?: string[] }>();
		if (!missing) return first;
		for (const file of files.filter(({ hash }) => missing.includes(hash))) {
			await agent(`/files/${file.hash}?path=${file.path}`, {
				method: "PUT",
				body: file.bytes,
			});
		}
		return put();
	}

	const idOf = async (slug: string) =>
		(await env.DB.prepare("SELECT id FROM rounds WHERE slug = ?").bind(slug).first<number>("id")) ??
		0;

	const show = async (slug: string, visibility: string) =>
		dash(`/rounds/${await idOf(slug)}`, { visibility, open: "on" });

	/** Rick opens the dashboard now and presses a button under the first response later. */
	async function readFeedback() {
		const page = await (await dash("/")).text();
		const card = page.split("<form").find((form) => form.includes('action="/responses/')) ?? "";
		const valuesOf = (field: string) =>
			[...card.matchAll(new RegExp(`name="${field}" value="([^"]*)"`, "g"))].map(
				([, v]) => v ?? "",
			);
		const path = card.match(/action="([^"]*)"/)?.[1] ?? "/nothing-is-waiting";
		return (action: string, given: { note?: string; keep?: string[] } = {}) =>
			dash(path, { do: action, read: valuesOf("read"), keep: valuesOf("keep"), ...given });
	}

	const decide = async (action: string, given: { note?: string; keep?: string[] } = {}) =>
		(await readFeedback())(action, given);

	const tick = (minutesFromNow = 0) => {
		vi.setSystemTime(Date.now() + minutesFromNow * 60_000);
		return worker.scheduled(createScheduledController({ scheduledTime: new Date() }), bindings);
	};

	/** The link in the last email to someone. */
	const linkFor = (to: string) =>
		mails.findLast((mail) => mail.to === to)?.text.match(/https:\S+\/in\/\S+/)?.[0] ?? "";

	return {
		send,
		mails,
		hooks,
		outside,
		openDevice,
		dash,
		agent,
		publish,
		idOf,
		show,
		readFeedback,
		decide,
		tick,
		linkFor,
	};
}

export type Given = {
	name: string;
	email: string;
	updates: boolean;
	mayTakePart: boolean;
	note: string;
	answers: Record<string, { value: string | null; picks: string[]; note: string }>;
	turnstile: string;
};

type RoundJson = {
	error?: string;
	designs: {
		id: string;
		versions: {
			ref: string;
			name: string;
			changed: string | null;
			why: string | null;
			image: string;
		}[];
	}[];
	moved: { id: string; url: string }[];
	mine: { answers: Given["answers"]; note: string; sent: boolean };
	me: { name: string; email: string; updates: boolean } | null;
};

export const love = { value: "love", picks: [], note: "" };
export const no = { value: "no", picks: [], note: "" };
