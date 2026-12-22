import { type Context, Hono } from "hono";
import { csrf } from "hono/csrf";
import { hashOf, mediaPath, sendFile } from "./files.ts";
import { day, FOR_WHOM, Page, plural } from "./layout.tsx";
import { confirmMail, STOP, sendMail, signInMail } from "./mail.tsx";
import {
	DAY,
	endSession,
	findOrAddPerson,
	isOn,
	makeLink,
	type Person,
	refuseInvites,
	sha256,
	startSession,
	type Viewer,
	viewerOf,
} from "./people.ts";
import {
	answersOf,
	confirmResponses,
	deletePerson,
	deleteSession,
	readAnswers,
	Submission,
	saveResponse,
} from "./responses.ts";
import {
	type Design,
	designsOfRound,
	designsOfType,
	findRound,
	type RoundRow,
	roundsFor,
	typesBySlug,
	type Version,
	versionName,
} from "./rounds.ts";

type App = { Bindings: Env };
type C = Context<App>;

export const site = new Hono<App>();

// Mail apps press the stop link for people, from no website at all. Its token is the proof there.
site.use((c, next) =>
	c.req.path.startsWith("/stop/") ? next() : csrf({ origin: c.env.SITE_URL })(c, next),
);

const Nav = () => (
	<>
		<a class="brand" href="/">
			TWO Feedback
		</a>
		<a href="/you">Your feedback</a>
	</>
);

const SignIn = ({ emails }: { emails: boolean }) =>
	emails ? (
		<form method="post" action="/sign-in" class="card stack">
			<label for="email">Were you invited? We'll email you a link.</label>
			<input id="email" name="email" type="email" autocomplete="email" required />
			<button type="submit">Email me a link</button>
		</form>
	) : (
		<p>Were you invited? Open the link you were sent.</p>
	);

const thumb = (version: Version) =>
	version.image ? `/${version.round_slug}/${version.image}` : null;

const DesignLink = ({ type, design }: { type: string; design: Design }) => {
	const { current, older } = design;
	const image = thumb(current);
	return (
		<a class="tile" href={`/${type}/${current.round_slug}/#q=${current.key}`}>
			{image ? (
				<img src={`/${type}${image}`} alt="" loading="lazy" />
			) : (
				<span class="blank" aria-hidden="true" />
			)}
			<span>{current.label}</span>
			{older.length > 0 && <small>{plural(older.length + 1, "version")}</small>}
		</a>
	);
};

const RoundLink = ({ round, designs }: { round: RoundRow; designs: number }) => (
	<a class="round" href={`/${round.type}/${round.slug}/`}>
		<img src={`/${round.type}/${round.slug}/${round.cover}`} alt="" loading="lazy" />
		<span class="stack">
			<strong>{round.title}</strong>
			<span>{round.description}</span>
			<small>
				{day(round.made)} · {plural(designs, "design")}
				{round.visibility === "private" && " · Only you can see this"}
				{round.visibility === "invited" && " · Invited people only"}
				{!round.is_open && " · Closed"}
			</small>
		</span>
	</a>
);

site.get("/", async (c) => {
	const viewer = await viewerOf(c);
	const [rounds, types, emails] = await Promise.all([
		roundsFor(c.env.DB, viewer),
		typesBySlug(c.env.DB),
		isOn(c.env.DB, "emails"),
	]);
	const kinds = [...new Set(rounds.map((round) => round.type))];
	return c.html(
		<Page title="TWO Feedback" nav={<Nav />}>
			<h1>Tell us what's good.</h1>
			<p class="lead">
				We make shirts, art and games. Tap what you like, skip what you don't, and say why if you
				feel like it.
			</p>
			{kinds.length === 0 && (
				<>
					<p>Nothing is open to everyone right now.</p>
					<SignIn emails={emails} />
				</>
			)}
			<div class="rounds">
				{kinds.map((slug) => {
					const mine = rounds.filter((round) => round.type === slug);
					const [newest] = mine;
					return (
						<a class="round" href={`/${slug}/`}>
							{newest && (
								<img src={`/${slug}/${newest.slug}/${newest.cover}`} alt="" loading="lazy" />
							)}
							<span class="stack">
								<strong>{types.get(slug)?.title}</strong>
								<span>{types.get(slug)?.description}</span>
								{newest && <small>Newest {day(newest.made)}</small>}
							</span>
						</a>
					);
				})}
			</div>
			{(kinds.length > 0 || viewer.session) && (
				<p>
					For {FOR_WHOM}. <a href="/privacy">What we do with your feedback</a>
				</p>
			)}
		</Page>,
	);
});

