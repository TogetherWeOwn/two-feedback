import { contentType, kindOf, type Media, type Option } from "./format.ts";
import type { Viewer } from "./people.ts";

export const WHO = {
	private: "Only me",
	invited: "People I invite",
	public: "Anyone with the link",
};

export type Visibility = keyof typeof WHO;

export const isVisibility = (value: string): value is Visibility => Object.hasOwn(WHO, value);

/** A file as we keep it: its hash finds it in storage, and its path only says what kind it is. */
export type Stored = Media & { hash: string; posterHash?: string; fullHash?: string };

export type Version = {
	id: number;
	ref: string;
	key: string;
	number: number;
	made: string;
	about: string;
	details: string;
	media: Stored[];
	options: Option[];
	picks: string[];
	picksLabel: string;
	changed: string | null;
	why: string | null;
	/** The first picture is a real photo of the product, so it can be in a pair. */
	isProductPhoto: boolean;
	productKind: string;
	/** Only Rick can see this version so far. */
	isHeld: boolean;
};

export type Item = {
	id: number;
	type: string;
	slug: string;
	title: string;
	kind: string;
	set: string | null;
	isOnSale: boolean;
	ownerNote: string;
	visibility: Visibility;
	newest: Version;
	older: Version[];
};

export type TypeRow = { slug: string; title: string; description: string; position: number };

type Row = {
	item_id: number;
	type: string;
	slug: string;
	title: string;
	kind: string;
	made_with: string | null;
	is_on_sale: number;
	owner_note: string;
	visibility: Visibility;
	id: number;
	key: string;
	number: number;
	made: string;
	about: string;
	details: string;
	media: string;
	options: string;
	picks: string;
	picks_label: string;
	changed: string | null;
	why: string | null;
	is_product_photo: number;
	product_kind: string | null;
	is_held: number;
};

export const OWNER = "owner";

// Older items kept surrounding whitespace. SQLite's default TRIM only removes spaces,
// so use the same characters as String.trim() in the publishing schema.
export const ITEM_KIND = `TRIM(i.kind, char(9,10,11,12,13,32,160,5760,
	8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279))`;

/** Which items someone may open, as a JSON list for `IN (SELECT value FROM json_each(?))`. */
export function mayOpen(viewer: Viewer | typeof OWNER) {
	const person = viewer === OWNER ? null : viewer.person;
	const allowed: Visibility[] = ["public"];
	if (viewer === OWNER || person?.is_owner) allowed.push("invited", "private");
	else if (person?.is_invited && !person.is_blocked) allowed.push("invited");
	return JSON.stringify(allowed);
}

/** 1 for Rick, who also sees versions that wait to be shown. */
const seesHeld = (viewer: Viewer | typeof OWNER) =>
	Number(viewer === OWNER || viewer.person?.is_owner === 1);

const readVersion = (row: Row): Version => ({
	id: row.id,
	ref: `${row.slug}/${row.key}`,
	key: row.key,
	number: row.number,
	made: row.made,
	about: row.about,
	details: row.details,
	media: JSON.parse(row.media),
	options: JSON.parse(row.options),
	picks: JSON.parse(row.picks),
	picksLabel: row.picks_label,
	changed: row.changed,
	why: row.why,
	isProductPhoto: row.is_product_photo === 1,
	productKind: row.type === "merch" ? (row.product_kind ?? row.kind) : row.kind,
	isHeld: row.is_held === 1,
});

/** The items of one type that someone may open, newest first. */
export async function itemsOf(
	db: D1Database,
	viewer: Viewer | typeof OWNER,
	type: string,
	slug: string | null = null,
) {
	const { results } = await db
		.prepare(
			`SELECT i.id AS item_id, i.type, i.slug, i.title, ${ITEM_KIND} AS kind, i.made_with, i.is_on_sale, i.owner_note,
				i.visibility, v.id, v.key, v.number, v.made, v.about, v.details, v.media,
				COALESCE(v.options, t.options) AS options, v.picks, v.picks_label, v.changed, v.why,
				v.is_product_photo, v.product_kind, v.is_held
			FROM items i JOIN types t ON t.slug = i.type JOIN versions v ON v.item_id = i.id
			WHERE i.type = ?1 AND (?2 IS NULL OR i.slug = ?2)
			AND i.visibility IN (SELECT value FROM json_each(?3)) AND v.is_held <= ?4
			ORDER BY v.number DESC`,
		)
		.bind(type, slug, mayOpen(viewer), seesHeld(viewer))
		.all<Row>();
	const items = new Map<number, Item>();
	for (const row of results) {
		const known = items.get(row.item_id);
		if (known) {
			known.older.push(readVersion(row));
			continue;
		}
		items.set(row.item_id, {
			id: row.item_id,
			type: row.type,
			slug: row.slug,
			title: row.title,
			kind: row.kind,
			set: row.made_with,
			isOnSale: row.is_on_sale === 1,
			ownerNote: row.owner_note,
			visibility: row.visibility,
			newest: readVersion(row),
			older: [],
		});
	}
	return [...items.values()].sort(
		(a, b) => b.newest.made.localeCompare(a.newest.made) || a.title.localeCompare(b.title),
	);
}

