import { type Context, Hono } from "hono";
import { csrf } from "hono/csrf";
import type { Child } from "hono/jsx";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { catalogOf, productName } from "./catalog.ts";
import { deletePerson, type Vote, votesOn } from "./feedback.ts";
import { sendMedia } from "./files.ts";
import type { Option } from "./format.ts";
import {
	coverOf,
	heldItems,
	type Item,
	isVisibility,
	itemsOf,
	mediaOf,
	OWNER,
	type Stored,
	typesOf,
	type Version,
	versionName,
	versionsOf,
	WHO,
} from "./items.ts";
import { COMPANY, day, FOR_WHOM, Page, plural, time } from "./layout.tsx";
import {
	confirmMail,
	inviteMail,
	type Mail,
	newsMail,
	STOP,
	sendMail,
	signInMail,
} from "./mail.tsx";
import {
	findOrAddPerson,
	isOn,
	makeLink,
	newToken,
	type Person,
	refusesInvites,
	rowsOf,
	sha256,
} from "./people.ts";
import {
	announce,
	countReaders,
	deliverBatches,
	dropAnnouncements,
	makeBatches,
	READY,
} from "./work.ts";

type App = { Bindings: Env };
type C = Context<App>;

export const admin = new Hono<App>();

let keys: ReturnType<typeof createRemoteJWKSet> | undefined;

/**
 * Cloudflare Access signs every request it lets through. Nothing here answers without that, and
 * only for Rick, even if the Access rule ever lets someone else in.
 */
async function isRick(c: C) {
	const { ACCESS_AUD, ACCESS_TEAM, OWNER_EMAIL_SHA256 } = c.env;
	const token = c.req.header("cf-access-jwt-assertion");
	if (!ACCESS_AUD || !token) return false;
	keys ??= createRemoteJWKSet(new URL(`${ACCESS_TEAM}/cdn-cgi/access/certs`));
	return jwtVerify(token, keys, {
		issuer: ACCESS_TEAM,
		audience: ACCESS_AUD,
	}).then(
		async ({ payload }) =>
			typeof payload.email === "string" &&
			(await sha256(payload.email.toLowerCase())) === OWNER_EMAIL_SHA256,
		() => false,
	);
}

admin.use(async (c, next) => {
	if (!(await isRick(c))) return c.text("Sign in first.", 403);
	c.header("cache-control", "private, no-store");
	return next();
});
admin.use((c, next) => csrf({ origin: c.env.ADMIN_URL })(c, next));

const Admin = ({ title, children }: { title: string; children: Child }) => (
	<Page
		title={`${title} · TWO Feedback`}
		nav={
			<>
				<a class="brand" href="/">
					TWO Feedback
				</a>
				<a href="/">Feedback</a>
				<a href="/works">All work</a>
				<a href="/people">People</a>
				<a href="/settings">Emails</a>
				<form method="post" action="/review">
					<button type="submit" class="quiet">
						Review as yourself
					</button>
				</form>
			</>
		}
	>
		<h1>{title}</h1>
		{children}
	</Page>
);

/** Rick answers on the site, like everyone else. This goes there in one step. */
const Answer = ({ to }: { to: string }) => (
	<form method="post" action="/review">
		<input type="hidden" name="to" value={to} />
		<button type="submit">Give your feedback</button>
	</form>
);

const Cover = ({ src }: { src: string | null }) =>
	src ? <img src={src} alt="" loading="lazy" /> : <span class="blank" aria-hidden="true" />;

admin.get("/media/:version/:name", (c) => sendMedia(c, OWNER));

type Waiting = {
	interest_item_id: number | null;
	id: number;
	updated_at: number;
	value: string | null;
	picks: string;
	note: string;
	is_confirmed: number;
	/** The person, or the device when we don't know who it is. */
	sender: string;
	name: string | null;
	email: string | null;
	type: string;
	slug: string;
	title: string;
	version_id: number;
	number: number;
	newest: number;
	media: string;
	options: string;
	reasons: string;
	/** The other version of a pair, as JSON. */
	opponent: string | null;
};

/** One of the versions a row is about. */
type Side = Pick<Waiting, "type" | "slug" | "title" | "version_id" | "number" | "newest" | "media">;

const coverFor = (row: Side) =>
	coverOf({ id: row.version_id, media: JSON.parse(row.media) as Stored[] });

const Said = ({
	vote,
	options,
}: {
	vote: Pick<Vote, "value" | "picks" | "note" | "reasons">;
	options: Option[];
}) => {
	const option = options.find(({ value }) => value === vote.value);
	const picks = JSON.parse(vote.picks) as string[];
	const reasons = JSON.parse(vote.reasons) as string[];
	return (
		<>
			{option && <span class={`mark ${option.tone}`}>{option.label}</span>}
			{picks.length > 0 && <span>Favorites: {picks.join(", ")}</span>}
			{reasons.length > 0 && <span>Why: {reasons.join(", ")}</span>}
			{vote.note && <q>{vote.note}</q>}
		</>
	);
};

