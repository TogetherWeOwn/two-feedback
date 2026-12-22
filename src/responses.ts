import { z } from "zod";
import { type Person, rowsOf, type Viewer } from "./people.ts";
import type { Design, RoundRow } from "./rounds.ts";

export const Submission = z.strictObject({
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
	note: z.string().trim().max(2000),
	answers: z.record(
		z.string(),
		z.strictObject({
			value: z.string().nullable(),
			picks: z.array(z.string()).max(40),
			note: z.string().trim().max(1000),
		}),
	),
	turnstile: z.string().max(4096).optional(),
});

export type Submission = z.infer<typeof Submission>;

type Answer = {
	version: number;
	value: string | null;
	picks: string[];
	note: string;
};

/** Keeps the answers that belong to this page. Returns null when one of them does not. */
export function readAnswers(designs: Design[], given: Submission["answers"]) {
	const versions = new Map(designs.flatMap((d) => [d.current, ...d.older]).map((v) => [v.ref, v]));
	const answers: Answer[] = [];
	for (const [ref, { value, picks, note }] of Object.entries(given)) {
		const version = versions.get(ref);
		if (!version) return null;
		if (value !== null && !version.options.some((o) => o.value === value)) return null;
		if (!picks.every((pick) => version.picks.includes(pick))) return null;
		if (value === null && picks.length === 0 && note === "") continue;
		answers.push({ version: version.id, value, picks, note });
	}
	return answers;
}

const countsAlone = (person: Person) => person.is_owner === 1 || person.is_trusted === 1;

export async function saveResponse(
	db: D1Database,
	round: RoundRow,
	session: string,
	person: Person,
	isConfirmed: boolean,
	submission: Submission,
	answers: Answer[],
) {
	const now = Date.now();
	const approved = isConfirmed && countsAlone(person);
	const conflict = isConfirmed
		? "(round_id, person_id) WHERE is_confirmed = 1"
		: "(round_id, session) WHERE is_confirmed = 0";
	const mine = `SELECT id FROM responses WHERE round_id = ? AND ${
		isConfirmed ? "person_id = ? AND is_confirmed = 1" : "session = ? AND is_confirmed = 0"
	}`;
	const owner = isConfirmed ? person.id : session;
	// One batch, so the dashboard never shows a new time next to older answers.
	const [saved] = await db.batch([
		db
			.prepare(
				`INSERT INTO responses (round_id, person_id, session, is_confirmed, note,
				status, approved_at, created_at, updated_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT ${conflict} DO UPDATE SET
				person_id = excluded.person_id, session = excluded.session,
				note = excluded.note,
				status = excluded.status, approved_at = excluded.approved_at,
				batch_id = NULL, owner_note = '', updated_at = excluded.updated_at
			RETURNING id`,
			)
			.bind(
				round.id,
				person.id,
				session,
				Number(isConfirmed),
				submission.note,
				approved ? "approved" : "waiting",
				approved ? now : null,
				now,
				now,
			),
		db.prepare(`DELETE FROM answers WHERE response_id = (${mine})`).bind(round.id, owner),
		db
			.prepare(
				`INSERT INTO answers (response_id, version_id, value, picks, note)
				SELECT (${mine}), value ->> 'version', value ->> 'value', value -> 'picks', value ->> 'note'
				FROM json_each(?)`,
			)
			.bind(round.id, owner, JSON.stringify(answers)),
	]);
	const [response] = rowsOf<{ id: number }>(saved);
	if (!response) throw new Error("The response was not saved");
	return response.id;
}

/**
 * Marks a response as really from its person, with everything else that device sent under the
 * same address. An older confirmed response to the same round is replaced.
 */
