import { Hono } from "hono";
import { z } from "zod";
import { rowsOf, sha256 } from "./people.ts";
import { LATEST_ANSWERS } from "./responses.ts";
import { contentType, FilePath, filesNamedBy, Round, RoundType } from "./round.ts";
import { type Design, designsOfRound, findRound, OWNER, type Version } from "./rounds.ts";

/** What Poppy uses: publishing rounds and working through approved feedback. */
export const agent = new Hono<{ Bindings: Env }>();

const RESERVED = ["agent", "api", "fonts", "in", "privacy", "sign-in", "stop", "you"];

const Hash = z.string().regex(/^[0-9a-f]{64}$/);

const Publish = z.strictObject({
	type: RoundType,
	round: Round,
	files: z.array(z.strictObject({ path: FilePath, hash: Hash })).max(2000),
});

agent.use(async (c, next) => {
	const key = c.req.header("authorization")?.replace(/^Bearer /, "") ?? "";
	const expected = c.env.AGENT_KEY_SHA256;
	if (!expected || (await sha256(key)) !== expected) return c.json({ error: "Wrong key" }, 401);
	return next();
});

async function missingFiles(env: Env, hashes: string[]) {
	const { results } = await env.DB.prepare(
		`SELECT value AS hash FROM json_each(?)
		WHERE value NOT IN (SELECT hash FROM files)`,
	)
		.bind(JSON.stringify(hashes))
		.all<{ hash: string }>();
	const checked = await Promise.all(
		results.map(async ({ hash }) => ((await env.MEDIA.head(hash)) ? null : hash)),
	);
	return checked.filter((hash) => hash !== null);
}

type Stored = {
	id: number;
	key: string;
	design: number;
	revises: number | null;
	number: number;
};

/** Works out what to write for each question, or says why the round can't be published. */
async function planVersions(db: D1Database, round: Round) {
	const [stored, parents] = await db.batch([
		db
			.prepare(
				`SELECT v.* FROM versions v JOIN rounds r ON r.id = v.round_id WHERE r.type = ? AND r.slug = ?`,
			)
			.bind(round.type, round.slug),
		db
			.prepare(
				`SELECT v.*, r.slug || '/' || v.key AS ref FROM versions v JOIN rounds r ON r.id = v.round_id
				WHERE r.type = ? AND r.slug || '/' || v.key IN (SELECT value FROM json_each(?))`,
			)
			.bind(round.type, JSON.stringify(round.questions.flatMap((q) => q.revises ?? []))),
	]);
	const before = new Map(rowsOf<Stored>(stored).map((row) => [row.key, row]));
	const byRef = new Map(rowsOf<Stored & { ref: string }>(parents).map((row) => [row.ref, row]));
	const problems: string[] = [];
	for (const question of round.questions) {
		const parent = question.revises ? byRef.get(question.revises) : null;
		if (parent === undefined) {
			problems.push(`${question.id} replaces ${question.revises}, which is not published`);
			continue;
		}
		const old = before.get(question.id);
		if (old && old.revises !== (parent?.id ?? null)) {
			problems.push(`${question.id} already replaces something else. Give it a new id`);
		}
	}
	const kept = new Set(round.questions.map((question) => question.id));
	const dropped = [...before.values()].filter((row) => !kept.has(row.key));
	return { before, byRef, problems, dropped };
}