const SideName = ({ side }: { side: Side }) => (
	<strong>
		<a href={`/works/${side.type}/${side.slug}`}>{side.title}</a>
	</strong>
);

const olderName = ({ number }: Side) => (number === 1 ? "First version" : `Version ${number}`);

/** What someone said about one version, or which of two they would buy. */
const WaitingAnswer = ({ row }: { row: Waiting }) => {
	if (row.interest_item_id !== null)
		return (
			<span class="stack">
				<SideName side={row} />
				<small>What would you want this on?</small>
				<span>{(JSON.parse(row.picks) as string[]).join(", ")}</span>
			</span>
		);
	if (!row.opponent) {
		return (
			<>
				<Cover src={coverFor(row)} />
				<span class="stack">
					<SideName side={row} />
					{row.number < row.newest && <small>{olderName(row)}</small>}
					<Said vote={row} options={JSON.parse(row.options)} />
				</span>
			</>
		);
	}
	const sides: [string, Side][] = [
		["first", row],
		["second", JSON.parse(row.opponent)],
	];
	return (
		<>
			<span class="stack">
				{sides.map(([, side]) => (
					<Cover src={coverFor(side)} />
				))}
			</span>
			<span class="stack">
				<small>Which one would you buy?</small>
				{sides.map(([choice, side]) => (
					<>
						<SideName side={side} />
						{side.newest > 1 && (
							<small>{side.number < side.newest ? olderName(side) : "Newest"}</small>
						)}
						{row.value === choice && <span class="mark good">Would buy this one</span>}
					</>
				))}
				{row.value === "neither" && <span class="mark bad">Neither</span>}
				<Said vote={row} options={[]} />
			</span>
		</>
	);
};

/** Everything one person is waiting to have read. */
const Sender = ({ rows }: { rows: [Waiting, ...Waiting[]] }) => {
	const [{ name, email, is_confirmed }] = rows;
	return (
		<form method="post" action="/feedback" class="card stack">
			<h2>{name ?? "Someone"}</h2>
			<small>
				{plural(rows.length, "answer")}, last {time(Math.max(...rows.map((row) => row.updated_at)))}{" "}
				· {email ?? "No email address"}
				{email && !is_confirmed && ", not confirmed"}
			</small>
			<details open={rows.length <= 12}>
				<summary>Untick any you want to leave out</summary>
				<div class="answers">
					{rows.map((row) => (
						<label class="answer">
							<input type="hidden" name="shown" value={`${row.id}:${row.updated_at}`} />
							<input type="checkbox" name="keep" value={String(row.id)} checked />
							<WaitingAnswer row={row} />
						</label>
					))}
				</div>
			</details>
			<label class="stack">
				Your note to Poppy (optional)
				<textarea name="note" rows={2} maxlength={1000} />
			</label>
			<div class="row">
				<button type="submit" name="do" value="approve">
					Approve
				</button>
				{is_confirmed === 1 && (
					<button type="submit" name="do" value="trust" class="quiet">
						Approve, and always from now on
					</button>
				)}
				<button type="submit" name="do" value="dismiss" class="quiet">
					Dismiss
				</button>
			</div>
		</form>
	);
};

type BatchRow = {
	title: string;
	type: string;
	people: number;
	answers: number;
	created_at: number;
	delivered_at: number | null;
	started_at: number | null;
	done_at: number | null;
	summary: string | null;
};

function batchState(batch: BatchRow) {
	if (batch.done_at) return `Done ${time(batch.done_at)}`;
	if (batch.started_at) return `Poppy started ${time(batch.started_at)}`;
	if (batch.delivered_at) return `Sent to Poppy ${time(batch.delivered_at)}`;
	return "Waiting to reach Poppy";
}

const Batch = ({ batch }: { batch: BatchRow }) => (
	<div class="card stack">
		<strong>
			<a href={`/works/${batch.type}`}>{batch.title}</a>
		</strong>
		<small>
			{plural(batch.answers, "answer")} from {plural(batch.people, "person", "people")} ·{" "}
			{batchState(batch)}
		</small>
		{batch.summary && <p>{batch.summary}</p>}
	</div>
);

