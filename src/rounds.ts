import type { Viewer } from "./people.ts";
import type { Media, Option } from "./round.ts";

export type RoundRow = {
	id: number;
	type: string;
	slug: string;
	title: string;
	description: string;
	cover: string;
	made: string;
	visibility: "private" | "invited" | "public";
	is_open: number;
	published_at: number;
};

type VersionRow = {
	id: number;
	round_id: number;
	key: string;
	position: number;
	label: string;
	image: string | null;
	media: string;
	options: string;
	picks: string;
	design: number;
	number: number;
	changed: string | null;
	why: string | null;
	round_slug: string;
	round_title: string;
	made: string;
	is_visible: number;
};

export type Version = Omit<VersionRow, "media" | "options" | "picks" | "is_visible"> & {
	ref: string;
	media: Media[];
	options: Option[];
	picks: string[];
	isVisible: boolean;
};

/** SQL that is true when the viewer may open round `r`. It takes two bindings from `sees`. */
const VISIBLE = `(r.visibility = 'public' OR ?1 = 1
	OR (r.visibility = 'invited' AND EXISTS (
		SELECT 1 FROM invites i JOIN people p ON p.id = i.person_id
		WHERE i.round_id = r.id AND i.person_id = ?2 AND p.is_blocked = 0)))`;

const sees = (viewer: Viewer) => [viewer.person?.is_owner ?? 0, viewer.person?.id ?? 0] as const;

export const OWNER: Viewer = {
	session: null,
	person: {
		id: 0,
		email: null,
		name: "",
		email_confirmed_at: null,
		updates_at: null,
		stopped_at: null,
		stop_token: "",
		is_owner: 1,
		is_trusted: 1,
		is_blocked: 0,
	},
};

export async function findRound(db: D1Database, viewer: Viewer, type: string, slug: string) {
	return db
		.prepare(`SELECT r.* FROM rounds r WHERE ${VISIBLE} AND r.type = ?3 AND r.slug = ?4`)
		.bind(...sees(viewer), type, slug)
		.first<RoundRow>();
}

function readVersion(row: VersionRow): Version {
	const { is_visible, ...rest } = row;
	return {
		...rest,
		ref: `${row.round_slug}/${row.key}`,
		media: JSON.parse(row.media),
		options: JSON.parse(row.options),
		picks: JSON.parse(row.picks),
		isVisible: is_visible === 1,
	};
}

export type Design = {
	/** The version this viewer sees first. */
	current: Version;
	/** Earlier versions, newest first. */
	older: Version[];
};

function groupDesigns(rows: VersionRow[]) {
	const versions = new Map<number, Version[]>();
	for (const row of rows) {
		const list = versions.get(row.design) ?? [];
		list.push(readVersion(row));
		versions.set(row.design, list);
	}
	const designs = new Map<number, Design>();
	for (const [design, list] of versions) {
		list.sort((a, b) => b.number - a.number);
		const at = list.findIndex((version) => version.isVisible);
		const current = list[at];
		if (current) designs.set(design, { current, older: list.slice(at + 1) });
	}
	return designs;
}

const VERSION_COLUMNS = `v.*, r.slug AS round_slug, r.title AS round_title, r.made,
	${VISIBLE} AS is_visible`;

/** Every design of one type that the viewer may see, each once. */
export async function designsOfType(db: D1Database, viewer: Viewer, type: string) {
	const { results } = await db
		.prepare(
			`SELECT ${VERSION_COLUMNS} FROM versions v JOIN rounds r ON r.id = v.round_id
			WHERE r.type = ?3 ORDER BY r.made DESC, r.id DESC, v.position`,
		)
		.bind(...sees(viewer), type)
		.all<VersionRow>();
	return [...groupDesigns(results).values()];
}

/** The designs on one round's page, with their older versions, and the ones that moved on. */
export async function designsOfRound(db: D1Database, viewer: Viewer, round: RoundRow) {
	const { results } = await db
		.prepare(
			`SELECT ${VERSION_COLUMNS} FROM versions v JOIN rounds r ON r.id = v.round_id
			WHERE v.design IN (SELECT design FROM versions WHERE round_id = ?3)
			ORDER BY v.position`,
		)
		.bind(...sees(viewer), round.id)
		.all<VersionRow>();
	const here: Design[] = [];
	const moved: { version: Version; to: Version }[] = [];
	const designs = groupDesigns(results);
	for (const row of results.filter((row) => row.round_id === round.id)) {
		const design = designs.get(row.design);
		if (!design) continue;
		if (design.current.round_id === round.id) here.push(design);
		else moved.push({ version: readVersion(row), to: design.current });
	}
	return { here, moved };
}

export async function roundsFor(db: D1Database, viewer: Viewer) {
	const { results } = await db
		.prepare(`SELECT r.* FROM rounds r WHERE ${VISIBLE} ORDER BY r.made DESC, r.id DESC`)
		.bind(...sees(viewer))
		.all<RoundRow>();
	return results;
}

export async function typesBySlug(db: D1Database) {
	const { results } = await db
		.prepare("SELECT * FROM types ORDER BY title")
		.all<{ slug: string; title: string; description: string }>();
	return new Map(results.map((type) => [type.slug, type]));
}

export const versionName = (version: Version, design: Design) => {
	if (version === design.current) return "Newest";
	return version.number === 1 ? "First version" : `Version ${version.number}`;
};