agent.put("/rounds", async (c) => {
	const parsed = Publish.safeParse(await c.req.json().catch(() => null));
	if (!parsed.success) return c.json({ error: z.prettifyError(parsed.error) }, 400);
	const { type, round, files } = parsed.data;
	if (RESERVED.includes(round.type)) return c.json({ error: "Pick another type name" }, 400);
	const paths = new Set(files.map((file) => file.path));
	const absent = filesNamedBy(round).filter((path) => !paths.has(path));
	if (absent.length > 0) return c.json({ error: `Missing files: ${absent.join(", ")}` }, 400);

	const { DB } = c.env;
	const { before, byRef, problems, dropped } = await planVersions(DB, round);
	if (dropped.length > 0) {
		const { results } = await DB.prepare(
			`SELECT v.key FROM versions v WHERE v.id IN (SELECT value FROM json_each(?1)) AND (
				EXISTS (SELECT 1 FROM answers WHERE version_id = v.id)
				OR EXISTS (SELECT 1 FROM versions n WHERE n.revises = v.id))`,
		)
			.bind(JSON.stringify(dropped.map((row) => row.id)))
			.all<{ key: string }>();
		for (const { key } of results) {
			problems.push(`${key} has answers or a newer version, so it can't be removed`);
		}
	}
	if (problems.length > 0) return c.json({ error: problems.join("\n") }, 409);

	const missing = await missingFiles(c.env, [...new Set(files.map((file) => file.hash))]);
	if (missing.length > 0) return c.json({ missing });

	const now = Date.now();
	const id = `(SELECT id FROM rounds WHERE type = '${round.type}' AND slug = '${round.slug}')`;
	const writes = [
		DB.prepare(
			`INSERT INTO types (slug, title, description) VALUES (?, ?, ?)
			ON CONFLICT DO UPDATE SET title = excluded.title, description = excluded.description`,
		).bind(round.type, type.title, type.description),
		DB.prepare(
			`INSERT INTO rounds (type, slug, title, description, cover, made, published_at)
			VALUES (?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT DO UPDATE SET title = excluded.title, description = excluded.description,
				cover = excluded.cover, made = excluded.made, published_at = excluded.published_at`,
		).bind(round.type, round.slug, round.title, round.description, round.cover, round.made, now),
		DB.prepare(`DELETE FROM files WHERE round_id = ${id}`),
		DB.prepare(
			`INSERT INTO files (round_id, path, hash)
			SELECT ${id}, value ->> 'path', value ->> 'hash' FROM json_each(?)`,
		).bind(JSON.stringify(files)),
		...dropped.map((row) => DB.prepare("DELETE FROM versions WHERE id = ?").bind(row.id)),
	];
	round.questions.forEach((question, position) => {
		const content = [
			position,
			question.label,
			question.image ?? null,
			JSON.stringify(question.media),
			JSON.stringify(question.options),
			JSON.stringify(question.picks),
			question.changed ?? null,
			question.why ?? null,
		];
		const old = before.get(question.id);
		if (old) {
			writes.push(
				DB.prepare(
					`UPDATE versions SET position = ?, label = ?, image = ?, media = ?, options = ?, picks = ?,
					changed = ?, why = ? WHERE id = ?`,
				).bind(...content, old.id),
			);
			return;
		}
		const parent = question.revises ? byRef.get(question.revises) : undefined;
		writes.push(
			DB.prepare(
				`INSERT INTO versions (round_id, key, position, label, image, media, options, picks, changed, why,
					revises, design, number)
				SELECT ${id}, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?10, ?11,
					COALESCE((SELECT MAX(number) + 1 FROM versions WHERE design = ?11), 1)`,
			).bind(question.id, ...content, parent?.id ?? null, parent?.design ?? null),
		);
	});
	writes.push(DB.prepare("UPDATE versions SET design = id WHERE design IS NULL"));
	await DB.batch(writes);
	return c.json({ url: `${c.env.SITE_URL}/${round.type}/${round.slug}/` });
});

agent.put("/files/:hash", async (c) => {
	const hash = Hash.safeParse(c.req.param("hash"));
	const path = c.req.query("path") ?? "";
	const type = contentType(path);
	if (!hash.success || !type) return c.json({ error: "Unknown kind of file" }, 400);
	await c.env.MEDIA.put(hash.data, await c.req.arrayBuffer(), {
		sha256: hash.data,
		httpMetadata: { contentType: type },
	});
	return c.json({ saved: true });
});

type AnswerRow = {
	version_id: number;
	response_id: number;
	value: string | null;
	picks: string;
	note: string;
	name: string | null;
	is_owner: number;
	is_confirmed: number;
};

function readVersionResults(
	version: Version,
	answers: AnswerRow[],
	who: (row: AnswerRow) => string,
) {
	const mine = answers.filter((row) => row.version_id === version.id);
	return {
		version: version.ref,
		number: version.number,
		label: version.label,
		changed: version.changed,
		why: version.why,
		counts: Object.fromEntries(
			version.options.map((option) => [
				option.label,
				mine.filter((row) => row.value === option.value).length,
			]),
		),
		answers: mine.map((row) => ({
			from: who(row),
			answer: version.options.find((option) => option.value === row.value)?.label ?? null,
			picks: JSON.parse(row.picks) as string[],
			note: hideDetails(row.note, row.name),
		})),
	};
}

const byDesign = (designs: Design[], answers: AnswerRow[], who: (row: AnswerRow) => string) =>
	designs
		.map((design) => ({
			design: design.current.label,
			current: design.current.ref,
			versions: [design.current, ...design.older]
				.map((version) => readVersionResults(version, answers, who))
				.filter((version) => version.answers.length > 0),
		}))
		.filter((design) => design.versions.length > 0);

/** Guests are asked to leave these out of what they write. Some won't. */
function hideDetails(text: string, name: string | null) {
	const names = (name ?? "").split(/\s+/).filter((part) => part.length > 2);
	return names.reduce(
		(rest, part) => rest.replace(new RegExp(`\\b${RegExp.escape(part)}\\b`, "g"), "[name]"),
		text
			.replace(/\S+@\S+\.\S+/g, "[email]")
			.replace(/\b(?:https?:\/\/|www\.)\S+/gi, "[link]")
			.replace(/\+?\d[\d\s().-]{7,}\d/g, "[number]"),
	);
}

