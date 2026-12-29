import { z } from "zod";
import { ITEM_KIND, type Item, mayOpen, versionsOf } from "./items.ts";
import type { Person, Viewer } from "./people.ts";

/** Why someone answered the way they did, in the words they tap. */
export const REASONS = [
	"the joke",
	"the drawing",
	"the product",
	"the colors",
	"too small",
	"I don't get it",
	"too much logo",
];

/** The type of work that people buy, so the only one where we ask which of two they would buy. */
const BOUGHT = "merch";
export const hasPairs = (type: string) => type === BOUGHT;

/** Which of two versions someone would buy. The first is the one with the lower id. */
const CHOICES = ["first", "second", "neither"];

const Answer = z.strictObject({
	value: z.string().nullable(),
	picks: z.array(z.string()).max(40),
	note: z.string().trim().max(1000),
	/** Pages and drafts from before we asked for reasons don't have any. */
	reasons: z.array(z.string()).max(40).default([]),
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
	/** By version, like "fish/v1", or by pair, like "fish/v1+fish/v2" with the lower id first. */
	answers: z.record(z.string(), Answer).default({}),
	interests: z.record(z.string(), z.array(z.string().max(80)).max(100)).default({}),
	/** Asked once. After that we know who is answering. */
	details: Details.optional(),
});

/** Who an answer is from. Without a confirmed address, it belongs to the device that sent it. */
export type Sender = { person: Person; session: string; isConfirmed: boolean };

export type Matched = Answer & {
	version: number | null;
	opponent: number | null;
	item: number | null;
};