// This page becomes public when Rick opens the first round or turns emails on, never before.
site.get("/privacy", async (c) => {
	const { session } = await viewerOf(c);
	const open = await c.env.DB.prepare(
		"SELECT 1 FROM rounds WHERE visibility <> 'private' LIMIT 1",
	).first();
	if (!session && !open && !(await isOn(c.env.DB, "emails"))) return c.notFound();
	return c.html(
		<Page title="What we do with your feedback" nav={<Nav />}>
			<h1>What we do with your feedback</h1>
			<p>
				TWO Gaming LLC runs TWO Feedback. For now, it's for {FOR_WHOM}. Please leave names, contact
				details, anything sensitive and anything about children out of your answers.
			</p>
			<h2>What we keep</h2>
			<ul>
				<li>
					Your name or nickname, your email address if you give it, your answers and your notes.
				</li>
				<li>
					When you sent them, which rounds you were invited to, which emails you asked for, and any
					note Rick adds.
				</li>
				<li>If Rick invited you, Rick gave us your name, and maybe your email address.</li>
			</ul>
			<h2>Who sees it</h2>
			<ul>
				<li>Rick reads it to decide what to make and what to change.</li>
				<li>
					Poppy, our AI helper, uses Claude from Anthropic to review your answers, your notes and
					Rick's comments. We leave out the name and email fields. We also try to remove names,
					email addresses, phone numbers and links from notes and comments. We can miss details that
					identify you.
				</li>
				<li>
					Anthropic keeps what Poppy reads for 30 days to five years, depending on our settings, and
					may use it to improve Claude. See{" "}
					<a href="https://www.anthropic.com/legal/privacy">Anthropic's privacy policy</a>.
				</li>
				<li>
					Cloudflare hosts this site, sends its emails and checks that you're a person. It sees your
					IP address to do that. We don't save your IP address.
				</li>
				<li>We don't sell any of this, and we don't show your feedback to other guests.</li>
			</ul>
			<h2>Emails</h2>
			<ul>
				<li>
					We may email you to confirm your address, to send a link you asked for, or because Rick
					invited you.
				</li>
				<li>We email you about new rounds only if you ask and confirm your address.</li>
				<li>
					Every invitation and new-round email has a link that stops both. If you use it, we keep a
					coded copy of your address, even after you delete your feedback, only so we don't invite
					you again. We also keep that coded copy for 60 days after each of these emails, so the
					link still works if you delete your feedback first.
				</li>
			</ul>
			<h2>How long we keep it</h2>
			<ul>
				<li>
					If you don't confirm your address, we delete your name and address 30 days after your last
					feedback and keep your answers without them. This doesn't apply if Rick invited you or
					chose to trust you.
				</li>
				<li>
					We delete your feedback two years after you sent it. We delete your name and address two
					years after your last feedback or invitation.
				</li>
				<li>
					Deleted information may remain recoverable in Cloudflare's database backups for up to 30
					days.
				</li>
				<li>
					Poppy's existing notes may still contain what you wrote, including personal details you
					included yourself, after you delete your feedback.
				</li>
			</ul>
			<h2>Your browser</h2>
			<ul>
				<li>
					A cookie remembers this browser for up to 180 days, so you can come back to your feedback.
				</li>
				<li>
					Answers you haven't sent stay in this browser. We clear them the next time you open a
					round, once you haven't changed any feedback of that type for a week. Anyone using this
					browser may see them. The name and address you typed stay until you close the tab.
				</li>
				<li>
					Using someone else's device? Press “Forget this browser” on{" "}
					<a href="/you">Your feedback</a> when you finish.
				</li>
			</ul>
			<h2>Your choices</h2>
			<ul>
				<li>
					You can see and delete what you sent on <a href="/you">Your feedback</a>.
				</li>
				<li>
					To get a copy, correct something or delete something you can't reach, tell Rick or email{" "}
					<a href="mailto:legal@two.gg">legal@two.gg</a>.
				</li>
			</ul>
			<p>
				<small>Last changed December 22, 2026.</small>
			</p>
		</Page>,
	);
});