admin.get("/", async (c) => {
	const { DB } = c.env;
	const [waiting, approved, batches] = await DB.batch([
		DB.prepare(
			`SELECT f.id, f.interest_item_id, f.updated_at, f.value, f.picks, f.note, f.reasons, f.is_confirmed,
				COALESCE(f.person_id || '/' || f.is_confirmed, 'device ' || f.session, 'answer ' || f.id) AS sender,
				p.name, p.email, i.type, i.slug, i.title, v.id AS version_id, v.media,
                (SELECT COUNT(*) FROM versions older WHERE older.item_id = i.id AND older.number <= v.number
                 AND (i.type <> 'merch' OR COALESCE(older.product_kind,i.kind) = COALESCE(v.product_kind,i.kind))) AS number,
                (SELECT COUNT(*) FROM versions same WHERE same.item_id = i.id
                 AND (i.type <> 'merch' OR COALESCE(same.product_kind,i.kind) = COALESCE(v.product_kind,i.kind))) AS newest,
				COALESCE(v.options, t.options) AS options,
				(SELECT json_object('version_id', o.id, 'type', oi.type, 'slug', oi.slug, 'title', oi.title,
					'number', (SELECT COUNT(*) FROM versions older WHERE older.item_id = oi.id AND older.number <= o.number
                     AND COALESCE(older.product_kind,oi.kind) = COALESCE(o.product_kind,oi.kind)), 'media', o.media,
                    'newest', (SELECT COUNT(*) FROM versions same WHERE same.item_id = oi.id
                     AND COALESCE(same.product_kind,oi.kind) = COALESCE(o.product_kind,oi.kind)))
					FROM versions o JOIN items oi ON oi.id = o.item_id WHERE o.id = f.opponent_id) AS opponent
			FROM feedback f LEFT JOIN versions v ON v.id = f.version_id JOIN items i ON i.id = COALESCE(f.interest_item_id, v.item_id)
			JOIN types t ON t.slug = i.type LEFT JOIN people p ON p.id = f.person_id
			WHERE f.status = 'waiting' ORDER BY f.updated_at LIMIT 400`,
		),
		DB.prepare(
			`SELECT * FROM (
				SELECT t.slug AS type, t.title, t.position,
					(SELECT COUNT(*) FROM ${READY} AND i.type = t.slug) AS answers FROM types t
			) WHERE answers > 0 ORDER BY position`,
		),
		DB.prepare(
			`SELECT b.*, t.title, COUNT(f.id) AS answers,
				COUNT(DISTINCT COALESCE(f.person_id, -f.id)) AS people
			FROM batches b JOIN types t ON t.slug = b.type LEFT JOIN feedback f ON f.batch_id = b.id
			GROUP BY b.id ORDER BY b.done_at IS NOT NULL, b.created_at DESC LIMIT 20`,
		),
	]);
	const held = await heldItems(DB);
	const products = await catalogOf(DB);
	const ownerInterest = (await votesOn(DB, "merch", ["approved"])).filter(
		(v) => v.is_owner && v.interest_item_id !== null,
	);
	const ownerItems = await itemsOf(DB, OWNER, "merch");
	for (const row of rowsOf<Waiting>(waiting))
		if (row.interest_item_id !== null)
			row.picks = JSON.stringify(
				(JSON.parse(row.picks) as string[]).map((k) => productName(k, products)),
			);
	const senders = [...Map.groupBy(rowsOf<Waiting>(waiting), (row) => row.sender).values()];
	const ready = rowsOf<{ type: string; title: string; answers: number }>(approved);
	const sent = rowsOf<BatchRow>(batches);
	return c.html(
		<Admin
			title={
				senders.length
					? `${plural(senders.length, "person", "people")} waiting for you`
					: "Nothing is waiting"
			}
		>
			{ownerInterest.length > 0 && (
				<section class="card stack">
					<h2>Your product picks</h2>
					{ownerInterest.map((v) => (
						<p>
							{ownerItems.find((i) => i.id === v.interest_item_id)?.title}:{" "}
							{(JSON.parse(v.picks) as string[]).map((k) => productName(k, products)).join(", ")}
						</p>
					))}
				</section>
			)}
			{senders.map((rows) => (
				<Sender rows={rows as [Waiting, ...Waiting[]]} />
			))}
			{held.length > 0 && (
				<>
					<h2>New versions only you can see</h2>
					<div class="tiles">
						{held.map((item) => (
							<form method="post" action={`/works/${item.type}/${item.slug}/show`} class="tile">
								<a href={`/works/${item.type}/${item.slug}`}>
									<Cover src={coverOf(item.newest)} />
									<strong>{item.title}</strong>
									<small>{item.newest.changed}</small>
								</a>
								<input type="hidden" name="upto" value={String(item.newest.number)} />
								<input type="hidden" name="back" value="/" />
								<button type="submit" class="quiet">
									Let people see it
								</button>
							</form>
						))}
					</div>
				</>
			)}
			{ready.length > 0 && <h2>Approved</h2>}
			{ready.map(({ type, title, answers }) => (
				<form method="post" action={`/works/${type}/send`} class="card row">
					<p>
						<strong>{title}</strong>, {plural(answers, "answer")}. Poppy gets these 15 minutes after
						the last approval, once any earlier feedback on this page is done.
					</p>
					<button type="submit" class="quiet">
						Send now
					</button>
				</form>
			))}
			{sent.length > 0 && <h2>With Poppy</h2>}
			{sent.map((batch) => (
				<Batch batch={batch} />
			))}
		</Admin>,
	);
});

