import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";

export const DAY = 24 * 60 * 60 * 1000;
const SESSION_LIFE = 180 * DAY;
const COOKIE = "__Host-feedback";

export type Person = {
	id: number;
	email: string | null;
	name: string;
	email_confirmed_at: number | null;
	updates_at: number | null;
	stopped_at: number | null;
	stop_token: string;
	is_owner: number;
	is_trusted: number;
	is_blocked: number;
	is_invited: number;
	/** When they said they are 18 or older. Older rows also say they live outside the UK and Europe. */
	agreed_at: number | null;
};

/** The rows of one statement in a D1 batch. */
export const rowsOf = <T>(result: D1Result | undefined) => (result?.results ?? []) as T[];

export type Viewer = { session: string | null; person: Person | null };

export function newToken() {
	const bytes = crypto.getRandomValues(new Uint8Array(32));
	return btoa(String.fromCharCode(...bytes))
		.replaceAll("+", "-")
		.replaceAll("/", "_")
		.replaceAll("=", "");
}

export async function sha256(text: string) {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
	return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function viewerOf(c: Context<{ Bindings: Env }>): Promise<Viewer> {
	const token = getCookie(c, COOKIE);
	if (!token) return { session: null, person: null };
	const hash = await sha256(token);
	const row = await c.env.DB.prepare(
		`SELECT s.hash AS session, p.* FROM sessions s LEFT JOIN people p ON p.id = s.person_id
		WHERE s.hash = ? AND s.expires_at > ?`,
	)
		.bind(hash, Date.now())
		.first<Person & { session: string }>();
	if (!row) return { session: null, person: null };
	return { session: row.session, person: row.id ? row : null };
}

/** Gives this device a session. A person is set only when they proved who they are. */
export async function startSession(c: Context<{ Bindings: Env }>, personId: number | null) {
	const token = newToken();
	const hash = await sha256(token);
	await c.env.DB.prepare("INSERT INTO sessions (hash, person_id, expires_at) VALUES (?, ?, ?)")
		.bind(hash, personId, Date.now() + SESSION_LIFE)
		.run();
	setCookie(c, COOKIE, token, {
		path: "/",
		secure: true,
		httpOnly: true,
		sameSite: "Lax",
		maxAge: SESSION_LIFE / 1000,
	});
	return hash;
}

/** Makes this browser a stranger again. What it sent stays, without a way back from here. */
export async function endSession(c: Context<{ Bindings: Env }>, session: string | null) {
	await c.env.DB.prepare("DELETE FROM sessions WHERE hash = ?").bind(session).run();
	deleteCookie(c, COOKIE, { path: "/", secure: true });
}

export async function findOrAddPerson(db: D1Database, email: string | null, name: string) {
	const now = Date.now();
	const person = await db
		.prepare(
			`INSERT INTO people (email, name, stop_token, created_at, seen_at)
			VALUES (?, ?, COALESCE((SELECT token FROM stop_links WHERE email_hash = ?), ?), ?, ?)
			ON CONFLICT (email) DO UPDATE SET seen_at = excluded.seen_at RETURNING *`,
		)
		.bind(email, name, email && (await sha256(email)), newToken(), now, now)
		.first<Person>();
	if (!person) throw new Error("The person was not saved");
	return person;
}

/** Keeps the stop link of an email working when the person deletes their feedback first. */
export async function keepStopLink(db: D1Database, to: { email: string; stop_token: string }) {
	await db
		.prepare(
			`INSERT INTO stop_links (email_hash, token, mailed_at) VALUES (?, ?, ?)
			ON CONFLICT (email_hash) DO UPDATE SET token = excluded.token, mailed_at = excluded.mailed_at`,
		)
		.bind(await sha256(to.email), to.stop_token, Date.now())
		.run();
}

/** Returns false when we no longer know whose link this is. */
export async function refuseInvites(db: D1Database, stopToken: string) {
	const email = await db
		.prepare("SELECT email FROM people WHERE stop_token = ?")
		.bind(stopToken)
		.first<string>("email");
	const hash = email
		? await sha256(email)
		: await db
				.prepare("SELECT email_hash FROM stop_links WHERE token = ?")
				.bind(stopToken)
				.first<string>("email_hash");
	if (!hash) return false;
	await db
		.prepare("INSERT INTO refusals (email_hash, created_at) VALUES (?, ?) ON CONFLICT DO NOTHING")
		.bind(hash, Date.now())
		.run();
	return true;
}

export async function refusesInvites(db: D1Database, email: string) {
	const row = await db
		.prepare("SELECT 1 FROM refusals WHERE email_hash = ?")
		.bind(await sha256(email))
		.first();
	return row !== null;
}

const LINK_LIFE = { confirm: 7 * DAY, signin: DAY / 24, invite: 60 * DAY };

export async function makeLink(
	env: Env,
	kind: keyof typeof LINK_LIFE,
	personId: number,
	path: string,
	asked: { session: string; wantsUpdates: boolean } | null = null,
) {
	const token = newToken();
	const now = Date.now();
	await env.DB.prepare(
		`INSERT INTO links (hash, kind, person_id, session, wants_updates, path, created_at, expires_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
	)
		.bind(
			await sha256(token),
			kind,
			personId,
			asked?.session ?? null,
			Number(asked?.wantsUpdates ?? false),
			path,
			now,
			now + LINK_LIFE[kind],
		)
		.run();
	return `${env.SITE_URL}/in/${token}`;
}

export async function isOn(db: D1Database, key: "emails") {
	const row = await db
		.prepare("SELECT value FROM settings WHERE key = ?")
		.bind(key)
		.first<{ value: string }>();
	return row?.value === "on";
}