site.get("/you", async (c) => {
	const viewer = await viewerOf(c);
	const { person, session } = viewer;
	const [emails, sent] = await Promise.all([
		isOn(c.env.DB, "emails"),
		c.env.DB.prepare(
			`SELECT r.is_confirmed, o.type, o.slug, o.title, COUNT(a.version_id) AS answers
			FROM responses r JOIN rounds o ON o.id = r.round_id LEFT JOIN answers a ON a.response_id = r.id
			WHERE (r.person_id = ? AND r.is_confirmed = 1) OR (r.session = ? AND r.is_confirmed = 0)
			GROUP BY r.id ORDER BY r.updated_at DESC`,
		)
			.bind(person?.id ?? 0, session)
			.all<{
				is_confirmed: number;
				type: string;
				slug: string;
				title: string;
				answers: number;
			}>(),
	]);
	return c.html(
		<Page title="Your feedback" nav={<Nav />}>
			<h1>Your feedback</h1>
			{sent.results.length === 0 && <p>You haven't sent any feedback from this device.</p>}
			{sent.results.map((row) => (
				<p>
					<a href={`/${row.type}/${row.slug}/`}>{row.title}</a>, {plural(row.answers, "answer")}
					{!row.is_confirmed && ". Email not confirmed yet"}
				</p>
			))}
			{person?.updates_at && (
				<form method="post" action="/you/stop" class="card stack">
					<p>You get an email when there is a new round.</p>
					<button type="submit">Stop these emails</button>
				</form>
			)}
			{(person || sent.results.length > 0) && (
				<form method="post" action="/you/delete" class="card stack">
					<p>
						{person
							? "This deletes your name, your address and everything you sent. You can't undo it. Poppy's existing notes may still contain what you wrote, including personal details you included yourself."
							: "This deletes what you sent from this browser before you confirmed your address. You can't undo it. Anything else you sent stays."}
					</p>
					<button type="submit" class="danger">
						Delete my feedback
					</button>
				</form>
			)}
			<form method="post" action="/you/forget" class="card stack">
				<p>
					On someone else's device? This clears your answers, name and address from this browser. We
					keep the feedback you sent, so delete it first if you want it gone.
				</p>
				<button type="submit">Forget this browser</button>
			</form>
			{!person && <SignIn emails={emails} />}
		</Page>,
	);
});

site.post("/you/stop", async (c) => {
	const { person } = await viewerOf(c);
	if (person) await stopUpdates(c.env.DB, person.stop_token);
	return c.redirect("/you", 303);
});

site.post("/you/delete", async (c) => {
	const { person, session } = await viewerOf(c);
	if (person) await deletePerson(c.env.DB, person.id);
	else if (session) await deleteSession(c.env.DB, session);
	await endSession(c, session);
	return c.html(
		<Page title="Deleted" nav={<Nav />}>
			<h1>Deleted.</h1>
			<p>This browser no longer has your answers either.</p>
			<script src="/forget.js" />
		</Page>,
	);
});

site.post("/you/forget", async (c) => {
	await endSession(c, (await viewerOf(c)).session);
	return c.html(
		<Page title="Forgotten" nav={<Nav />}>
			<h1>This browser forgot you.</h1>
			<p>We still have the feedback you sent.</p>
			<script src="/forget.js" />
		</Page>,
	);
});

/** Also keeps an older confirm link from turning the emails on again. */
const stopUpdates = (db: D1Database, token: string) =>
	db
		.prepare("UPDATE people SET updates_at = NULL, stopped_at = ? WHERE stop_token = ?")
		.bind(Date.now(), token)
		.run();

site.get("/stop/:token", (c) =>
	c.html(
		<Page title={STOP} nav={<Nav />}>
			<h1>{STOP}?</h1>
			<p>You won't get invitations or emails about new rounds.</p>
			<form method="post">
				<button type="submit">Stop them</button>
			</form>
		</Page>,
	),
);

site.post("/stop/:token", async (c) => {
	const token = c.req.param("token");
	await stopUpdates(c.env.DB, token);
	const isKnown = await refuseInvites(c.env.DB, token);
	return c.html(
		<Page title="Stopped" nav={<Nav />}>
			<h1>Done.</h1>
			<p>
				{isKnown
					? "You won't get any more invitations or emails about new rounds."
					: "We don't have your address anymore."}
			</p>
		</Page>,
	);
});

const isLimited = async (c: C) =>
	!(
		await c.env.SUBMITS.limit({
			key: c.req.header("cf-connecting-ip") ?? "unknown",
		})
	).success;

/** At most three emails a day to one address, whoever asks for them. */
async function mayMail(db: D1Database, personId: number) {
	const row = await db
		.prepare(
			"SELECT COUNT(*) AS n FROM links WHERE person_id = ? AND kind <> 'invite' AND created_at > ?",
		)
		.bind(personId, Date.now() - DAY)
		.first<{ n: number }>();
	return (row?.n ?? 0) < 3;
}

site.post("/sign-in", async (c) => {
	if (await isLimited(c)) return c.text("Too many tries. Wait a minute and try again.", 429);
	const form = await c.req.parseBody();
	const email = String(form.email ?? "")
		.trim()
		.toLowerCase();
	const person = await c.env.DB.prepare("SELECT * FROM people WHERE email = ? AND is_blocked = 0")
		.bind(email)
		.first<Person>();
	const send = async (known: Person & { email: string }) => {
		if (!(await isOn(c.env.DB, "emails")) || !(await mayMail(c.env.DB, known.id))) return;
		await sendMail(c.env, known, signInMail(await makeLink(c.env, "signin", known.id, "/")));
	};
	if (person?.email) {
		c.executionCtx.waitUntil(send({ ...person, email: person.email }));
	}
	return c.html(
		<Page title="Check your email" nav={<Nav />}>
			<h1>Check your email.</h1>
			<p>If we know that address, a link is on its way. It works once, for one hour.</p>
		</Page>,
	);
});

type Link = {
	hash: string;
	kind: "confirm" | "signin" | "invite";
	person_id: number;
	response_id: number | null;
	wants_updates: number;
	path: string;
	created_at: number;
};

const findLink = async (c: C, token: string) =>
	c.env.DB.prepare(
		`SELECT l.* FROM links l JOIN people p ON p.id = l.person_id
		WHERE l.hash = ? AND l.expires_at > ? AND p.is_blocked = 0`,
	)
		.bind(await sha256(token), Date.now())
		.first<Link>();

const OldLink = () => (
	<Page title="This link no longer works" nav={<Nav />}>
		<h1>This link no longer works.</h1>
		<p>It was used already or it's too old. Ask for a new one.</p>
	</Page>
);

// Mail and chat apps open links to preview them. Nothing happens until someone presses the button.
site.get("/in/:token", async (c) => {
	const link = await findLink(c, c.req.param("token"));
	if (!link) return c.html(<OldLink />, 404);
	const confirms = link.kind === "confirm";
	return c.html(
		<Page title="TWO Feedback" nav={<Nav />}>
			<h1>{confirms ? "One tap and you're done." : "Welcome."}</h1>
			<form method="post">
				<button type="submit">{confirms ? "Confirm my feedback" : "Take a look"}</button>
			</form>
			<p>
				For {FOR_WHOM}. <a href="/privacy">What we do with your feedback</a>
			</p>
		</Page>,
	);
});

site.post("/in/:token", async (c) => {
	const link = await findLink(c, c.req.param("token"));
	if (!link) return c.html(<OldLink />, 404);
	if (link.kind !== "invite") {
		await c.env.DB.prepare("DELETE FROM links WHERE hash = ?").bind(link.hash).run();
		await c.env.DB.prepare("UPDATE people SET email_confirmed_at = ? WHERE id = ?")
			.bind(Date.now(), link.person_id)
			.run();
	}
	if (link.response_id) {
		await confirmResponses(c.env.DB, { ...link, response_id: link.response_id });
	}
	const { session } = await viewerOf(c);
	await c.env.DB.prepare(
		`DELETE FROM sessions WHERE hash = ?1
		AND NOT EXISTS (SELECT 1 FROM responses WHERE session = ?1 AND is_confirmed = 0)`,
	)
		.bind(session)
		.run();
	await startSession(c, link.person_id);
	return c.redirect(link.path, 303);
});

async function isHuman(c: C, answer: string | undefined) {
	const form = new FormData();
	form.set("secret", c.env.TURNSTILE_SECRET);
	form.set("response", answer ?? "");
	const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
		method: "POST",
		body: form,
	});
	return (await response.json<{ success: boolean }>()).success;
}