admin.post("/feedback", async (c) => {
	const { DB } = c.env;
	const form = await c.req.formData();
	const action = form.get("do");
	const keep = new Set(form.getAll("keep"));
	const now = Date.now();
	// Rick decides about what was on the page. A guest can change an answer in the meantime.
	const choices = form.getAll("shown").map((shown) => {
		const [id = "", read] = String(shown).split(":");
		const isKept = action !== "dismiss" && keep.has(id);
		return { id: Number(id), read: Number(read), status: isKept ? "approved" : "dismissed" };
	});
	const decided = JSON.stringify(choices);
	const decide = DB.prepare(
		`UPDATE feedback SET status = j.value ->> 'status',
			approved_at = CASE j.value ->> 'status' WHEN 'approved' THEN ?2 END,
			owner_note = CASE j.value ->> 'status' WHEN 'approved' THEN ?3 ELSE '' END
		FROM json_each(?1) j WHERE feedback.id = j.value ->> 'id'
		AND feedback.updated_at = j.value ->> 'read' AND feedback.status = 'waiting'`,
	).bind(decided, now, String(form.get("note") ?? "").trim());
	// Trust also approves what someone sends later, so Rick must have read all of this first.
	const trust = DB.prepare(
		`UPDATE people SET is_trusted = 1 WHERE id IN (SELECT person_id FROM feedback
			WHERE is_confirmed = 1 AND id IN (SELECT value ->> 'id' FROM json_each(?1)))
		AND NOT EXISTS (SELECT 1 FROM json_each(?1) j LEFT JOIN feedback f ON f.id = j.value ->> 'id'
			AND f.updated_at = j.value ->> 'read' AND f.status = 'waiting' WHERE f.id IS NULL)`,
	).bind(decided);
	const saved = (await DB.batch(action === "trust" ? [trust, decide] : [decide])).at(-1);
	const missed = choices.length - (saved?.meta.changes ?? 0);
	if (missed === 0) return c.redirect("/", 303);
	return c.html(
		<Admin title={missed === choices.length ? "This feedback changed" : "Some of this changed"}>
			<p>
				{plural(missed, "answer")} changed or was already handled after you opened the page. We
				didn't save your choice for {missed === 1 ? "that one" : "those"}
				{action === "trust" && ", and we don't trust this person yet"}.
			</p>
			<p>
				<a href="/">See what's waiting now</a>
			</p>
		</Admin>,
		409,
	);
});

/** The answers to each version on its own. Pairs aren't among them. */
const answersOn = async (db: D1Database, type: string) =>
	(await votesOn(db, type, ["approved", "waiting"])).filter((vote) => vote.opponent_id === null);

/** How many more people like a version than don't. */
const liking = (version: Version, votes: Vote[]) =>
	votes.reduce((sum, { version_id, value }) => {
		if (version_id !== version.id) return sum;
		const tone = version.options.find((option) => option.value === value)?.tone;
		return sum + (tone === "good" ? 1 : tone === "bad" ? -1 : 0);
	}, 0);

admin.get("/works", async (c) => {
	const { DB } = c.env;
	const [types, counts] = await Promise.all([
		typesOf(DB, OWNER),
		DB.prepare("SELECT type, visibility, COUNT(*) AS n FROM items GROUP BY type, visibility").all<{
			type: string;
			visibility: keyof typeof WHO;
			n: number;
		}>(),
	]);
	return c.html(
		<Admin title="All work">
			<ul class="list">
				{types.map(({ slug, title }) => (
					<li>
						<a href={`/works/${slug}`}>{title}</a>
						<small>
							{counts.results
								.filter((row) => row.type === slug)
								.map((row) => `${WHO[row.visibility]}: ${row.n}`)
								.join(" · ")}
						</small>
					</li>
				))}
			</ul>
		</Admin>,
	);
});

const ORDERS = { new: "Newest first", liked: "Most liked first", answers: "Most answers first" };

const Choose = ({
	name,
	label,
	all,
	values,
	chosen,
}: {
	name: string;
	label: string;
	all?: string;
	values: [string, string][];
	chosen: string;
}) => (
	<label class="field">
		{label}
		<select name={name}>
			{all && <option value="">{all}</option>}
			{values.map(([value, text]) => (
				<option value={value} selected={value === chosen}>
					{text}
				</option>
			))}
		</select>
	</label>
);

const unique = (values: (string | null)[]) =>
	[...new Set(values.filter((value) => value !== null))]
		.sort()
		.map((v): [string, string] => [v, v]);

