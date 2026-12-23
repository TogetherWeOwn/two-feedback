import { Hono } from "hono";
import { z } from "zod";
import type { Product } from "./catalog.ts";
import { catalogOf } from "./catalog.ts";
import { type Vote, votesOn } from "./feedback.ts";
import { contentType, filesNamedBy, Item, ItemType, Slug } from "./format.ts";
import { hideDetails } from "./hide.ts";
import { interestResults } from "./interest.ts";
import {
	currentVersions,
	itemsOf,
	OWNER,
	type Item as Shown,
	type Version,
	versionsOf,
} from "./items.ts";
import { sha256 } from "./people.ts";

/** What Poppy uses: publishing items and working through approved feedback. */
export const agent = new Hono<{ Bindings: Env }>();

const RESERVED = [
	"agent",
	"api",
	"catalog-images",
	"fonts",
	"in",
	"media",
	"privacy",
	"sign-in",
	"stop",
	"you",
];

const Hash = z.string().regex(/^[0-9a-f]{64}$/);

const Publish = z.strictObject({
	about: ItemType,
	item: Item,
	files: z.record(z.string(), Hash),
});

agent.use(async (c, next) => {
	const key = c.req.header("authorization")?.replace(/^Bearer /, "") ?? "";
	const expected = c.env.AGENT_KEY_SHA256;
	if (!expected || (await sha256(key)) !== expected) return c.json({ error: "Wrong key" }, 401);
	return next();
});

/**
 * Publishes an item, or changes it. A new one is private. A new version of one that people can
 * already see is held, so Rick always sees it first.
 */
agent.put("/items/:type/:slug", async (c) => {
	const { type, slug } = c.req.param();
	if (!Slug.safeParse(type).success || !Slug.safeParse(slug).success || RESERVED.includes(type)) {
		return c.json({ error: "Pick another name for the address" }, 400);
	}
	const parsed = Publish.safeParse(await c.req.json().catch(() => null));
	if (!parsed.success) return c.json({ error: z.prettifyError(parsed.error) }, 400);
	const { about, item, files } = parsed.data;
	if (type !== "merch" && item.versions.some((v) => v.productKind !== undefined))
		return c.json({ error: "Only merch has product kinds" }, 400);
	const absent = filesNamedBy(item).filter((path) => !files[path]);
	if (absent.length > 0) return c.json({ error: `Missing files: ${absent.join(", ")}` }, 400);

	const { DB, MEDIA, SITE_URL } = c.env;
	const kept = JSON.stringify(item.versions.map((version) => version.id));
	const stored = "SELECT id FROM items WHERE type = ?1 AND slug = ?2";
	const dropped = `SELECT id FROM versions WHERE item_id = (${stored})
		AND key NOT IN (SELECT value FROM json_each(?3))`;
	const answered = await DB.prepare(
		`SELECT key FROM versions v WHERE id IN (${dropped})
		AND EXISTS (SELECT 1 FROM feedback WHERE version_id = v.id OR opponent_id = v.id)`,
	)
		.bind(type, slug, kept)
		.first<string>("key");
	if (answered) return c.json({ error: `${answered} has answers, so it can't be removed` }, 409);

	const hashes = [...new Set(filesNamedBy(item).map((path) => files[path] ?? ""))];
	const heads = await Promise.all(hashes.map((hash) => MEDIA.head(hash)));
	const missing = hashes.filter((_, at) => !heads[at]);
	if (missing.length > 0) return c.json({ missing });

	await DB.batch([
		DB.prepare(
			`INSERT INTO types (slug, title, description, position, options) VALUES (?, ?, ?, ?, ?)
			ON CONFLICT DO UPDATE SET title = excluded.title, description = excluded.description,
				position = excluded.position, options = excluded.options`,
		).bind(type, about.title, about.description, about.position, JSON.stringify(about.options)),
		DB.prepare(
			`INSERT INTO items (type, slug, title, kind, made_with, is_on_sale, owner_note)
			VALUES (?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT DO UPDATE SET title = excluded.title, kind = excluded.kind,
				made_with = excluded.made_with, is_on_sale = excluded.is_on_sale,
				owner_note = excluded.owner_note`,
		).bind(
			type,
			slug,
			item.title,
			item.kind,
			item.set ?? null,
			Number(item.isOnSale),
			item.ownerNote,
		),
		DB.prepare(`DELETE FROM versions WHERE id IN (${dropped})`).bind(type, slug, kept),
		...item.versions.map((version, at) =>
			DB.prepare(
				`INSERT INTO versions (item_id, key, number, made, about, details, media, options, picks,
					picks_label, changed, why, is_product_photo, product_kind, is_held)
				VALUES ((${stored}), ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15,
					(SELECT visibility <> 'private' FROM items WHERE type = ?1 AND slug = ?2))
				ON CONFLICT DO UPDATE SET number = excluded.number, made = excluded.made,
					about = excluded.about, details = excluded.details, media = excluded.media,
					options = excluded.options, picks = excluded.picks, picks_label = excluded.picks_label,
					changed = excluded.changed, why = excluded.why,
					is_product_photo = excluded.is_product_photo, product_kind = excluded.product_kind`,
			).bind(
				type,
				slug,
				version.id,
				at + 1,
				version.made,
				version.about,
				version.details,
				JSON.stringify(
					version.media.map((file) => ({
						...file,
						hash: files[file.src],
						posterHash: file.poster && files[file.poster],
						fullHash: file.full && files[file.full],
					})),
				),
				version.options ? JSON.stringify(version.options) : null,
				JSON.stringify(version.picks),
				version.picksLabel,
				version.changed ?? null,
				version.why ?? null,
				Number(version.productPhoto),
				version.productKind ?? null,
			),
		),
	]);
	const isHeld = await DB.prepare(
		`SELECT 1 FROM versions WHERE item_id = (${stored}) AND is_held = 1 LIMIT 1`,
	)
		.bind(type, slug)
		.first();
	return c.json({ url: `${SITE_URL}/${type}/${slug}`, isHeld: isHeld !== null });
});