function versionJson(round: RoundRow, design: Design, version: Version) {
	const isHere = version === design.current;
	const at = (which: string, path: string) =>
		isHere ? path : `~/${version.round_slug}/${version.key}/${which}`;
	return {
		ref: version.ref,
		name: versionName(version, design),
		label: version.label,
		made: day(version.made),
		changed: version.changed,
		why: version.why,
		options: version.options,
		picks: version.picks,
		image: version.image && at("image", version.image),
		media: version.media.map((item, index) => ({
			alt: item.alt,
			src: at(String(index), item.src),
			poster: item.poster && at(`${index}-poster`, item.poster),
			film: /\.(mp4|webm)$/.test(item.src),
		})),
		round: round.slug,
	};
}

site.get("/api/round/:type/:slug", async (c) => {
	const viewer = await viewerOf(c);
	const round = await findRound(c.env.DB, viewer, c.req.param("type"), c.req.param("slug"));
	if (!round) return c.json({ error: "This page is private." }, 404);
	const { here, moved } = await designsOfRound(c.env.DB, viewer, round);
	const [mine, emails] = await Promise.all([
		answersOf(c.env.DB, viewer, round, here),
		isOn(c.env.DB, "emails"),
	]);
	const { person } = viewer;
	c.header("cache-control", "private, no-store");
	return c.json({
		title: round.title,
		isOpen: round.is_open === 1,
		onlyYou: round.visibility === "private",
		designs: here.map((design) => ({
			id: design.current.key,
			versions: [design.current, ...design.older].map((version) =>
				versionJson(round, design, version),
			),
		})),
		moved: moved.map(({ version, to }) => ({
			id: version.key,
			label: to.label,
			url: `/${round.type}/${to.round_slug}/#q=${to.key}`,
		})),
		mine,
		me: person && {
			name: person.name,
			email: person.email ?? "",
			updates: person.updates_at !== null,
		},
		emails,
		forWhom: person?.is_owner ? null : FOR_WHOM,
		turnstile: person ? null : c.env.TURNSTILE_SITE_KEY,
	});
});

