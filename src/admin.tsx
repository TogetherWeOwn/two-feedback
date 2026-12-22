import { type Context, Hono } from "hono";
import { csrf } from "hono/csrf";
import type { Child } from "hono/jsx";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { hashOf, sendFile } from "./files.ts";
import { COMPANY, day, FOR_WHOM, Page, plural, time } from "./layout.tsx";
import {
	confirmMail,
	inviteMail,
	type Mail,
	newRoundMail,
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
import { deletePerson, latestAnswers } from "./responses.ts";
import type { Option } from "./round.ts";
import {
	type Design,
	designsOfRound,
	OWNER,
	type RoundRow,
	type Version,
	versionName,
} from "./rounds.ts";
import { announce, countReaders, deliverBatches, makeBatches } from "./work.ts";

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
				<a href="/rounds">Rounds</a>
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

const picture = (version: { id: number; image: string | null }) =>
	version.image ? (
		<img src={`/picture/${version.id}`} alt="" loading="lazy" />
	) : (
		<span class="blank" aria-hidden="true" />
	);

admin.get("/picture/:id", async (c) => {
	const version = await c.env.DB.prepare("SELECT round_id, image FROM versions WHERE id = ?")
		.bind(c.req.param("id"))
		.first<{ round_id: number; image: string | null }>();
	const hash = version?.image && (await hashOf(c.env.DB, version.round_id, version.image));
	return hash ? sendFile(c, version.image ?? "", hash) : c.notFound();
});

type Waiting = {
	id: number;
	round_id: number;
	title: string;
	note: string;
	is_confirmed: number;
	updated_at: number;
	name: string | null;
	email: string | null;
	status: "waiting" | "approved";
};

type Given = {
	response_id: number;
	version_id: number;
	label: string;
	image: string | null;
	number: number;
	newest: number;
	options: string;
	value: string | null;
	picks: string;
	note: string;
};

const Answer = ({ given }: { given: Given }) => {
	const option = (JSON.parse(given.options) as Option[]).find((o) => o.value === given.value);
	const picks = JSON.parse(given.picks) as string[];
	return (
		<label class="answer">
			<input type="checkbox" name="keep" value={String(given.version_id)} checked />
			{picture({ id: given.version_id, image: given.image })}
			<span class="stack">
				<strong>{given.label}</strong>
				{given.number < given.newest && (
					<small>{given.number === 1 ? "First version" : `Version ${given.number}`}</small>
				)}
				{option && <span class={`mark ${option.tone}`}>{option.label}</span>}
				{picks.length > 0 && <span>Favorites: {picks.join(", ")}</span>}
				{given.note && <q>{given.note}</q>}
			</span>
		</label>
	);
};

const Response = ({ row, answers }: { row: Waiting; answers: Given[] }) => (
	<form method="post" action={`/responses/${row.id}`} class="card stack">
		<input type="hidden" name="read" value={String(row.updated_at)} />
		<h2>
			{row.name ?? "Someone"} on {row.title}
		</h2>
		<small>
			{time(row.updated_at)} · {row.email ?? "No email address"}
			{row.email && !row.is_confirmed && ", not confirmed"}
		</small>
		{row.note && <q>{row.note}</q>}
		{answers.length > 0 && (
			<details open={answers.length <= 6}>
				<summary>{plural(answers.length, "answer")}. Untick any you want to leave out</summary>
				<div class="answers">
					{answers.map((given) => (
						<Answer given={given} />
					))}
				</div>
			</details>
		)}
		<label class="stack">
			Your note to Poppy (optional)
			<textarea name="note" rows={2} maxlength={1000} />
		</label>
		<div class="row">
			<button type="submit" name="do" value="approve">
				Approve
			</button>
			{row.is_confirmed === 1 && (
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

type BatchRow = {
	id: string;
	title: string;
	people: number;
	created_at: number;
	delivered_at: number | null;
	started_at: number | null;
	done_at: number | null;
	summary: string | null;
	next_id: number | null;
	next_title: string | null;
};

function batchState(batch: BatchRow) {
	if (batch.done_at) return `Done ${time(batch.done_at)}`;
	if (batch.started_at) return `Poppy started ${time(batch.started_at)}`;
	if (batch.delivered_at) return `Sent to Poppy ${time(batch.delivered_at)}`;
	return "Waiting to reach Poppy";
}

const Batch = ({ batch }: { batch: BatchRow }) => (
	<div class="card stack">
		<strong>{batch.title}</strong>
		<small>
			{plural(batch.people, "person", "people")} · {batchState(batch)}
		</small>
		{batch.summary && <p>{batch.summary}</p>}
		{batch.next_id && (
			<p>
				New version: <a href={`/rounds/${batch.next_id}`}>{batch.next_title}</a>
			</p>
		)}
	</div>
);

admin.get("/", async (c) => {
	const { DB } = c.env;
	const [responses, answers, batches] = await DB.batch([
		DB.prepare(
			`SELECT r.*, o.title, p.name, p.email FROM responses r JOIN rounds o ON o.id = r.round_id
			LEFT JOIN people p ON p.id = r.person_id
			WHERE r.status = 'waiting' OR (r.status = 'approved' AND r.batch_id IS NULL)
			ORDER BY r.updated_at LIMIT 50`,
		),
		DB.prepare(
			`SELECT a.*, v.label, v.image, v.number, v.options,
				(SELECT MAX(number) FROM versions n WHERE n.design = v.design) AS newest
			FROM answers a JOIN versions v ON v.id = a.version_id JOIN responses r ON r.id = a.response_id
			WHERE r.status = 'waiting' ORDER BY v.round_id DESC, v.position`,
		),
		DB.prepare(
			`SELECT b.*, r.title, n.title AS next_title, n.id AS next_id,
				(SELECT COUNT(*) FROM responses WHERE batch_id = b.id) AS people
			FROM batches b JOIN rounds r ON r.id = b.round_id LEFT JOIN rounds n ON n.id = b.next_round_id
			ORDER BY b.done_at IS NOT NULL, b.created_at DESC LIMIT 20`,
		),
	]);
	const rows = rowsOf<Waiting>(responses);
	const waiting = rows.filter((row) => row.status === "waiting");
	const approved = Map.groupBy(
		rows.filter((row) => row.status === "approved"),
		(row) => row.round_id,
	);
	const given = Map.groupBy(rowsOf<Given>(answers), (row) => row.response_id);
	const sent = rowsOf<BatchRow>(batches);
	return c.html(
		<Admin title={waiting.length ? `${waiting.length} waiting for you` : "Nothing is waiting"}>
			{waiting.map((row) => (
				<Response row={row} answers={given.get(row.id) ?? []} />
			))}
			{approved.size > 0 && <h2>Approved</h2>}
			{[...approved].map(([roundId, list]) => (
				<form method="post" action={`/rounds/${roundId}/send`} class="card row">
					<p>
						<strong>{list[0]?.title}</strong>, {plural(list.length, "person", "people")}. Poppy gets
						this 10 minutes after your last approval, once any earlier batch for this round is done.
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

admin.post("/responses/:id", async (c) => {
	const { DB } = c.env;
	const id = Number(c.req.param("id"));
	const form = await c.req.formData();
	const action = form.get("do");
	const read = Number(form.get("read"));
	// Rick decides about what was on the page. A guest can send something else in the meantime.
	const same = "id = ? AND updated_at = ? AND status = 'waiting'";
	const keep = JSON.stringify(form.getAll("keep").map(Number));
	const writes =
		action === "dismiss"
			? []
			: [
					DB.prepare(
						`UPDATE answers SET is_left_out = version_id NOT IN (SELECT value FROM json_each(?))
						WHERE response_id = (SELECT id FROM responses WHERE ${same})`,
					).bind(keep, id, read),
				];
	if (action === "trust") {
		writes.push(
			DB.prepare(
				`UPDATE people SET is_trusted = 1 WHERE id =
				(SELECT person_id FROM responses WHERE ${same} AND is_confirmed = 1)`,
			).bind(id, read),
		);
	}
	const isDismissed = action === "dismiss";
	const results = await DB.batch([
		...writes,
		DB.prepare(
			`UPDATE responses SET status = ?, approved_at = ?, owner_note = ? WHERE ${same}`,
		).bind(
			isDismissed ? "dismissed" : "approved",
			isDismissed ? null : Date.now(),
			isDismissed ? "" : String(form.get("note") ?? "").trim(),
			id,
			read,
		),
	]);
	if (results.at(-1)?.meta.changes) return c.redirect("/", 303);
	return c.html(
		<Admin title="This feedback changed">
			<p>
				It was changed, deleted or already handled after you opened the page. We didn't save your
				choice.
			</p>
			<p>
				<a href="/">See what's waiting now</a>
			</p>
		</Admin>,
		409,
	);
});

const WHO = {
	private: "Only me",
	invited: "People I invite",
	public: "Anyone with the link",
};

const findAny = (db: D1Database, id: string) =>
	db.prepare("SELECT * FROM rounds WHERE id = ?").bind(id).first<RoundRow>();

admin.get("/rounds", async (c) => {
	const { results } = await c.env.DB.prepare(
		`SELECT r.*, t.title AS type_title,
			(SELECT COUNT(*) FROM responses WHERE round_id = r.id AND status <> 'dismissed') AS people
		FROM rounds r JOIN types t ON t.slug = r.type ORDER BY t.title, r.made DESC, r.id DESC`,
	).all<RoundRow & { type_title: string; people: number }>();
	return c.html(
		<Admin title="Rounds">
			{[...Map.groupBy(results, (round) => round.type_title)].map(([title, rounds]) => (
				<section>
					<h2>{title}</h2>
					<ul class="list">
						{rounds.map((round) => (
							<li>
								<a href={`/rounds/${round.id}`}>{round.title}</a>
								<small>
									{day(round.made)} · {WHO[round.visibility]}
									{!round.is_open && " · Closed"} · {plural(round.people, "person", "people")}{" "}
									answered
								</small>
							</li>
						))}
					</ul>
				</section>
			))}
		</Admin>,
	);
});

type Vote = {
	version_id: number;
	value: string | null;
	picks: string;
	note: string;
	name: string | null;
	is_confirmed: number;
};

const tally = (version: Version, votes: Vote[]) =>
	version.options.map((option) => ({
		...option,
		count: votes.filter((vote) => vote.version_id === version.id && vote.value === option.value)
			.length,
	}));

/** How many more people like a version than don't. */
const liking = (version: Version, votes: Vote[]) =>
	tally(version, votes).reduce(
		(sum, { tone, count }) => sum + (tone === "good" ? count : tone === "bad" ? -count : 0),
		0,
	);

const VersionResult = ({
	version,
	design,
	votes,
}: {
	version: Version;
	design: Design;
	votes: Vote[];
}) => {
	const mine = votes.filter((vote) => vote.version_id === version.id);
	const words = mine.filter((vote) => vote.note || vote.picks !== "[]");
	return (
		<div class="stack">
			{design.older.length > 0 && <strong>{versionName(version, design)}</strong>}
			{version.changed && (
				<small>
					Changed: {version.changed} Why: {version.why}
				</small>
			)}
			<div class="row">
				{tally(version, votes).map(({ label, tone, count }) => (
					<span class={`mark ${count ? tone : ""}`}>
						{label}: {count}
					</span>
				))}
			</div>
			{words.length > 0 && (
				<details>
					<summary>{plural(words.length, "comment")}</summary>
					{words.map((vote) => {
						const picks = JSON.parse(vote.picks) as string[];
						return (
							<p>
								<strong>{vote.name ?? "Someone"}</strong>
								{!vote.is_confirmed && " (not confirmed)"}: {vote.note}
								{picks.length > 0 && ` Favorites: ${picks.join(", ")}`}
							</p>
						);
					})}
				</details>
			)}
		</div>
	);
};

admin.get("/rounds/:id", async (c) => {
	const { DB, SITE_URL } = c.env;
	const round = await findAny(DB, c.req.param("id"));
	if (!round) return c.notFound();
	const [{ here, moved }, votes, invites, readers, emails] = await Promise.all([
		designsOfRound(DB, OWNER, round),
		DB.prepare(latestAnswers("approved", "waiting")).all<Vote>(),
		DB.prepare(
			`SELECT p.name, p.email FROM invites i JOIN people p ON p.id = i.person_id
			WHERE i.round_id = ? ORDER BY p.name`,
		)
			.bind(round.id)
			.all<{ name: string; email: string | null }>(),
		countReaders(DB, round.id),
		isOn(DB, "emails"),
	]);
	const url = `${SITE_URL}/${round.type}/${round.slug}/`;
	// A guest who can't open a newer round still finds its designs here, so those count too.
	const older = [
		...here.map((design) => design.current),
		...moved.map(({ version }) => version),
	].filter((version) => version.number > 1).length;
	const best = here.toSorted(
		(a, b) => liking(b.current, votes.results) - liking(a.current, votes.results),
	);
	return c.html(
		<Admin title={round.title}>
			<p>
				<a href={url}>{url}</a>
			</p>
			<form method="post" action={`/rounds/${round.id}`} class="card stack">
				<fieldset>
					<legend>Who can open it</legend>
					{Object.entries(WHO).map(([value, label]) => (
						<label class="choice">
							<input
								type="radio"
								name="visibility"
								value={value}
								checked={round.visibility === value}
							/>
							{label}
						</label>
					))}
				</fieldset>
				<label class="choice">
					<input type="checkbox" name="open" checked={round.is_open === 1} />
					People can send feedback
				</label>
				{older > 0 && (
					<small>
						People who can open this round also see the earlier versions of{" "}
						{plural(older, "design")}, even from a round set to “Only me”.
					</small>
				)}
				<small>
					Guests can also read <a href={`${SITE_URL}/privacy`}>what we do with their feedback</a>.
					It's hidden while every round is set to “Only me” and emails are off.
				</small>
				<button type="submit">Save</button>
			</form>
			<form method="post" action={`/rounds/${round.id}/invite`} class="card stack">
				<h2>Invite someone</h2>
				<p>
					You get a personal link to send yourself. It opens this round without a password. Invite
					only {FOR_WHOM}.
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
				{invites.results.length > 0 && (
					<p>
						Invited: {invites.results.map((person) => person.name).join(", ")}
						{round.visibility === "private" &&
							". They can't open it until you choose “People I invite”"}
					</p>
				)}
			</form>
			{emails && readers > 0 && (
				<form method="post" action={`/rounds/${round.id}/announce`} class="card stack">
					<h2>Tell people it's here</h2>
					<Preview mail={newRoundMail(round.title, round.description, url)} />
					<button type="submit">Email {plural(readers, "person", "people")}</button>
				</form>
			)}
			<h2>Answers, most liked first</h2>
			{best.map((design) => (
				<div class="card result">
					{picture(design.current)}
					<div class="stack">
						<h3>{design.current.label}</h3>
						{[design.current, ...design.older].map((version) => (
							<VersionResult version={version} design={design} votes={votes.results} />
						))}
					</div>
				</div>
			))}
			{moved.length > 0 && (
				<>
					<h2>Moved to a newer round</h2>
					<ul class="list">
						{moved.map(({ to }) => (
							<li>
								<a href={`/rounds/${to.round_id}`}>{to.label}</a>
								<small>{to.round_title}</small>
							</li>
						))}
					</ul>
				</>
			)}
		</Admin>,
	);
});

admin.post("/rounds/:id", async (c) => {
	const form = await c.req.formData();
	const visibility = String(form.get("visibility"));
	if (!Object.hasOwn(WHO, visibility)) return c.text("Pick who can open it.", 400);
	const { DB } = c.env;
	const id = c.req.param("id");
	const isOpen = form.has("open");
	const writes = [
		DB.prepare("UPDATE rounds SET visibility = ?, is_open = ? WHERE id = ?").bind(
			visibility,
			Number(isOpen),
			id,
		),
	];
	if (visibility === "private" || !isOpen) {
		// Emails that haven't gone out yet would lead to a page nobody can use.
		writes.push(
			DB.prepare("DELETE FROM announcements WHERE round_id = ? AND sent_at IS NULL").bind(id),
		);
	}
	await DB.batch(writes);
	return c.redirect(`/rounds/${id}`, 303);
});

admin.post("/rounds/:id/invite", async (c) => {
	const { DB, SITE_URL } = c.env;
	const round = await findAny(DB, c.req.param("id"));
	if (!round) return c.notFound();
	const form = await c.req.formData();
	const name = String(form.get("name") ?? "").trim();
	const email = String(form.get("email") ?? "")
		.trim()
		.toLowerCase();
	if (!name) return c.text("Add a name.", 400);
	const person = await findOrAddPerson(DB, email || null, name);
	await DB.prepare(
		"INSERT INTO invites (round_id, person_id, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING",
	)
		.bind(round.id, person.id, Date.now())
		.run();
	const url = await makeLink(c.env, "invite", person.id, `/${round.type}/${round.slug}/`);
	const isRefused = email !== "" && (await refusesInvites(DB, email));
	const isSent = form.has("send") && email !== "" && !isRefused && (await isOn(DB, "emails"));
	if (isSent) await sendMail(c.env, { ...person, email }, inviteMail(round.title, url));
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
				{round.visibility === "private" && (
					<p>
						It won't open yet. This round is set to “Only me”.{" "}
						<a href={`/rounds/${round.id}`}>Change that</a>
					</p>
				)}
			</div>
			<p>
				<a href={`/rounds/${round.id}`}>Back to {round.title}</a> · <a href={SITE_URL}>The site</a>
			</p>
			<script src="/copy.js" defer />
		</Admin>,
	);
});

admin.post("/rounds/:id/announce", async (c) => {
	const id = c.req.param("id");
	if (await isOn(c.env.DB, "emails")) await announce(c.env.DB, Number(id));
	return c.redirect(`/rounds/${id}`, 303);
});

admin.post("/rounds/:id/send", async (c) => {
	await makeBatches(c.env.DB, Number(c.req.param("id")));
	c.executionCtx.waitUntil(deliverBatches(c.env));
	return c.redirect("/", 303);
});

const describe = (person: Person) =>
	[
		person.email ?? "No email address",
		person.email && !person.email_confirmed_at && "not confirmed",
		person.updates_at && "gets update emails",
	]
		.filter(Boolean)
		.join(", ");

const PersonRow = ({ person, answers }: { person: Person; answers: number }) => (
	<form method="post" action={`/people/${person.id}`} class="card row">
		<span class="stack">
			<strong>{person.name}</strong>
			<small>
				{describe(person)} · {plural(answers, "round")} answered
			</small>
		</span>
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
		`SELECT p.*, (SELECT COUNT(*) FROM responses WHERE person_id = p.id) AS answers
		FROM people p WHERE is_owner = 0 ORDER BY is_trusted DESC, name`,
	).all<Person & { answers: number }>();
	const groups = Map.groupBy(results, (person) => person.is_trusted === 1);
	return c.html(
		<Admin title="People">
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
	block: "is_blocked = 1, is_trusted = 0, updates_at = NULL",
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
			<Preview mail={confirmMail("Designs for your home, your desk and you", url, true)} />
			<h2>When someone asks to sign in</h2>
			<Preview mail={signInMail(url)} />
			<h2>When you invite someone</h2>
			<Preview mail={inviteMail("Designs for your home, your desk and you", url)} />
			<h2>When you tell people about a new round</h2>
			<p>Only people who asked for these get them. Each one has a link that stops them.</p>
			<Preview
				mail={newRoundMail(
					"Designs for your home, your desk and you",
					"Shirts, hats, mugs and desk mats.",
					url,
				)}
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
	return c.redirect(await makeLink(c.env, "signin", owner.id, "/"), 303);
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