/** Metadata-only labeling of published versions. Never republishes content or changes visibility. */
agent.patch("/items/:type/:slug/products", async (c) => {
	if (c.req.param("type") !== "merch") return c.json({ error: "Only merch has products" }, 400);
	const labels = z
		.record(Slug, z.string().trim().min(1).max(40))
		.safeParse(await c.req.json().catch(() => null));
	if (!labels.success) return c.json({ error: "Give version keys and product kinds" }, 400);
	const [item] = await itemsOf(c.env.DB, OWNER, "merch", c.req.param("slug"));
	if (!item) return c.notFound();
	if (Object.keys(labels.data).some((key) => !versionsOf(item).some((v) => v.key === key)))
		return c.json({ error: "Unknown version" }, 409);
	await c.env.DB.prepare(
		`UPDATE versions SET product_kind = j.value FROM json_each(?) j WHERE item_id = ? AND versions.key = j.key`,
	)
		.bind(JSON.stringify(labels.data), item.id)
		.run();
	return c.json({ ok: true });
});

agent.put("/files/:hash", async (c) => {
	const hash = Hash.safeParse(c.req.param("hash"));
	const type = contentType(c.req.query("path") ?? "");
	if (!hash.success || !type) return c.json({ error: "Unknown kind of file" }, 400);
	await c.env.MEDIA.put(hash.data, await c.req.arrayBuffer(), {
		sha256: hash.data,
		httpMetadata: { contentType: type },
	});
	return c.json({ saved: true });
});

/** Guests stay unnamed. Poppy needs to know what people think, not who they are. */
function nameGuests() {
	const names = new Map<number, string>();
	return (vote: Vote) => {
		if (vote.is_owner) return "Rick";
		const who = vote.person_id ?? -vote.id;
		const known = names.get(who) ?? `Guest ${names.size + 1}`;
		names.set(who, known);
		return known;
	};
}

const label = (version: Version, value: string | null) =>
	version.options.find((option) => option.value === value)?.label ?? null;

/** One version's side of a pair. */
type Side = { vote: Vote; version: number; opponent: number; result: "won" | "lost" | "neither" };

/** Each pair twice, once for either side. */
function sidesOf(votes: Vote[]) {
	return votes.flatMap((vote): Side[] => {
		const { version_id: first, opponent_id: second, value } = vote;
		if (first === null || second === null) return [];
		const result = (choice: string) =>
			value === "neither" ? "neither" : value === choice ? "won" : "lost";
		return [
			{ vote, version: first, opponent: second, result: result("first") },
			{ vote, version: second, opponent: first, result: result("second") },
		];
	});
}

function tally(sides: Side[]) {
	const count = (result: Side["result"]) => sides.filter((side) => side.result === result).length;
	return { wins: count("won"), losses: count("lost"), neither: count("neither") };
}

/**
 * Every answer, under the version and the item it is about. `items` has everything of the type,
 * because an opponent can be another item. `slug` keeps only one item.
 */
