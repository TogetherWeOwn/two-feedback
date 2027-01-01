import { hideDetails } from "./hide.ts";
import { newsMail, sendMail } from "./mail.tsx";
import { DAY, isOn } from "./people.ts";

const MINUTE = 60 * 1000;
/** Someone who answers a whole page saves as they go, so wait until they are done. */
const WAIT_AFTER_LAST_APPROVAL = 15 * MINUTE;
const LONGEST_WAIT = 6 * 60 * MINUTE;
const DELIVER_AGAIN_AFTER = 2 * 60 * MINUTE;
const MAILS_PER_RUN = 40;

/** SQL for approved feedback `f` on items `i` that isn't in a batch yet. */
export const READY = `feedback f LEFT JOIN versions v ON v.id = f.version_id JOIN items i ON i.id = COALESCE(f.interest_item_id, v.item_id)
	WHERE f.status = 'approved' AND f.batch_id IS NULL`;

/**
 * Groups the approved feedback on one type into a batch. A type has one open batch at a time, so
 * two runs never change the same item together.
 */
export async function makeBatches(db: D1Database, onlyType: string | null = null) {
	const now = Date.now();
	const { results } = await db
		.prepare(
			`SELECT i.type FROM ${READY}
			AND NOT EXISTS (SELECT 1 FROM batches b WHERE b.type = i.type AND b.done_at IS NULL)
			AND (?1 IS NULL OR i.type = ?1)
			GROUP BY i.type
			HAVING ?1 IS NOT NULL OR MAX(f.approved_at) <= ?2 OR MIN(f.approved_at) <= ?3`,
		)
		.bind(onlyType, now - WAIT_AFTER_LAST_APPROVAL, now - LONGEST_WAIT)
		.all<{ type: string }>();
	for (const { type } of results) {
		const id = crypto.randomUUID();
		await db.batch([
			db.prepare("INSERT INTO batches (id, type, created_at) VALUES (?, ?, ?)").bind(id, type, now),
			db
				.prepare(
					`UPDATE feedback SET batch_id = ?1 WHERE id IN (SELECT f.id FROM ${READY} AND i.type = ?2)`,
				)
				.bind(id, type),
		]);
	}
}