/** Asks someone to confirm an address, unless it was asked often enough today. */
async function askToConfirm(
	c: C,
	round: RoundRow,
	person: Person,
	responseId: number,
	wantsUpdates: boolean,
) {
	if (!person.email || !(await isOn(c.env.DB, "emails"))) return false;
	if (!(await mayMail(c.env.DB, person.id))) return false;
	const path = `/${round.type}/${round.slug}/`;
	const url = await makeLink(c.env, "confirm", person.id, path, { responseId, wantsUpdates });
	const to = { ...person, email: person.email };
	return sendMail(c.env, to, confirmMail(round.title, url, wantsUpdates)).then(
		() => true,
		(error: unknown) => {
			console.error("The confirm email was not sent", String(error));
			return false;
		},
	);
}

/** Saves what someone we already know typed about themselves. */
async function updatePerson(db: D1Database, person: Person, given: Submission) {
	const email = person.email ?? (given.email || null);
	const updates = given.updates && person.email_confirmed_at !== null;
	await db
		.prepare(
			`UPDATE people SET name = ?2, seen_at = ?3, updates_at = CASE WHEN ?4 THEN COALESCE(updates_at, ?3) END,
			stopped_at = CASE WHEN updates_at IS NOT NULL AND NOT ?4 THEN ?3 ELSE stopped_at END,
			email = CASE WHEN EXISTS (SELECT 1 FROM people WHERE email = ?5 AND id <> ?1) THEN email ELSE ?5 END
			WHERE id = ?1`,
		)
		.bind(person.id, given.name, Date.now(), Number(updates), email)
		.run();
	const saved = await db
		.prepare("SELECT * FROM people WHERE id = ?")
		.bind(person.id)
		.first<Person>();
	return saved ?? person;
}

async function whoSent(c: C, viewer: Viewer, given: Submission) {
	if (viewer.person && viewer.session) {
		return {
			person: await updatePerson(c.env.DB, viewer.person, given),
			session: viewer.session,
			isKnown: true,
		};
	}
	return {
		person: await findOrAddPerson(c.env.DB, given.email, given.name),
		session: viewer.session ?? (await startSession(c, null)),
		isKnown: false,
	};
}

