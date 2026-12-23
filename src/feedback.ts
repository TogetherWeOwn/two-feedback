import { z } from "zod";
import { type Item, mayOpen, versionsOf } from "./items.ts";
import type { Person, Viewer } from "./people.ts";

const Answer = z.strictObject({
	value: z.string().nullable(),
	picks: z.array(z.string()).max(40),
	note: z.string().trim().max(1000),
});

export type Answer = z.infer<typeof Answer>;

export const Details = z.strictObject({
	name: z.string().trim().min(1).max(80),
	email: z
		.string()
		.trim()
		.toLowerCase()
		.max(254)
		.pipe(z.union([z.literal(""), z.email()])),
	updates: z.boolean(),
	/** The guest is an adult and lives where we can take feedback from. */
	mayTakePart: z.boolean(),
	turnstile: z.string().max(4096).optional(),
});

export type Details = z.infer<typeof Details>;

export const Submission = z.strictObject({
	answers: z.record(z.string(), Answer),
	/** Asked once. After that we know who is answering. */
	details: Details.optional(),
});

/** Who an answer is from. Without a confirmed address, it belongs to the device that sent it. */
export type Sender = { person: Person; session: string; isConfirmed: boolean };

/** Finds the version each answer is about. Returns null when one of them doesn't fit. */
export function matchAnswers(items: Item[], given: Record<string, Answer>) {
	const versions = new Map(items.flatMap(versionsOf).map((version) => [version.ref, version]));
	const answers: (Answer & { version: number })[] = [];
	for (const [ref, answer] of Object.entries(given)) {
		const version = versions.get(ref);
		if (!version) return null;
		const { value, picks } = answer;
		if (value !== null && !version.options.some((option) => option.value === value)) return null;
		if (!picks.every((pick) => version.picks.includes(pick))) return null;
		answers.push({ ...answer, version: version.id });
	}
	return answers;
}

/** Someone we know, or a device that already sent feedback and hasn't confirmed its address yet. */
export async function senderOf(db: D1Database, viewer: Viewer): Promise<Sender | null> {
	const { person, session } = viewer;
	if (!session) return null;
	if (person) return { person, session, isConfirmed: true };
	const pending = await db
		.prepare(
			`SELECT p.* FROM feedback f JOIN people p ON p.id = f.person_id
			WHERE f.session = ? AND f.is_confirmed = 0 ORDER BY f.updated_at DESC LIMIT 1`,
		)
		.bind(session)
		.first<Person>();
	return pending && { person: pending, session, isConfirmed: false };
}

const isEmpty = ({ value, picks, note }: Answer) => value === null && !picks.length && !note;

/** Saves answers. An answer that says nothing takes the earlier one back. */
export async function saveAnswers(
	db: D1Database,
	{ person, session, isConfirmed }: Sender,
	answers: (Answer & { version: number })[],
) {
	const now = Date.now();
	const countsAlone = isConfirmed && (person.is_owner === 1 || person.is_trusted === 1);
	const [mine, owner] = isConfirmed ? ["person_id", person.id] : ["session", session];
	const kept = answers.filter((answer) => !isEmpty(answer));
	const taken = answers.filter(isEmpty).map((answer) => answer.version);
	await db.batch([
		db
			.prepare(
				`DELETE FROM feedback WHERE ${mine} = ?1 AND is_confirmed = ?2
				AND version_id IN (SELECT value FROM json_each(?3))`,
			)
			.bind(owner, Number(isConfirmed), JSON.stringify(taken)),
		db
			.prepare(
				`INSERT INTO feedback (version_id, value, picks, note, person_id, session, is_confirmed,
					status, approved_at, created_at, updated_at)
				SELECT value ->> 'version', value ->> 'value', value -> 'picks', value ->> 'note',
					?2, ?3, ?4, ?5, ?6, ?7, ?7
				FROM json_each(?1) WHERE true
				ON CONFLICT (version_id, ${mine}) WHERE is_confirmed = ${Number(isConfirmed)} DO UPDATE SET
					value = excluded.value, picks = excluded.picks, note = excluded.note,
					person_id = excluded.person_id, session = excluded.session,
					status = excluded.status, approved_at = excluded.approved_at,
					owner_note = '', batch_id = NULL, updated_at = excluded.updated_at
				WHERE feedback.value IS NOT excluded.value OR feedback.picks <> excluded.picks
					OR feedback.note <> excluded.note`,
			)
			.bind(
				JSON.stringify(kept),
				person.id,
				session,
				Number(isConfirmed),
				countsAlone ? "approved" : "waiting",
				countsAlone ? now : null,
				now,
			),
		db.prepare("UPDATE people SET seen_at = ? WHERE id = ?").bind(now, person.id),
	]);
}

/**
 * Marks everything a device sent under one address as really from that person. It replaces
 * what they said earlier about the same versions.
 */