export const versionsOf = (item: Item) => [item.newest, ...item.older];

/** Newest visible version of each product; held versions were filtered before grouping. */
export const currentVersions = (item: Item) =>
	[...Map.groupBy(versionsOf(item), (v) => v.productKind).values()].map((v) => v[0] as Version);

export function versionName(item: Item, version: Version) {
	const same = versionsOf(item).filter((v) => v.productKind === version.productKind);
	const revision = same.length - same.indexOf(version);
	const name =
		version === same[0]
			? same.length > 1
				? "Newest"
				: ""
			: revision === 1
				? "First version"
				: `Version ${revision}`;
	return currentVersions(item).length > 1
		? [version.productKind, name].filter(Boolean).join(" · ")
		: name;
}

const ending = (path: string) => `.${path.slice(path.lastIndexOf(".") + 1)}`;

/** Where a version's files are. The end of the address changes with the file, so nobody sees an old one. */
export function mediaOf(version: Pick<Version, "id" | "media">) {
	return version.media.map((file, at) => {
		const base = `/media/${version.id}/${at}`;
		const beside = (part: string, path?: string, hash?: string) =>
			path && hash ? `${base}-${part}${ending(path)}?${hash.slice(0, 8)}` : null;
		return {
			kind: kindOf(file.src),
			alt: file.alt,
			src: `${base}${ending(file.src)}?${file.hash.slice(0, 8)}`,
			poster: beside("poster", file.poster, file.posterHash),
			full: beside("full", file.full, file.fullHash),
		};
	});
}

/** The picture that stands for a version in a list. */
export function coverOf(version: Pick<Version, "id" | "media">) {
	const [first] = mediaOf(version);
	return first?.kind === "picture" ? first.src : (first?.poster ?? null);
}

/** The file that an address from `mediaOf` names, if this viewer may open its item. */
export async function findMedia(
	db: D1Database,
	viewer: Viewer | typeof OWNER,
	versionId: number,
	name: string,
) {
	const media = await db
		.prepare(
			`SELECT v.media FROM versions v JOIN items i ON i.id = v.item_id
			WHERE v.id = ? AND i.visibility IN (SELECT value FROM json_each(?)) AND v.is_held <= ?`,
		)
		.bind(versionId, mayOpen(viewer), seesHeld(viewer))
		.first<string>("media");
	const [, at, part = "src"] = name.match(/^(\d+)(?:-(poster|full))?\.\w+$/) ?? [];
	const file = (JSON.parse(media ?? "[]") as Stored[])[Number(at)];
	const [path, hash] =
		{
			src: [file?.src, file?.hash],
			poster: [file?.poster, file?.posterHash],
			full: [file?.full, file?.fullHash],
		}[part] ?? [];
	const type = contentType(path ?? "");
	return hash && type ? { hash, type } : null;
}

/** Items with a version that only Rick can see, although people can open the item. */
export async function heldItems(db: D1Database) {
	const { results } = await db
		.prepare(
			`SELECT i.type, i.slug FROM items i WHERE i.visibility <> 'private'
			AND EXISTS (SELECT 1 FROM versions WHERE item_id = i.id AND is_held = 1)
			ORDER BY i.type, i.title LIMIT 60`,
		)
		.all<{ type: string; slug: string }>();
	const items = await Promise.all(
		results.map(async ({ type, slug }) => (await itemsOf(db, OWNER, type, slug))[0]),
	);
	return items.filter((item) => item !== undefined);
}

export async function typesOf(db: D1Database, viewer: Viewer | typeof OWNER) {
	const { results } = await db
		.prepare(
			`SELECT slug, title, description, position FROM types t WHERE EXISTS (
				SELECT 1 FROM items WHERE type = t.slug
				AND visibility IN (SELECT value FROM json_each(?)))
			ORDER BY position, title`,
		)
		.bind(mayOpen(viewer))
		.all<TypeRow>();
	return results;
}