export async function confirmResponses(
	db: D1Database,
	link: { response_id: number; person_id: number; wants_updates: number; created_at: number },
) {
	const { response_id: responseId, person_id: personId } = link;
	const now = Date.now();
	const same = `SELECT o.id FROM responses o JOIN responses t ON t.id = ?1
		WHERE o.person_id = ?2 AND o.is_confirmed = 0 AND (o.id = t.id OR o.session = t.session)`;
	await db.batch([
		db.prepare("UPDATE people SET email_confirmed_at = ? WHERE id = ?").bind(now, personId),
		db
			.prepare(
				`UPDATE people SET updates_at = ?1 WHERE id = ?2 AND updates_at IS NULL
				AND ?3 = 1 AND ?4 > COALESCE(stopped_at, 0)`,
			)
			.bind(now, personId, link.wants_updates, link.created_at),
		db
			.prepare(
				`DELETE FROM responses WHERE person_id = ?2 AND is_confirmed = 1
				AND round_id IN (SELECT round_id FROM responses WHERE id IN (${same}))`,
			)
			.bind(responseId, personId),
		db
			.prepare(
				`UPDATE responses SET is_confirmed = 1,
					status = CASE WHEN status = 'waiting' AND EXISTS (
						SELECT 1 FROM people WHERE id = ?2 AND (is_owner = 1 OR is_trusted = 1)
					) THEN 'approved' ELSE status END,
					approved_at = COALESCE(approved_at, ?3)
				WHERE id IN (${same})`,
			)
			.bind(responseId, personId, now),
	]);
}

/** What this viewer already answered on a page. */
export async function answersOf(
	db: D1Database,
	viewer: Viewer,
	round: RoundRow,
	designs: Design[],
) {
	const refs = new Map(designs.flatMap((d) => [d.current, ...d.older]).map((v) => [v.id, v.ref]));
	const mine = `(r.person_id = ?1 AND r.is_confirmed = 1) OR (r.session = ?2 AND r.is_confirmed = 0)`;
	const [answers, notes] = await db.batch([
		db
			.prepare(
				`SELECT a.* FROM answers a JOIN responses r ON r.id = a.response_id
				WHERE (${mine}) ORDER BY r.updated_at`,
			)
			.bind(viewer.person?.id ?? 0, viewer.session),
		db
			.prepare(
				`SELECT r.note FROM responses r WHERE (${mine}) AND r.round_id = ?3
				ORDER BY r.updated_at DESC LIMIT 1`,
			)
			.bind(viewer.person?.id ?? 0, viewer.session, round.id),
	]);
	const saved: Record<string, { value: string | null; picks: string[]; note: string }> = {};
	for (const row of rowsOf<{
		version_id: number;
		value: string | null;
		picks: string;
		note: string;
	}>(answers)) {
		const ref = refs.get(row.version_id);
		if (ref)
			saved[ref] = {
				value: row.value,
				picks: JSON.parse(row.picks),
				note: row.note,
			};
	}
	const [first] = rowsOf<{ note: string }>(notes);
	return { answers: saved, note: first?.note ?? "", sent: first !== undefined };
}

/**
 * One row for each person's latest answer to each version. A confirmed answer wins over an
 * unconfirmed one under the same address, however new that one is. Poppy reads approved ones only.
 */
export const latestAnswers = (...statuses: ("approved" | "waiting")[]) => `SELECT * FROM (
	SELECT a.version_id, a.value, a.picks, a.note, r.id AS response_id, r.is_confirmed,
		p.name, COALESCE(p.is_owner, 0) * r.is_confirmed AS is_owner,
		COALESCE(p.is_trusted, 0) AS is_trusted,
		ROW_NUMBER() OVER (
			PARTITION BY a.version_id, COALESCE(r.person_id, -r.id)
			ORDER BY r.is_confirmed DESC, r.updated_at DESC
		) AS nth
	FROM answers a JOIN responses r ON r.id = a.response_id LEFT JOIN people p ON p.id = r.person_id
	WHERE r.status IN ('${statuses.join("', '")}') AND a.is_left_out = 0
) WHERE nth = 1`;

export async function deletePerson(db: D1Database, personId: number) {
	await db.prepare("DELETE FROM people WHERE id = ?").bind(personId).run();
}

/** Deletes what an unknown device sent, and any address that only it used. */
export async function deleteSession(db: D1Database, session: string) {
	await db.batch([
		db
			.prepare(
				`DELETE FROM people WHERE is_owner = 0 AND email_confirmed_at IS NULL
				AND id IN (SELECT person_id FROM responses WHERE session = ?1 AND is_confirmed = 0)
				AND id NOT IN (SELECT person_id FROM invites)
				AND id NOT IN (SELECT person_id FROM responses
					WHERE person_id IS NOT NULL AND (session IS NULL OR session <> ?1))`,
			)
			.bind(session),
		db.prepare("DELETE FROM responses WHERE session = ? AND is_confirmed = 0").bind(session),
		db.prepare("DELETE FROM sessions WHERE hash = ?").bind(session),
	]);
}