export async function confirmFeedback(
	db: D1Database,
	link: { session: string | null; person_id: number; wants_updates: number; created_at: number },
) {
	const now = Date.now();
	await db.batch([
		db
			.prepare(
				`UPDATE people SET updates_at = ?1 WHERE id = ?2 AND updates_at IS NULL
				AND ?3 = 1 AND ?4 > COALESCE(stopped_at, 0)`,
			)
			.bind(now, link.person_id, link.wants_updates, link.created_at),
		db
			.prepare(
				`DELETE FROM feedback WHERE person_id = ?1 AND is_confirmed = 1 AND version_id IN (
					SELECT version_id FROM feedback WHERE person_id = ?1 AND session = ?2 AND is_confirmed = 0)`,
			)
			.bind(link.person_id, link.session),
		db
			.prepare(
				`UPDATE feedback SET is_confirmed = 1,
					status = CASE WHEN status = 'waiting' AND EXISTS (
						SELECT 1 FROM people WHERE id = ?1 AND (is_owner = 1 OR is_trusted = 1)
					) THEN 'approved' ELSE status END,
					approved_at = COALESCE(approved_at, ?3)
				WHERE person_id = ?1 AND session = ?2 AND is_confirmed = 0`,
			)
			.bind(link.person_id, link.session, now),
	]);
}

/** SQL that is true for feedback `f` from this viewer. It takes two bindings from `isMine`. */
export const MINE = `((f.person_id = ?1 AND f.is_confirmed = 1) OR (f.session = ?2 AND f.is_confirmed = 0))`;

export const isMine = (viewer: Viewer) => [viewer.person?.id ?? 0, viewer.session] as const;

/** What this viewer already said about the items of one type that they may still open. */
export async function answersOf(db: D1Database, viewer: Viewer, type: string) {
	const { results } = await db
		.prepare(
			`SELECT i.slug || '/' || v.key AS ref, f.value, f.picks, f.note FROM feedback f
			JOIN versions v ON v.id = f.version_id JOIN items i ON i.id = v.item_id
			WHERE ${MINE} AND i.type = ?3 AND v.is_held <= ?5
			AND i.visibility IN (SELECT value FROM json_each(?4)) ORDER BY f.updated_at`,
		)
		.bind(...isMine(viewer), type, mayOpen(viewer), viewer.person?.is_owner ?? 0)
		.all<{ ref: string; value: string | null; picks: string; note: string }>();
	return Object.fromEntries(
		results.map(({ ref, value, picks, note }) => [
			ref,
			{ value, picks: JSON.parse(picks) as string[], note },
		]),
	);
}

/** How many of the items someone may open are answered, by type. An older version doesn't count. */
export async function countAnswered(db: D1Database, viewer: Viewer, allowed: string) {
	const { results } = await db
		.prepare(
			`SELECT i.type, COUNT(DISTINCT i.id) AS items,
				COUNT(DISTINCT CASE WHEN f.id IS NOT NULL THEN i.id END) AS answered
			FROM items i JOIN versions v ON v.item_id = i.id
				AND v.number = (SELECT MAX(number) FROM versions WHERE item_id = i.id AND is_held <= ?4)
			LEFT JOIN feedback f ON f.version_id = v.id AND ${MINE}
			WHERE i.visibility IN (SELECT value FROM json_each(?3)) GROUP BY i.type`,
		)
		.bind(...isMine(viewer), allowed, viewer.person?.is_owner ?? 0)
		.all<{ type: string; items: number; answered: number }>();
	return new Map(results.map((row) => [row.type, row]));
}

export type Vote = {
	id: number;
	version_id: number;
	value: string | null;
	picks: string;
	note: string;
	name: string | null;
	person_id: number | null;
	is_confirmed: number;
	is_owner: number;
	owner_note: string;
};

/**
 * One row for each person's answer to each version of a type. A confirmed answer wins over an
 * unconfirmed one under the same address, however new that one is.
 */
export async function votesOn(db: D1Database, type: string, statuses: ("approved" | "waiting")[]) {
	const { results } = await db
		.prepare(
			`SELECT * FROM (
				SELECT f.id, f.version_id, f.value, f.picks, f.note, f.person_id, f.is_confirmed, f.owner_note,
					p.name, COALESCE(p.is_owner, 0) * f.is_confirmed AS is_owner,
					ROW_NUMBER() OVER (
						PARTITION BY f.version_id, COALESCE(f.person_id, -f.id)
						ORDER BY f.is_confirmed DESC, f.updated_at DESC
					) AS nth
				FROM feedback f JOIN versions v ON v.id = f.version_id JOIN items i ON i.id = v.item_id
				LEFT JOIN people p ON p.id = f.person_id
				WHERE i.type = ?1 AND f.status IN (SELECT value FROM json_each(?2))
			) WHERE nth = 1 ORDER BY is_owner DESC, id`,
		)
		.bind(type, JSON.stringify(statuses))
		.all<Vote>();
	return results;
}

export async function deletePerson(db: D1Database, personId: number) {
	await db.prepare("DELETE FROM people WHERE id = ?").bind(personId).run();
}

/** Deletes what an unknown device sent, and any address that only it used. */
export async function deleteSession(db: D1Database, session: string) {
	await db.batch([
		db
			.prepare(
				`DELETE FROM people WHERE is_owner = 0 AND is_invited = 0 AND email_confirmed_at IS NULL
				AND id IN (SELECT person_id FROM feedback WHERE session = ?1 AND is_confirmed = 0)
				AND id NOT IN (SELECT person_id FROM feedback
					WHERE person_id IS NOT NULL AND (session IS NULL OR session <> ?1))`,
			)
			.bind(session),
		db.prepare("DELETE FROM feedback WHERE session = ? AND is_confirmed = 0").bind(session),
		db.prepare("DELETE FROM sessions WHERE hash = ?").bind(session),
	]);
}