/** Finds the version or the pair each answer is about. Returns null when one of them doesn't fit. */
export function matchAnswers(items: Item[], given: Record<string, Answer>) {
	const versions = new Map(
		items.flatMap((item) => versionsOf(item).map((version) => [version.ref, { item, version }])),
	);
	const answers: Matched[] = [];
	for (const [ref, answer] of Object.entries(given)) {
		const named = ref.split("+");
		const [first, second, ...more] = named.flatMap((one) => versions.get(one) ?? []);
		if (!first || more.length > 0 || named.length !== (second ? 2 : 1)) return null;
		const { value, picks, note, reasons } = answer;
		if (second) {
			const canPair =
				hasPairs(first.item.type) &&
				first.version.productKind === second.version.productKind &&
				first.version.isProductPhoto &&
				second.version.isProductPhoto &&
				first.version.id < second.version.id;
			if (!canPair || picks.length > 0 || note) return null;
		}
		const choices = second ? CHOICES : first.version.options.map((option) => option.value);
		if (value !== null && !choices.includes(value)) return null;
		if (!picks.every((pick) => first.version.picks.includes(pick))) return null;
		if (!reasons.every((reason) => REASONS.includes(reason))) return null;
		answers.push({
			...answer,
			// In one order, so tapping the same reasons again changes nothing.
			reasons: value === null ? [] : REASONS.filter((reason) => reasons.includes(reason)),
			version: first.version.id,
			item: null,
			opponent: second?.version.id ?? null,
		});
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
	answers: Matched[],
) {
	const now = Date.now();
	const countsAlone = isConfirmed && (person.is_owner === 1 || person.is_trusted === 1);
	const [mine, owner] = isConfirmed ? ["person_id", person.id] : ["session", session];
	const kept = answers.filter((answer) => !isEmpty(answer));
	const taken = answers.filter(isEmpty);
	const change = `DO UPDATE SET
		value = excluded.value, picks = excluded.picks, note = excluded.note, reasons = excluded.reasons,
		person_id = excluded.person_id, session = excluded.session,
		status = excluded.status, approved_at = excluded.approved_at,
		owner_note = '', batch_id = NULL, updated_at = excluded.updated_at
		WHERE feedback.value IS NOT excluded.value OR feedback.picks <> excluded.picks
			OR feedback.note <> excluded.note OR feedback.reasons <> excluded.reasons`;
	const sameState = `WHERE is_confirmed = ${Number(isConfirmed)}`;
	await db.batch([
		db
			.prepare(
				`DELETE FROM feedback WHERE ${mine} = ?1 AND is_confirmed = ?2
				AND EXISTS (SELECT 1 FROM json_each(?3) j WHERE j.value ->> 'version' IS version_id AND j.value ->> 'item' IS interest_item_id
					AND j.value ->> 'opponent' IS opponent_id)`,
			)
			.bind(owner, Number(isConfirmed), JSON.stringify(taken)),
		db
			.prepare(
				`INSERT INTO feedback (version_id, opponent_id, interest_item_id, value, picks, note, reasons, person_id,
					session, is_confirmed, status, approved_at, created_at, updated_at)
				SELECT value ->> 'version', value ->> 'opponent', value ->> 'item', value ->> 'value', value -> 'picks',
					value ->> 'note', value -> 'reasons', ?2, ?3, ?4, ?5, ?6, ?7, ?7
				FROM json_each(?1) WHERE true
				ON CONFLICT (version_id, ${mine}) ${sameState} AND opponent_id IS NULL ${change}
				ON CONFLICT (version_id, opponent_id, ${mine}) ${sameState} AND opponent_id IS NOT NULL
					${change}
				ON CONFLICT (interest_item_id, ${mine}) ${sameState} AND interest_item_id IS NOT NULL ${change}`,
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
 * what they said earlier about the same versions and the same pairs.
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
				`DELETE FROM feedback WHERE person_id = ?1 AND is_confirmed = 1 AND EXISTS (
					SELECT 1 FROM feedback f WHERE f.person_id = ?1 AND f.session = ?2 AND f.is_confirmed = 0
					AND f.version_id IS feedback.version_id AND f.opponent_id IS feedback.opponent_id
					AND f.interest_item_id IS feedback.interest_item_id)`,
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

/**
 * What this viewer already said about the items of one type that they may still open. A pair is left
 * out when either side is hidden from them or isn't a product photo anymore.
 */
export async function answersOf(db: D1Database, viewer: Viewer, type: string) {
	const { results } = await db
		.prepare(
			`WITH open AS (
				SELECT v.id, i.slug || '/' || v.key AS ref, v.is_product_photo, COALESCE(v.product_kind, ${ITEM_KIND}) AS product_kind
				FROM versions v JOIN items i ON i.id = v.item_id
				WHERE i.type = ?3 AND v.is_held <= ?5
				AND i.visibility IN (SELECT value FROM json_each(?4))
			)
			SELECT v.ref || COALESCE('+' || o.ref, '') AS ref, f.value, f.picks, f.note, f.reasons
			FROM feedback f JOIN open v ON v.id = f.version_id LEFT JOIN open o ON o.id = f.opponent_id
			WHERE ${MINE} AND (f.opponent_id IS NULL OR (v.is_product_photo = 1 AND o.is_product_photo = 1 AND v.product_kind = o.product_kind))
			ORDER BY f.updated_at`,
		)
		.bind(...isMine(viewer), type, mayOpen(viewer), viewer.person?.is_owner ?? 0)
		.all<{ ref: string; value: string | null; picks: string; note: string; reasons: string }>();
	return Object.fromEntries(
		results.map(({ ref, value, picks, note, reasons }): [string, Answer] => [
			ref,
			{ value, picks: JSON.parse(picks), note, reasons: JSON.parse(reasons) },
		]),
	);
}

/** How many of the items someone may open are answered, by type. Older versions and pairs don't count. */
export async function countAnswered(db: D1Database, viewer: Viewer, allowed: string) {
	const { results } = await db
		.prepare(
			`WITH current AS (
 SELECT v.id, v.item_id FROM versions v JOIN items i ON i.id = v.item_id
 WHERE v.is_held <= ?4 AND NOT EXISTS (SELECT 1 FROM versions newer
 WHERE newer.item_id = v.item_id AND newer.is_held <= ?4 AND newer.number > v.number
 AND (i.type <> 'merch' OR COALESCE(newer.product_kind, ${ITEM_KIND}) = COALESCE(v.product_kind, ${ITEM_KIND})))
 ) SELECT i.type, COUNT(*) AS items, SUM(CASE WHEN NOT EXISTS (
 SELECT 1 FROM current v WHERE v.item_id = i.id AND NOT EXISTS (
 SELECT 1 FROM feedback f WHERE f.version_id = v.id AND f.opponent_id IS NULL AND ${MINE}
 )) THEN 1 ELSE 0 END) AS answered FROM items i
 WHERE i.visibility IN (SELECT value FROM json_each(?3)) AND EXISTS (SELECT 1 FROM current WHERE item_id = i.id) GROUP BY i.type`,
		)
		.bind(...isMine(viewer), allowed, viewer.person?.is_owner ?? 0)
		.all<{ type: string; items: number; answered: number }>();
	return new Map(results.map((row) => [row.type, row]));
}

export type Vote = {
	id: number;
	updated_at: number;
	version_id: number | null;
	interest_item_id: number | null;
	/** Only a pair has one. Its value then says which of the two won. */
	opponent_id: number | null;
	value: string | null;
	picks: string;
	note: string;
	reasons: string;
	name: string | null;
	person_id: number | null;
	is_confirmed: number;
	is_owner: number;
	owner_note: string;
};

/**
 * One row for each person's answer to each version and each pair of a type. A confirmed answer wins
 * over an unconfirmed one under the same address, however new that one is.
 */
export async function votesOn(db: D1Database, type: string, statuses: ("approved" | "waiting")[]) {
	const { results } = await db
		.prepare(
			`SELECT * FROM (
				SELECT f.id, f.updated_at, f.version_id, f.interest_item_id, f.opponent_id, f.value, f.picks, f.note, f.reasons, f.person_id,
					f.is_confirmed, f.owner_note,
					p.name, COALESCE(p.is_owner, 0) * f.is_confirmed AS is_owner,
					ROW_NUMBER() OVER (
						PARTITION BY f.version_id, f.interest_item_id, f.opponent_id, COALESCE(f.person_id, -f.id)
						ORDER BY f.is_confirmed DESC, f.updated_at DESC
					) AS nth
				FROM feedback f LEFT JOIN versions v ON v.id = f.version_id JOIN items i ON i.id = COALESCE(f.interest_item_id, v.item_id)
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