admin.get("/works/:type", async (c) => {
	const { DB, SITE_URL } = c.env;
	const type = c.req.param("type");
	const [types, items, votes, readers, emails] = await Promise.all([
		typesOf(DB, OWNER),
		itemsOf(DB, OWNER, type),
		answersOn(DB, type),
		countReaders(DB, type),
		isOn(DB, "emails"),
	]);
	const about = types.find(({ slug }) => slug === type);
	if (!about) return c.notFound();
	const { kind = "", set = "", who = "", sort = "new" } = c.req.query();
	const answersTo = Map.groupBy(votes, (vote) => vote.version_id);
	const votesFor = (item: Item) => versionsOf(item).flatMap(({ id }) => answersTo.get(id) ?? []);
	const shown = items.filter(
		(item) =>
			(!kind || versionsOf(item).some((v) => v.productKind === kind)) &&
			(!set || item.set === set) &&
			(!who || item.visibility === who),
	);
	if (sort === "liked") {
		shown.sort((a, b) => liking(b.newest, votes) - liking(a.newest, votes));
	} else if (sort === "answers") {
		shown.sort((a, b) => votesFor(b).length - votesFor(a).length);
	}
	const url = `${SITE_URL}/${type}`;
	return c.html(
		<Admin title={about.title}>
			<p>
				<a href={url}>{url}</a>
			</p>
			<Answer to={`/${type}`} />
			<form method="get" class="picker">
				<Choose
					name="kind"
					label="Kind"
					all="Every kind"
					values={unique(items.flatMap((item) => versionsOf(item).map((v) => v.productKind)))}
					chosen={kind}
				/>
				<Choose
					name="set"
					label="From"
					all="Everywhere"
					values={unique(items.map((item) => item.set))}
					chosen={set}
				/>
				<Choose
					name="who"
					label="Who can see it"
					all="Doesn't matter"
					values={Object.entries(WHO)}
					chosen={who}
				/>
				<Choose name="sort" label="Sort" values={Object.entries(ORDERS)} chosen={sort} />
				<button type="submit" class="quiet">
					Show
				</button>
			</form>
			<form method="post" action={`/works/${type}/visibility`}>
				<input type="hidden" name="back" value={new URL(c.req.url).search} />
				<div class="card row choose">
					<label class="choice">
						<input type="checkbox" data-all /> Pick all {shown.length}
					</label>
					<strong>
						Let these be seen by <span data-count />
					</strong>
					{Object.entries(WHO).map(([value, label]) => (
						<button type="submit" name="visibility" value={value} class="quiet">
							{label}
						</button>
					))}
				</div>
				{shown.length === 0 && <p>Nothing matches.</p>}
				<div class="tiles">
					{shown.map((item) => (
						<div class="tile">
							<input
								type="checkbox"
								name="item"
								value={item.slug}
								aria-label={`Pick ${item.title}`}
							/>
							<a href={`/works/${type}/${item.slug}`}>
								<Cover src={coverOf(item.newest)} />
								<strong>{item.title}</strong>
								<small>
									{WHO[item.visibility]}
									{votesFor(item).length > 0 && ` · ${plural(votesFor(item).length, "answer")}`}
									{item.older.length > 0 && ` · ${item.older.length + 1} versions`}
								</small>
							</a>
						</div>
					))}
				</div>
			</form>
			{emails && readers > 0 && (
				<form method="post" action={`/works/${type}/announce`} class="card stack">
					<h2>Tell people there's something new</h2>
					<Preview mail={newsMail(about.title, about.description, url)} />
					<button type="submit">Email {plural(readers, "person", "people")}</button>
				</form>
			)}
			<script src="/admin.js" defer />
		</Admin>,
	);
});

admin.post("/works/:type/visibility", async (c) => {
	const type = c.req.param("type");
	const form = await c.req.formData();
	const visibility = String(form.get("visibility"));
	if (!isVisibility(visibility)) return c.text("Pick who can see it.", 400);
	const slugs = form.getAll("item").map(String);
	await c.env.DB.prepare(
		`UPDATE items SET visibility = ? WHERE type = ? AND slug IN (SELECT value FROM json_each(?))`,
	)
		.bind(visibility, type, JSON.stringify(slugs))
		.run();
	await dropAnnouncements(c.env.DB, type);
	const back = String(form.get("back") ?? "");
	return c.redirect(`/works/${type}${/^[?/]/.test(back) ? back : ""}`, 303);
});

admin.post("/works/:type/announce", async (c) => {
	const type = c.req.param("type");
	if (await isOn(c.env.DB, "emails")) await announce(c.env.DB, type);
	return c.redirect(`/works/${type}`, 303);
});

admin.post("/works/:type/send", async (c) => {
	await makeBatches(c.env.DB, c.req.param("type"));
	c.executionCtx.waitUntil(
		deliverBatches(c.env).catch((error: unknown) => {
			console.error("Batch delivery failed", error instanceof Error ? error.name : String(error));
		}),
	);
	return c.redirect("/", 303);
});