site.post("/api/round/:type/:slug", async (c) => {
	if (await isLimited(c)) {
		return c.json({ error: "Too many tries. Wait a minute and try again." }, 429);
	}
	const viewer = await viewerOf(c);
	const round = await findRound(c.env.DB, viewer, c.req.param("type"), c.req.param("slug"));
	if (!round) return c.json({ error: "This page is private." }, 404);
	if (!round.is_open) return c.json({ error: "This round is closed." }, 409);
	const given = Submission.safeParse(await c.req.json().catch(() => null));
	if (!given.success) return c.json({ error: "Check your name and email address." }, 400);
	const { here } = await designsOfRound(c.env.DB, viewer, round);
	const answers = readAnswers(here, given.data.answers);
	if (!answers) {
		return c.json({ error: "This page has changed. Reload it and send again." }, 409);
	}
	if (answers.length === 0 && !given.data.note) {
		return c.json({ error: "Answer at least one first." }, 400);
	}
	if (!given.data.mayTakePart && !viewer.person?.is_owner) {
		return c.json({ error: `For now, this is for ${FOR_WHOM}.` }, 400);
	}
	if (!viewer.person) {
		if (!given.data.email) return c.json({ error: "Add your email address." }, 400);
		if (!(await isHuman(c, given.data.turnstile))) {
			return c.json({ error: "We couldn't check that you're a person. Try again." }, 403);
		}
	}
	const { person, session, isKnown } = await whoSent(c, viewer, given.data);
	if (person.is_blocked) return c.json({ error: "We can't take feedback from you." }, 403);
	const response = await saveResponse(
		c.env.DB,
		round,
		session,
		person,
		isKnown,
		given.data,
		answers,
	);
	const wantsUpdates = given.data.updates && person.email_confirmed_at === null;
	const asks = !isKnown || wantsUpdates;
	const emailed = asks && (await askToConfirm(c, round, person, response, wantsUpdates));
	return c.json({ emailed });
});

site.get("/:type/:slug/~/:old/:key/:which{image|[0-9](-poster)?}", async (c) => {
	const { type, slug, old, key, which } = c.req.param();
	const viewer = await viewerOf(c);
	const round = await findRound(c.env.DB, viewer, type, slug);
	if (!round) return c.notFound();
	const { here } = await designsOfRound(c.env.DB, viewer, round);
	const version = here
		.flatMap((design) => design.older)
		.find((older) => older.round_slug === old && older.key === key);
	const path = version && mediaPath(version, which);
	const hash = path && (await hashOf(c.env.DB, version.round_id, path));
	return hash ? sendFile(c, path, hash) : c.notFound();
});

const Private = ({ emails }: { emails: boolean }) => (
	<Page title="This page is private" nav={<Nav />}>
		<h1>This page is private.</h1>
		<SignIn emails={emails} />
	</Page>
);

site.get("/:type/:slug/:path{.*}", async (c) => {
	const { type, slug } = c.req.param();
	const path = c.req.param("path") || "index.html";
	const round = await findRound(c.env.DB, await viewerOf(c), type, slug);
	if (!round && path === "index.html") {
		return c.html(<Private emails={await isOn(c.env.DB, "emails")} />, 404);
	}
	const hash = round && (await hashOf(c.env.DB, round.id, path));
	return hash ? sendFile(c, path, hash) : c.notFound();
});

site.get("/:type/", async (c) => {
	const type = c.req.param("type");
	const viewer = await viewerOf(c);
	const [all, types, designs] = await Promise.all([
		roundsFor(c.env.DB, viewer),
		typesBySlug(c.env.DB),
		designsOfType(c.env.DB, viewer, type),
	]);
	const rounds = all.filter((round) => round.type === type);
	const about = types.get(type);
	if (!about || rounds.length === 0) {
		return c.html(<Private emails={await isOn(c.env.DB, "emails")} />, 404);
	}
	return c.html(
		<Page title={`${about.title} · TWO Feedback`} nav={<Nav />}>
			<h1>{about.title}</h1>
			<p class="lead">{about.description}</p>
			<div class="rounds">
				{rounds
					.map((round) => ({
						round,
						designs: designs.filter((design) => design.current.round_id === round.id).length,
					}))
					.filter(({ designs }) => designs > 0)
					.map((entry) => (
						<RoundLink {...entry} />
					))}
			</div>
			<h2>Everything, newest first</h2>
			<div class="tiles">
				{designs.map((design) => (
					<DesignLink type={type} design={design} />
				))}
			</div>
		</Page>,
	);
});

site.get("/:type", (c) => c.redirect(`/${c.req.param("type")}/`, 301));
site.get("/:type/:slug", (c) => c.redirect(`/${c.req.param("type")}/${c.req.param("slug")}/`, 301));

export const notFound = (c: C) =>
	c.html(
		<Page title="Not found" nav={<Nav />}>
			<h1>There's nothing here.</h1>
			<p>
				<a href="/">See what's open</a>
			</p>
		</Page>,
		404,
	);
