import {
	createExecutionContext,
	createScheduledController,
	waitOnExecutionContext,
} from "cloudflare:test";
import { env } from "cloudflare:workers";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { vi } from "vitest";
import type { Answer, Details } from "../src/feedback.ts";
import type { Item } from "../src/format.ts";
import worker from "../src/index.ts";
import { sha256 } from "../src/people.ts";

type Sent = { to: string; subject: string; text: string };

const OPTIONS = [
	{ value: "love", label: "I love it", tone: "good" as const },
	{ value: "no", label: "Not for me", tone: "bad" as const },
];

/** An item with this many versions, called v1, v2 and so on. */
export const item = (title: string, versions = 1, extra: Partial<Item> = {}): Item => ({
	title,
	kind: "Shirt",
	isOnSale: false,
	ownerNote: "",
	versions: Array.from({ length: versions }, (_, at) => ({
		id: `v${at + 1}`,
		made: `2026-12-0${at + 1}`,
		about: "",
		details: "",
		media: [{ src: `v${at + 1}/1.webp`, alt: `${title}, version ${at + 1}` }],
		productPhoto: false,
		picks: [],
		picksLabel: "Tap your favorites",
		...(at > 0 && { changed: `What changed in v${at + 1}`, why: `Why v${at + 1} changed` }),
	})),
	...extra,
});

/** The same, with a real product photo of every version. */
export const photos = (...given: Parameters<typeof item>): Item => {
	const work = item(...given);
	return { ...work, versions: work.versions.map((one) => ({ ...one, productPhoto: true })) };
};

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
	const hooks: { batch: string; type: string }[] = [];
	const outside = {
		poppyAnswers: true,
		isHuman: true,
		beforePoppy: async () => {},
		afterMail: async () => {},
	};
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
			await outside.beforePoppy();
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
		const post = async (type: string, body: object) => {
			const response = await go(`/api/feedback/${type}`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify(body),
			});
			return { status: response.status, ...(await response.json<{ error?: string }>()) };
		};
		return {
			go,
			items: async (type = "merch") => (await go(`/api/items/${type}`)).json<Page>(),
			/** Answers for the first time, which also says who is answering. */
			submit: async (answers: Answers, details: Partial<Details> = {}, type = "merch") =>
				post(type, {
					answers,
					details: {
						name: "Sam",
						email: "sam@example.com",
						updates: false,
						mayTakePart: true,
						turnstile: "token",
						...details,
					},
				}),
			/** Answers like someone the site already knows. */
			answer: async (answers: Answers) => post("merch", { answers }),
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

	/** Publishes an item the way the tool does: say what it needs, add what is missing, try again. */
	async function publish(slug: string, work: Item, type = "merch") {
		const paths = work.versions.flatMap(({ media }) =>
			media.flatMap(({ src, poster, full }) =>
				[src, poster, full].filter((path) => path !== undefined),
			),
		);
		const texts = new Map(paths.map((path) => [path, `${slug} ${path}`]));
		const files = Object.fromEntries(
			await Promise.all(
				[...texts].map(async ([path, text]) => [path, await sha256(text)] as const),
			),
		);
		const about = {
			title: "Merch",
			description: "Shirts and more.",
			position: 1,
			options: OPTIONS,
		};
		const put = () =>
			agent(`/items/${type}/${slug}`, {
				method: "PUT",
				body: JSON.stringify({ about, item: work, files }),
			});
		const first = await put();
		const { missing = [] } = await first.clone().json<{ missing?: string[] }>();
		if (missing.length === 0) return first;
		for (const [path, text] of texts) {
			await agent(`/files/${files[path]}?path=${path}`, { method: "PUT", body: text });
		}
		return put();
	}

	/** The files a dashboard page shows, version by version. */
	const filesOn = async (path: string) =>
		[...(await (await dash(path)).text()).matchAll(/data-media="([^"]*)"/g)].map(
			([, json]) => JSON.parse((json ?? "").replaceAll("&quot;", '"')) as MediaJson[],
		);

	const show = async (visibility: string, slugs: string[], type = "merch") =>
		dash(`/works/${type}/visibility`, { visibility, item: slugs });

	/** Makes an invitation in the dashboard and returns its link. */
	async function invite(given: { name: string; email?: string; send?: string }) {
		const page = await (await dash("/people/invite", given)).text();
		return { page, link: page.match(/https:\/\/feedback\.two\.gg\/in\/[\w-]+/)?.[0] ?? "" };
	}

	async function openAsRick() {
		const rick = openDevice();
		await rick.open((await dash("/review", {})).headers.get("location") ?? "");
		return rick;
	}

	/** Rick opens the dashboard now and presses a button under the first person later. */
	async function readFeedback() {
		const page = await (await dash("/")).text();
		const card = page.split("<form").find((form) => form.includes('action="/feedback"')) ?? "";
		const valuesOf = (field: string) =>
			[...card.matchAll(new RegExp(`name="${field}" value="([^"]*)"`, "g"))].map(
				([, v]) => v ?? "",
			);
		return (action: string, given: { note?: string; keep?: string[] } = {}) =>
			dash("/feedback", { do: action, shown: valuesOf("shown"), keep: valuesOf("keep"), ...given });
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
		filesOn,
		agent,
		publish,
		show,
		invite,
		openAsRick,
		readFeedback,
		decide,
		tick,
		linkFor,
	};
}

type MediaJson = { kind: string; src: string; poster: string | null; full: string | null };

type Answers = Record<string, Answer>;

type Page = {
	error?: string;
	items: {
		id: string;
		title: string;
		visibility?: string;
		said?: string;
		versions: {
			ref: string;
			name: string;
			changed: string | null;
			media: MediaJson[];
			productPhoto: boolean;
		}[];
	}[];
	mine: Answers;
	hasPairs: boolean;
	isReady: boolean;
	me: { name: string; email: string; updates: boolean } | null;
};

export const love = { value: "love", picks: [], note: "", reasons: [] };
export const no = { value: "no", picks: [], note: "", reasons: [] };
export const nothing = { value: null, picks: [], note: "", reasons: [] };