const VersionResult = ({
	item,
	version,
	votes,
}: {
	item: Item;
	version: Version;
	votes: Vote[];
}) => {
	const mine = votes.filter((vote) => vote.version_id === version.id);
	return (
		<div class="card result">
			<div class="media" data-media={JSON.stringify(mediaOf(version))} />
			<div class="stack">
				<h3>{versionName(item, version) || "What people say"}</h3>
				<small>
					Made {day(version.made)}
					{version.isHeld && " · Only you can see this version"}
				</small>
				{version.changed && (
					<p>
						Changed: {version.changed} Why: {version.why}
					</p>
				)}
				<div class="row">
					{version.options.map(({ value, label, tone }) => {
						const count = mine.filter((vote) => vote.value === value).length;
						return (
							<span class={`mark ${count ? tone : ""}`}>
								{label}: {count}
							</span>
						);
					})}
				</div>
				{mine.map((vote) => (
					<div class="stack said">
						<strong>
							{vote.is_owner ? "You" : (vote.name ?? "Someone")}
							{!vote.is_confirmed && " (not confirmed)"}
						</strong>
						<Said vote={vote} options={version.options} />
					</div>
				))}
			</div>
		</div>
	);
};

admin.get("/works/:type/:slug", async (c) => {
	const { type, slug } = c.req.param();
	const [[item], votes] = await Promise.all([
		itemsOf(c.env.DB, OWNER, type, slug),
		answersOn(c.env.DB, type),
	]);
	if (!item) return c.notFound();
	const url = `${c.env.SITE_URL}/${type}/${slug}`;
	const products = await catalogOf(c.env.DB);
	return c.html(
		<Admin title={item.title}>
			<p>
				<a href={`/works/${type}`}>Back to the list</a> · <a href={url}>{url}</a>
			</p>
			<Answer to={`/${type}/${slug}`} />
			{type === "merch" && (
				<section class="card stack">
					<h2>Product picks</h2>
					{votes
						.filter((v) => v.interest_item_id === item.id)
						.map((v) => (
							<p>
								<strong>{v.is_owner ? "You" : (v.name ?? "Someone")}</strong>:{" "}
								{(JSON.parse(v.picks) as string[]).map((k) => productName(k, products)).join(", ")}
								{!v.is_confirmed && " (not confirmed)"}
							</p>
						))}
				</section>
			)}
			{versionsOf(item).map((version) => (
				<VersionResult item={item} version={version} votes={votes} />
			))}
			<form method="post" action={`/works/${type}/visibility`} class="card stack">
				<input type="hidden" name="item" value={slug} />
				<input type="hidden" name="back" value={`/${slug}`} />
				<fieldset>
					<legend>Who can see it</legend>
					{Object.entries(WHO).map(([value, label]) => (
						<label class="choice">
							<input
								type="radio"
								name="visibility"
								value={value}
								checked={item.visibility === value}
							/>
							{label}
						</label>
					))}
				</fieldset>
				{item.older.length > 0 && (
					<small>This includes its {plural(item.older.length, "older version")}.</small>
				)}
				<button type="submit">Save</button>
			</form>
			{item.visibility !== "private" && versionsOf(item).some(({ isHeld }) => isHeld) && (
				<form method="post" action={`/works/${type}/${slug}/show`} class="card row">
					<p>People can't see the newest version yet.</p>
					<input type="hidden" name="upto" value={String(item.newest.number)} />
					<button type="submit">Let people see it</button>
				</form>
			)}
			{item.ownerNote && (
				<div class="card stack">
					<h2>Notes only you see</h2>
					<p>{item.ownerNote}</p>
				</div>
			)}
			<script type="module" src="/item.js" />
		</Admin>,
	);
});

/** Shows people the versions Rick was looking at, and none that came later. */
admin.post("/works/:type/:slug/show", async (c) => {
	const { type, slug } = c.req.param();
	const form = await c.req.formData();
	await c.env.DB.prepare(
		`UPDATE versions SET is_held = 0 WHERE number <= ?
		AND item_id = (SELECT id FROM items WHERE type = ? AND slug = ?)`,
	)
		.bind(Number(form.get("upto")), type, slug)
		.run();
	return c.redirect(form.get("back") === "/" ? "/" : `/works/${type}/${slug}`, 303);
});

const describe = (person: Person) =>
	[
		person.email ?? "No email address",
		person.email && !person.email_confirmed_at && "not confirmed",
		person.is_invited === 1 && "invited",
		person.updates_at && "gets update emails",
	]
		.filter(Boolean)
		.join(", ");