function readResults(items: Shown[], votes: Vote[], products: Product[], slug?: string) {
	const who = nameGuests();
	const byVersion = Map.groupBy(
		votes.filter((vote) => vote.opponent_id === null),
		(vote) => vote.version_id,
	);
	const pairs = Map.groupBy(sidesOf(votes), (side) => side.version);
	const nameOf = new Map(
		items.flatMap((item) =>
			versionsOf(item).map((version) => [
				version.id,
				{
					item: `${item.type}/${item.slug}`,
					title: item.title,
					version: version.key,
					isNewest: currentVersions(item).includes(version),
					productKind: version.productKind,
				},
			]),
		),
	);
	return items
		.filter((item) => !slug || item.slug === slug)
		.map((item) => ({
			item: `${item.type}/${item.slug}`,
			title: item.title,
			kind: item.kind,
			productInterest: interestResults(item, votes, products),
			versions: versionsOf(item)
				.map((version) => {
					const mine = byVersion.get(version.id) ?? [];
					const sides = pairs.get(version.id) ?? [];
					return {
						version: version.key,
						isNewest: currentVersions(item).includes(version),
						productKind: version.productKind,
						changed: version.changed,
						why: version.why,
						counts: Object.fromEntries(
							version.options.map((option) => [
								option.label,
								mine.filter((vote) => vote.value === option.value).length,
							]),
						),
						answers: mine.map((vote) => ({
							from: who(vote),
							answer: label(version, vote.value),
							picks: JSON.parse(vote.picks) as string[],
							note: hideDetails(vote.note, vote.name),
							reasons: JSON.parse(vote.reasons) as string[],
							rickAdds: hideDetails(vote.owner_note, vote.name),
						})),
						wouldBuy: {
							...tally(sides),
							against: [...Map.groupBy(sides, (side) => side.opponent)].map(([id, against]) => ({
								...nameOf.get(id),
								...tally(against),
								answers: against.map(({ vote, result }) => ({
									from: who(vote),
									result,
									reasons: JSON.parse(vote.reasons) as string[],
									rickAdds: hideDetails(vote.owner_note, vote.name),
								})),
							})),
						},
					};
				})
				.filter(({ answers, wouldBuy }) => answers.length > 0 || wouldBuy.against.length > 0),
		}))
		.filter((item) => item.versions.length > 0 || item.productInterest.length > 0);
}

agent.get("/batches", async (c) => {
	const { results } = await c.env.DB.prepare(
		`SELECT id, type, created_at, started_at FROM batches WHERE done_at IS NULL ORDER BY created_at`,
	).all();
	return c.json({ batches: results });
});

agent.get("/batches/:id", async (c) => {
	const { DB, SITE_URL } = c.env;
	const batch = await DB.prepare("SELECT id, type, done_at FROM batches WHERE id = ?")
		.bind(c.req.param("id"))
		.first<{ id: string; type: string; done_at: number | null }>();
	if (!batch) return c.json({ error: "No such batch" }, 404);
	const [items, votes] = await Promise.all([
		itemsOf(DB, OWNER, batch.type),
		DB.prepare(
			`SELECT f.*, p.name, COALESCE(p.is_owner, 0) * f.is_confirmed AS is_owner
			FROM feedback f LEFT JOIN people p ON p.id = f.person_id
			WHERE f.batch_id = ? AND f.status = 'approved' ORDER BY is_owner DESC, f.id`,
		)
			.bind(batch.id)
			.all<Vote>(),
	]);
	return c.json({
		batch: batch.id,
		done: batch.done_at !== null,
		type: batch.type,
		url: `${SITE_URL}/${batch.type}`,
		items: readResults(items, votes.results, await catalogOf(DB)),
	});
});

const Progress = z.discriminatedUnion("state", [
	z.strictObject({ state: z.literal("started") }),
	z.strictObject({ state: z.literal("done"), summary: z.string().trim().min(1).max(2000) }),
]);

agent.post("/batches/:id", async (c) => {
	const progress = Progress.safeParse(await c.req.json().catch(() => null));
	if (!progress.success) return c.json({ error: z.prettifyError(progress.error) }, 400);
	const isDone = progress.data.state === "done";
	const { meta } = await c.env.DB.prepare(
		`UPDATE batches SET started_at = COALESCE(started_at, ?1), done_at = ?2, summary = ?3
		WHERE id = ?4 AND done_at IS NULL`,
	)
		.bind(
			Date.now(),
			isDone ? Date.now() : null,
			progress.data.state === "done" ? progress.data.summary : null,
			c.req.param("id"),
		)
		.run();
	return meta.changes ? c.json({ ok: true }) : c.json({ error: "No open batch" }, 404);
});

agent.get("/results/:type/:slug?", async (c) => {
	const { type, slug } = c.req.param();
	const items = await itemsOf(c.env.DB, OWNER, type);
	if (!items.some((item) => !slug || item.slug === slug)) {
		return c.json({ error: "Nothing there" }, 404);
	}
	return c.json({
		items: readResults(
			items,
			await votesOn(c.env.DB, type, ["approved"]),
			await catalogOf(c.env.DB),
			slug,
		),
	});
});
