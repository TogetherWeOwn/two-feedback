import { hideDetails } from "./hide.ts";
import { newRoundMail, sendMail } from "./mail.tsx";
import { DAY, isOn, rowsOf } from "./people.ts";

const MINUTE = 60 * 1000;
const WAIT_AFTER_LAST_APPROVAL = 10 * MINUTE;
const LONGEST_WAIT = 60 * MINUTE;
const DELIVER_AGAIN_AFTER = 2 * 60 * MINUTE;
const MAILS_PER_RUN = 40;

/**
 * Groups a round's approved feedback into one batch. A round has one open batch at a time, so
 * two runs never change the same designs together.
 */
export async function makeBatches(db: D1Database, onlyRound?: number) {
	const now = Date.now();
	const { results } = await db
		.prepare(
			`SELECT round_id FROM responses r WHERE status = 'approved' AND batch_id IS NULL
			AND NOT EXISTS (SELECT 1 FROM batches b WHERE b.round_id = r.round_id AND b.done_at IS NULL)
			AND (?1 IS NULL OR round_id = ?1)
			GROUP BY round_id
			HAVING ?1 IS NOT NULL OR MAX(approved_at) <= ?2 OR MIN(approved_at) <= ?3`,
		)
		.bind(onlyRound ?? null, now - WAIT_AFTER_LAST_APPROVAL, now - LONGEST_WAIT)
		.all<{ round_id: number }>();
	for (const { round_id } of results) {
		const id = crypto.randomUUID();
		await db.batch([
			db
				.prepare("INSERT INTO batches (id, round_id, created_at) VALUES (?, ?, ?)")
				.bind(id, round_id, now),
			db
				.prepare(
					`UPDATE responses SET batch_id = ? WHERE round_id = ? AND status = 'approved' AND batch_id IS NULL`,
				)
				.bind(id, round_id),
		]);
	}
	return results.length;
}

/** Tells Poppy which batches are waiting. The message holds an id, never what anyone wrote. */
export async function deliverBatches(env: Env) {
	const { results } = await env.DB.prepare(
		`SELECT b.id, r.type, r.slug FROM batches b JOIN rounds r ON r.id = b.round_id
		WHERE b.started_at IS NULL AND b.done_at IS NULL
		AND (b.delivered_at IS NULL OR (b.delivered_at <= ? AND b.attempts < 4))`,
	)
		.bind(Date.now() - DELIVER_AGAIN_AFTER)
		.all<{ id: string; type: string; slug: string }>();
	for (const batch of results) {
		const response = await fetch(env.POPPY_WEBHOOK, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				batch: batch.id,
				round: `${batch.type}/${batch.slug}`,
			}),
		}).catch((error: unknown) => {
			console.error("The batch was not delivered", batch.id, String(error));
			return null;
		});
		if (!response?.ok) {
			console.error("The batch was not accepted", batch.id, response?.status);
			continue;
		}
		await env.DB.prepare(
			"UPDATE batches SET delivered_at = ?, attempts = attempts + 1 WHERE id = ?",
		)
			.bind(Date.now(), batch.id)
			.run();
	}
}

/** SQL that is true when person `p` asked for updates and may answer round `r` right now. */
const HEARS = `p.updates_at IS NOT NULL AND p.email_confirmed_at IS NOT NULL AND p.is_blocked = 0
	AND r.is_open = 1 AND (r.visibility = 'public' OR (r.visibility = 'invited' AND EXISTS (
		SELECT 1 FROM invites i WHERE i.round_id = r.id AND i.person_id = p.id)))`;

/** Who hears about a round and hasn't yet. */
const READERS = `SELECT p.id FROM people p, rounds r WHERE r.id = ?1 AND ${HEARS}
	AND NOT EXISTS (SELECT 1 FROM announcements a WHERE a.round_id = r.id AND a.person_id = p.id)`;

export async function countReaders(db: D1Database, roundId: number) {
	const row = await db
		.prepare(`SELECT COUNT(*) AS n FROM (${READERS})`)
		.bind(roundId)
		.first<{ n: number }>();
	return row?.n ?? 0;
}

export async function announce(db: D1Database, roundId: number) {
	await db
		.prepare(
			`INSERT INTO announcements (round_id, person_id, created_at) SELECT ?1, id, ?2 FROM (${READERS})`,
		)
		.bind(roundId, Date.now())
		.run();
}