const PersonRow = ({ person, answers }: { person: Person; answers: number }) => (
	<form method="post" action={`/people/${person.id}`} class="card row">
		<span class="stack">
			<strong>{person.name}</strong>
			<small>
				{describe(person)} · {plural(answers, "answer")}
			</small>
		</span>
		{person.is_invited === 1 && (
			<button type="submit" name="do" value="uninvite" class="quiet">
				Take back the invitation
			</button>
		)}
		<button type="submit" name="do" value={person.is_trusted ? "untrust" : "trust"} class="quiet">
			{person.is_trusted ? "Stop trusting" : "Trust"}
		</button>
		<button type="submit" name="do" value={person.is_blocked ? "unblock" : "block"} class="quiet">
			{person.is_blocked ? "Unblock" : "Block"}
		</button>
		<a class="danger" href={`/people/${person.id}/delete`}>
			Delete
		</a>
	</form>
);

admin.get("/people", async (c) => {
	const { results } = await c.env.DB.prepare(
		`SELECT p.*, (SELECT COUNT(*) FROM feedback WHERE person_id = p.id) AS answers
		FROM people p WHERE is_owner = 0 ORDER BY is_trusted DESC, name`,
	).all<Person & { answers: number }>();
	const emails = await isOn(c.env.DB, "emails");
	const groups = Map.groupBy(results, (person) => person.is_trusted === 1);
	return c.html(
		<Admin title="People">
			<form method="post" action="/people/invite" class="card stack">
				<h2>Invite someone</h2>
				<p>
					You get a personal link to send yourself. It opens everything set to “{WHO.invited}”,
					without a password. Invite only {FOR_WHOM}.
				</p>
				<label class="stack">
					Name
					<input name="name" required maxlength={80} autocomplete="off" />
				</label>
				<label class="stack">
					Email address (optional)
					<input name="email" type="email" autocomplete="off" />
				</label>
				{emails && (
					<label class="choice">
						<input type="checkbox" name="send" />
						Email it too. Only tick this if they said you can
					</label>
				)}
				<button type="submit">Make the link</button>
			</form>
			<p>
				Poppy starts on a trusted person's feedback without waiting for you, once they have
				confirmed their address or opened a link you sent them.
			</p>
			<form method="post" action="/people" class="card stack">
				<h2>Trust someone new</h2>
				<label class="stack">
					Name
					<input name="name" required maxlength={80} autocomplete="off" />
				</label>
				<label class="stack">
					Email address
					<input name="email" type="email" required autocomplete="off" />
				</label>
				<button type="submit">Trust them</button>
			</form>
			<h2>Trusted</h2>
			{(groups.get(true) ?? []).map((person) => (
				<PersonRow person={person} answers={person.answers} />
			))}
			{!groups.has(true) && <p>Nobody yet.</p>}
			<h2>Everyone else</h2>
			{(groups.get(false) ?? []).map((person) => (
				<PersonRow person={person} answers={person.answers} />
			))}
			{!groups.has(false) && <p>Nobody yet.</p>}
		</Admin>,
	);
});

admin.post("/people", async (c) => {
	const form = await c.req.formData();
	const name = String(form.get("name") ?? "").trim();
	const email = String(form.get("email") ?? "")
		.trim()
		.toLowerCase();
	if (!name || !email) return c.text("Add a name and an email address.", 400);
	const person = await findOrAddPerson(c.env.DB, email, name);
	await c.env.DB.prepare("UPDATE people SET is_trusted = 1 WHERE id = ?").bind(person.id).run();
	return c.redirect("/people", 303);
});

admin.post("/people/invite", async (c) => {
	const { DB } = c.env;
	const form = await c.req.formData();
	const name = String(form.get("name") ?? "").trim();
	const email = String(form.get("email") ?? "")
		.trim()
		.toLowerCase();
	if (!name) return c.text("Add a name.", 400);
	const person = await findOrAddPerson(DB, email || null, name);
	await DB.prepare("UPDATE people SET is_invited = 1 WHERE id = ?").bind(person.id).run();
	const url = await makeLink(c.env, "invite", person.id, "/");
	const isRefused = email !== "" && (await refusesInvites(DB, email));
	const isSent = form.has("send") && email !== "" && !isRefused && (await isOn(DB, "emails"));
	if (isSent) await sendMail(c.env, { ...person, email }, inviteMail(url));
	const open = await DB.prepare(
		"SELECT 1 FROM items WHERE visibility <> 'private' LIMIT 1",
	).first();
	return c.html(
		<Admin title={`A link for ${name}`}>
			<div class="card stack">
				<label class="stack">
					Send this to {name}. It works for 60 days and is only for them.
					<input value={url} readonly data-copy />
				</label>
				<button type="button" data-copy-button>
					Copy
				</button>
				{isSent && <p>We emailed it to {email} too.</p>}
				{isRefused && (
					<p>
						They asked us to stop invitations. Don't send this link unless they specifically ask for
						another one.
					</p>
				)}
				{!open && (
					<p>
						They won't see anything yet. Everything is set to “{WHO.private}”.{" "}
						<a href="/works">Change that</a>
					</p>
				)}
			</div>
			<p>
				<a href="/people">Back to people</a>
			</p>
			<script src="/copy.js" defer />
		</Admin>,
	);
});