/** Guests stay unnamed. Poppy needs to know what people think, not who they are. */
function nameGuests() {
	const names = new Map<number, string>();
	return (row: AnswerRow) => {
		if (row.is_owner) return "Rick";
		const known = names.get(row.response_id) ?? `Guest ${names.size + 1}`;
		names.set(row.response_id, known);
		return known;
	};
}

agent.get("/batches", async (c) => {
	const { results } = await c.env.DB.prepare(
		`SELECT b.id, r.type || '/' || r.slug AS round, r.title, b.created_at, b.started_at
		FROM batches b JOIN rounds r ON r.id = b.round_id WHERE b.done_at IS NULL ORDER BY b.created_at`,
	).all();
	return c.json({ batches: results });
});

agent.get("/batches/:id", async (c) => {
	const { DB, SITE_URL } = c.env;
	const batch = await DB.prepare(
		`SELECT b.*, r.type, r.slug FROM batches b JOIN rounds r ON r.id = b.round_id WHERE b.id = ?`,
	)
		.bind(c.req.param("id"))
		.first<{
			id: string;
			type: string;
			slug: string;
			done_at: number | null;
		}>();
	const round = batch && (await findRound(DB, OWNER, batch.type, batch.slug));
	if (!batch || !round) return c.json({ error: "No such batch" }, 404);
	const [answers, notes] = await DB.batch([
		DB.prepare(
			`SELECT a.*, p.name, r.is_confirmed, COALESCE(p.is_owner, 0) * r.is_confirmed AS is_owner FROM answers a
			JOIN responses r ON r.id = a.response_id LEFT JOIN people p ON p.id = r.person_id
			WHERE r.batch_id = ? AND a.is_left_out = 0 ORDER BY is_owner DESC, r.id`,
		).bind(batch.id),
		DB.prepare(
			`SELECT r.id AS response_id, r.note, r.owner_note, p.name, COALESCE(p.is_owner, 0) * r.is_confirmed AS is_owner
			FROM responses r LEFT JOIN people p ON p.id = r.person_id
			WHERE r.batch_id = ? ORDER BY is_owner DESC, r.id`,
		).bind(batch.id),
	]);
	const who = nameGuests();
	const { here, moved } = await designsOfRound(DB, OWNER, round);
	return c.json({
		batch: batch.id,
		done: batch.done_at !== null,
		round: `${round.type}/${round.slug}`,
		title: round.title,
		url: `${SITE_URL}/${round.type}/${round.slug}/`,
		people: rowsOf(notes).length,
		notes: rowsOf<AnswerRow & { owner_note: string }>(notes).map((row) => ({
			from: who(row),
			note: hideDetails(row.note, row.name),
			rickAdds: hideDetails(row.owner_note, row.name),
		})),
		designs: byDesign(
			[...here, ...moved.map(({ version, to }) => ({ current: to, older: [version] }))],
			rowsOf<AnswerRow>(answers),
			who,
		),
	});
});

const Progress = z.discriminatedUnion("state", [
	z.strictObject({ state: z.literal("started") }),
	z.strictObject({
		state: z.literal("done"),
		summary: z.string().trim().min(1).max(2000),
		next: z
			.string()
			.regex(/^[a-z0-9-]+\/[a-z0-9-]+$/)
			.optional(),
	}),
]);

agent.post("/batches/:id", async (c) => {
	const progress = Progress.safeParse(await c.req.json().catch(() => null));
	if (!progress.success) return c.json({ error: z.prettifyError(progress.error) }, 400);
	const { DB } = c.env;
	const id = c.req.param("id");
	if (progress.data.state === "started") {
		const { meta } = await DB.prepare(
			"UPDATE batches SET started_at = ? WHERE id = ? AND done_at IS NULL",
		)
			.bind(Date.now(), id)
			.run();
		return meta.changes ? c.json({ ok: true }) : c.json({ error: "No open batch" }, 404);
	}
	const [type = "", slug = ""] = progress.data.next?.split("/") ?? [];
	const next = progress.data.next ? await findRound(DB, OWNER, type, slug) : null;
	if (progress.data.next && !next) return c.json({ error: "Publish the new round first" }, 409);
	const { meta } = await DB.prepare(
		`UPDATE batches SET done_at = ?1, started_at = COALESCE(started_at, ?1), summary = ?2,
		next_round_id = ?3 WHERE id = ?4 AND done_at IS NULL`,
	)
		.bind(Date.now(), progress.data.summary, next?.id ?? null, id)
		.run();
	return meta.changes ? c.json({ ok: true }) : c.json({ error: "No open batch" }, 404);
});

agent.get("/results/:type/:slug", async (c) => {
	const { type, slug } = c.req.param();
	const round = await findRound(c.env.DB, OWNER, type, slug);
	if (!round) return c.json({ error: "No such round" }, 404);
	const { here } = await designsOfRound(c.env.DB, OWNER, round);
	const { results } = await c.env.DB.prepare(LATEST_ANSWERS).all<AnswerRow>();
	return c.json({
		title: round.title,
		designs: byDesign(here, results, nameGuests()),
	});
});