/** Looks again before every email, so nothing goes out after Rick closes a round or turns emails off. */
export async function sendAnnouncements(env: Env) {
	const next = env.DB.prepare(
		`SELECT a.round_id, a.person_id, p.email, p.stop_token, r.type, r.slug, r.title, r.description
		FROM announcements a JOIN people p ON p.id = a.person_id JOIN rounds r ON r.id = a.round_id
		WHERE a.sent_at IS NULL AND a.error IS NULL AND ${HEARS}
		LIMIT 1`,
	);
	for (let sent = 0; sent < MAILS_PER_RUN; sent++) {
		if (!(await isOn(env.DB, "emails"))) return;
		const row = await next.first<{
			round_id: number;
			person_id: number;
			email: string;
			stop_token: string;
			type: string;
			slug: string;
			title: string;
			description: string;
		}>();
		if (!row) return;
		const url = `${env.SITE_URL}/${row.type}/${row.slug}/`;
		const error = await sendMail(env, row, newRoundMail(row.title, row.description, url)).then(
			() => null,
			(problem: unknown) => String(problem),
		);
		await env.DB.prepare(
			"UPDATE announcements SET sent_at = ?, error = ? WHERE round_id = ? AND person_id = ?",
		)
			.bind(error ? null : Date.now(), error, row.round_id, row.person_id)
			.run();
	}
}

/** Keeps the promises on the privacy page. */
export async function forget(db: D1Database) {
	const now = Date.now();
	const unconfirmed = `SELECT id FROM people WHERE is_owner = 0 AND email_confirmed_at IS NULL
		AND is_trusted = 0 AND seen_at < ? AND id NOT IN (SELECT person_id FROM invites)`;
	const [notes, answers] = await db.batch([
		db
			.prepare(
				`SELECT r.id, r.note, r.owner_note, p.name FROM responses r JOIN people p ON p.id = r.person_id
				WHERE p.id IN (${unconfirmed})`,
			)
			.bind(now - 30 * DAY),
		db
			.prepare(
				`SELECT a.response_id AS id, a.version_id, a.note, p.name FROM answers a
				JOIN responses r ON r.id = a.response_id JOIN people p ON p.id = r.person_id
				WHERE p.id IN (${unconfirmed}) AND a.note <> ''`,
			)
			.bind(now - 30 * DAY),
	]);
	// Once the name is gone, nothing can find it in the notes anymore. So it leaves both together.
	const cleanNotes = rowsOf<{ id: number; note: string; owner_note: string; name: string }>(
		notes,
	).map(({ name, ...row }) => ({
		...row,
		note: hideDetails(row.note, name),
		owner_note: hideDetails(row.owner_note, name),
	}));
	const cleanAnswers = rowsOf<{ id: number; version_id: number; note: string; name: string }>(
		answers,
	).map(({ name, ...row }) => ({ ...row, note: hideDetails(row.note, name) }));
	await db.batch([
		db
			.prepare(
				`UPDATE responses SET note = j.value ->> 'note', owner_note = j.value ->> 'owner_note'
				FROM json_each(?) j WHERE responses.id = j.value ->> 'id'`,
			)
			.bind(JSON.stringify(cleanNotes)),
		db
			.prepare(
				`UPDATE answers SET note = j.value ->> 'note' FROM json_each(?) j
				WHERE response_id = j.value ->> 'id' AND version_id = j.value ->> 'version_id'`,
			)
			.bind(JSON.stringify(cleanAnswers)),
		db
			.prepare(`UPDATE responses SET person_id = NULL WHERE person_id IN (${unconfirmed})`)
			.bind(now - 30 * DAY),
		db.prepare(`DELETE FROM people WHERE id IN (${unconfirmed})`).bind(now - 30 * DAY),
		db.prepare("DELETE FROM people WHERE is_owner = 0 AND seen_at < ?").bind(now - 730 * DAY),
		db.prepare("DELETE FROM responses WHERE updated_at < ?").bind(now - 730 * DAY),
		db.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(now),
		db.prepare("DELETE FROM links WHERE expires_at < ?").bind(now),
		db.prepare("DELETE FROM stop_links WHERE mailed_at < ?").bind(now - 60 * DAY),
	]);
}

export async function tick(env: Env, at: Date) {
	await makeBatches(env.DB);
	await deliverBatches(env);
	await sendAnnouncements(env);
	if (at.getUTCHours() === 9 && at.getUTCMinutes() < 5) await forget(env.DB);
}