admin.get("/people/:id/delete", async (c) => {
	const person = await c.env.DB.prepare("SELECT * FROM people WHERE id = ? AND is_owner = 0")
		.bind(c.req.param("id"))
		.first<Person>();
	if (!person) return c.notFound();
	return c.html(
		<Admin title={`Delete ${person.name}?`}>
			<form method="post" action={`/people/${person.id}`} class="card stack">
				<p>This deletes their name, address and everything they sent. You can't undo it.</p>
				<div class="row">
					<button type="submit" name="do" value="delete" class="danger">
						Delete {person.name}
					</button>
					<a href="/people">Keep them</a>
				</div>
			</form>
		</Admin>,
	);
});

const CHANGES: Record<string, string> = {
	trust: "is_trusted = 1",
	untrust: "is_trusted = 0",
	uninvite: "is_invited = 0",
	block: "is_blocked = 1, is_trusted = 0, is_invited = 0, updates_at = NULL",
	unblock: "is_blocked = 0",
};

admin.post("/people/:id", async (c) => {
	const id = Number(c.req.param("id"));
	const action = String((await c.req.formData()).get("do"));
	const change = CHANGES[action];
	if (action === "delete") {
		await deletePerson(c.env.DB, id);
	} else if (change) {
		await c.env.DB.prepare(`UPDATE people SET ${change} WHERE id = ? AND is_owner = 0`)
			.bind(id)
			.run();
	}
	return c.redirect("/people", 303);
});

const Preview = ({ mail }: { mail: Mail }) => (
	<div class="mail stack">
		<strong>{mail.subject}</strong>
		<span>{mail.text}</span>
		<span>[{mail.button.label}]</span>
		<span>{mail.after}</span>
		{mail.canStop && <span>[{STOP}]</span>}
		<span>[What we do with your feedback]</span>
		<span>{COMPANY}</span>
	</div>
);

admin.get("/settings", async (c) => {
	const emails = await isOn(c.env.DB, "emails");
	const url = c.env.SITE_URL;
	return c.html(
		<Admin title="Emails">
			<form method="post" action="/settings" class="card stack">
				<p>
					{emails
						? "Emails are on. They come from feedback@two.gg."
						: "Emails are off. Nobody gets any email from this site. Turn them on when you're happy with the words below. That also opens the page about what we do with people's feedback."}
				</p>
				<button type="submit" name="emails" value={emails ? "off" : "on"}>
					{emails ? "Turn emails off" : "Turn emails on"}
				</button>
			</form>
			<h2>When someone sends feedback</h2>
			<Preview mail={confirmMail(url, true)} />
			<h2>When someone asks to sign in</h2>
			<Preview mail={signInMail(url)} />
			<h2>When you invite someone</h2>
			<Preview mail={inviteMail(url)} />
			<h2>When you tell people about something new</h2>
			<p>Only people who asked for these get them. Each one has a link that stops them.</p>
			<Preview
				mail={newsMail("Merch", "Shirts, hats, mugs, desk mats and more.", `${url}/merch`)}
			/>
		</Admin>,
	);
});

admin.post("/settings", async (c) => {
	const value = (await c.req.formData()).get("emails") === "on" ? "on" : "off";
	await c.env.DB.prepare(
		"INSERT INTO settings (key, value) VALUES ('emails', ?) ON CONFLICT DO UPDATE SET value = excluded.value",
	)
		.bind(value)
		.run();
	return c.redirect("/settings", 303);
});

admin.post("/review", async (c) => {
	const { DB } = c.env;
	const to = String((await c.req.formData()).get("to") ?? "");
	const owner =
		(await DB.prepare("SELECT id FROM people WHERE is_owner = 1").first<{
			id: number;
		}>()) ??
		(await DB.prepare(
			`INSERT INTO people (name, stop_token, is_owner, created_at, seen_at)
			VALUES ('Rick', ?1, 1, ?2, ?2) RETURNING id`,
		)
			.bind(newToken(), Date.now())
			.first<{ id: number }>());
	if (!owner) throw new Error("The owner was not saved");
	return c.redirect(
		await makeLink(c.env, "signin", owner.id, /^(\/[a-z0-9-]+){1,2}$/.test(to) ? to : "/"),
		303,
	);
});

admin.notFound((c) =>
	c.html(
		<Admin title="There's nothing here">
			<p>
				<a href="/">Back to the feedback</a>
			</p>
		</Admin>,
		404,
	),
);