/** Tells Poppy which batches are waiting. The message holds an id, never what anyone wrote. */
export async function deliverBatches(env: Env) {
	const { results } = await env.DB.prepare(
		`SELECT id, type FROM batches WHERE started_at IS NULL AND done_at IS NULL
		AND (delivered_at IS NULL OR (delivered_at <= ? AND attempts < 4))`,
	)
		.bind(Date.now() - DELIVER_AGAIN_AFTER)
		.all<{ id: string; type: string }>();
	for (const batch of results) {
		const response = await fetch(env.POPPY_WEBHOOK, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ batch: batch.id, type: batch.type }),
		}).catch(() => {
			console.error("The batch was not delivered", batch.id);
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

/** SQL that is true when person `p` asked for news and can open something of type `t` right now. */
const HEARS = `p.updates_at IS NOT NULL AND p.email_confirmed_at IS NOT NULL AND p.is_blocked = 0
	AND EXISTS (SELECT 1 FROM items i WHERE i.type = t.slug
		AND (i.visibility = 'public' OR (i.visibility = 'invited' AND p.is_invited = 1)))`;

const ATTEMPT = "Delivery unconfirmed";

/** Who hears about a type and has no email about it on the way. */
const READERS = `SELECT p.id FROM people p, types t WHERE t.slug = ?1 AND ${HEARS}
	AND NOT EXISTS (SELECT 1 FROM announcements a WHERE a.type = t.slug AND a.person_id = p.id
		AND a.sent_at IS NULL AND (a.error IS NULL OR a.error LIKE '${ATTEMPT} %'))`;

export async function countReaders(db: D1Database, type: string) {
	const count = await db
		.prepare(`SELECT COUNT(*) AS n FROM (${READERS})`)
		.bind(type)
		.first<number>("n");
	return count ?? 0;
}

export async function announce(db: D1Database, type: string) {
	await db
		.prepare(
			`INSERT INTO announcements (type, person_id, created_at) SELECT ?1, id, ?2 FROM (${READERS})`,
		)
		.bind(type, Date.now())
		.run();
}

/** Forgets the emails that wait for people who can't open anything of a type anymore. */
export async function dropAnnouncements(db: D1Database, type: string) {
	await db
		.prepare(
			`DELETE FROM announcements WHERE type = ?1 AND sent_at IS NULL AND error IS NULL
			AND person_id NOT IN (SELECT p.id FROM people p, types t WHERE t.slug = ?1 AND ${HEARS})`,
		)
		.bind(type)
		.run();
}

/** Looks again before every email, so nothing goes out after Rick hides the items or turns emails off. */
export async function sendAnnouncements(env: Env) {
	const next = env.DB.prepare(
		`SELECT a.id, a.person_id, a.created_at, p.email, p.stop_token, t.slug, t.title, t.description
		FROM announcements a JOIN people p ON p.id = a.person_id JOIN types t ON t.slug = a.type
		WHERE a.sent_at IS NULL AND a.error IS NULL AND ${HEARS}
		LIMIT 1`,
	);
	for (let sent = 0; sent < MAILS_PER_RUN; sent++) {
		if (!(await isOn(env.DB, "emails"))) return;
		const row = await next.first<{
			id: number;
			person_id: number;
			created_at: number;
			email: string;
			stop_token: string;
			slug: string;
			title: string;
			description: string;
		}>();
		if (!row) return;
		const mail = newsMail(row.title, row.description, `${env.SITE_URL}/${row.slug}`);
		const attempt = `${ATTEMPT} ${crypto.randomUUID()}`;
		const claim = await env.DB.prepare(
			`UPDATE announcements SET error = ? WHERE id = ? AND person_id = ? AND type = ?
			AND created_at = ? AND sent_at IS NULL AND error IS NULL
			AND EXISTS (SELECT 1 FROM settings WHERE key = 'emails' AND value = 'on')
			AND EXISTS (SELECT 1 FROM people p, types t
				WHERE p.id = announcements.person_id AND t.slug = announcements.type
				AND p.email = ? AND p.stop_token = ? AND ${HEARS})`,
		)
			.bind(attempt, row.id, row.person_id, row.slug, row.created_at, row.email, row.stop_token)
			.run()
			.catch(async (cause) => {
				await env.DB.prepare("UPDATE announcements SET error = NULL WHERE id = ? AND error = ?")
					.bind(row.id, attempt)
					.run();
				throw cause;
			});
		if (!claim.meta.changes) continue;
		const error = await sendMail(env, row, mail).then(
			() => null,
			() => "The email was not sent",
		);
		await env.DB.prepare(
			"UPDATE announcements SET sent_at = ?, error = ? WHERE id = ? AND error = ?",
		)
			.bind(error ? null : Date.now(), error, row.id, attempt)
			.run();
	}
}

/** Keeps the promises on the privacy page. */
export async function forget(db: D1Database) {
	const now = Date.now();
	const cutoff = new Date(now);
	const month = cutoff.getUTCMonth();
	cutoff.setUTCFullYear(cutoff.getUTCFullYear() - 2);
	// February 29 rolls into March 1. Keep all March 1 records until tomorrow.
	if (cutoff.getUTCMonth() !== month) cutoff.setUTCHours(0, 0, 0, -1);
	const twoYearsAgo = cutoff.getTime();
	const unconfirmed = `SELECT id FROM people WHERE is_owner = 0 AND email_confirmed_at IS NULL
		AND is_trusted = 0 AND is_invited = 0 AND seen_at < ?`;
	const { results } = await db
		.prepare(
			`SELECT f.id, f.note, f.owner_note, p.name FROM feedback f JOIN people p ON p.id = f.person_id
			WHERE p.id IN (${unconfirmed}) AND (f.note <> '' OR f.owner_note <> '')`,
		)
		.bind(now - 30 * DAY)
		.all<{ id: number; note: string; owner_note: string; name: string }>();
	// Once the name is gone, nothing can find it in the notes anymore. So it leaves both together.
	const clean = results.map(({ id, note, owner_note, name }) => ({
		id,
		note: hideDetails(note, name),
		owner_note: hideDetails(owner_note, name),
	}));
	await db.batch([
		db
			.prepare(
				`UPDATE feedback SET note = j.value ->> 'note', owner_note = j.value ->> 'owner_note'
				FROM json_each(?) j WHERE feedback.id = j.value ->> 'id'`,
			)
			.bind(JSON.stringify(clean)),
		db
			.prepare(`UPDATE feedback SET person_id = NULL WHERE person_id IN (${unconfirmed})`)
			.bind(now - 30 * DAY),
		db.prepare(`DELETE FROM people WHERE id IN (${unconfirmed})`).bind(now - 30 * DAY),
		db.prepare("DELETE FROM people WHERE is_owner = 0 AND seen_at <= ?").bind(twoYearsAgo),
		db.prepare("DELETE FROM feedback WHERE updated_at <= ?").bind(twoYearsAgo),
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
