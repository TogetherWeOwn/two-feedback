import { type Context, Hono } from "hono";
import { csrf } from "hono/csrf";
import { catalogImage, catalogOf, publicCatalog } from "./catalog.ts";
import {
	answersOf,
	confirmFeedback,
	countAnswered,
	type Details,
	deletePerson,
	deleteSession,
	hasPairs,
	isMine,
	MINE,
	matchAnswers,
	REASONS,
	type Sender,
	Submission,
	saveAnswers,
	senderOf,
} from "./feedback.ts";
import { sendMedia } from "./files.ts";
import { interestsOf, matchInterests } from "./interest.ts";
import {
	coverOf,
	currentVersions,
	type Item,
	itemsOf,
	mayOpen,
	mediaOf,
	type TypeRow,
	typesOf,
	type Version,
	versionName,
	versionsOf,
} from "./items.ts";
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

type App = { Bindings: Env };
type C = Context<App>;

export const site = new Hono<App>();

// Mail apps press the stop link for people, from no website at all. Its token is the proof there.
site.use((c, next) =>
	c.req.path.startsWith("/stop/") ? next() : csrf({ origin: c.env.SITE_URL })(c, next),
);

const Nav = ({ types = [], here }: { types?: TypeRow[]; here?: string }) => (
	<>
		<a class="brand" href="/">
			TWO Feedback
		</a>
		<nav aria-label="Pages">
			{types.map(({ slug, title }) => (
				<a href={`/${slug}`} aria-current={slug === here ? "page" : undefined}>
					{title}
				</a>
			))}
			<a href="/you">Your feedback</a>
		</nav>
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

/** One picture for each type: the newest thing in it that this viewer may open. */
async function coversOf(c: C, viewer: Viewer) {
	const { results } = await c.env.DB.prepare(
		`SELECT type, slug FROM (
			SELECT i.type, i.slug, ROW_NUMBER() OVER (PARTITION BY i.type ORDER BY v.made DESC, i.title) AS nth
			FROM items i JOIN versions v ON v.item_id = i.id
			WHERE i.visibility IN (SELECT value FROM json_each(?)) AND i.kind <> 'Sketch'
		) WHERE nth = 1`,
	)
		.bind(mayOpen(viewer))
		.all<{ type: string; slug: string }>();
	const covers = await Promise.all(
		results.map(async ({ type, slug }) => {
			const [item] = await itemsOf(c.env.DB, viewer, type, slug);
			return [type, item ? coverOf(item.newest) : null] as const;
		}),
	);
	return new Map(covers);
}

/** The privacy page becomes public when Rick opens the first item or turns emails on, never before. */
async function showsPrivacy(db: D1Database, { session }: Viewer) {
	if (session) return true;
	const open = await db
		.prepare("SELECT 1 FROM items WHERE visibility <> 'private' LIMIT 1")
		.first();
	return open !== null || isOn(db, "emails");
}

site.get("/", async (c) => {
	const viewer = await viewerOf(c);
	const [types, counts, covers, emails, hasPrivacy] = await Promise.all([
		typesOf(c.env.DB, viewer),
		countAnswered(c.env.DB, viewer, mayOpen(viewer)),
		coversOf(c, viewer),
		isOn(c.env.DB, "emails"),
		showsPrivacy(c.env.DB, viewer),
	]);
	return c.html(
		<Page title="TWO Feedback" nav={<Nav types={types} />}>
			<h1>Tell us what's good.</h1>
			<p class="lead">
				We make shirts, art and games. Tap what you like, skip what you don't, and say why if you
				feel like it.
			</p>
			{types.length === 0 && (
				<>
					<p>Nothing is open to everyone right now.</p>
					<SignIn emails={emails} />
				</>
			)}
			<div class="types">
				{types.map(({ slug, title, description }) => {
					const { items = 0, answered = 0 } = counts.get(slug) ?? {};
					const cover = covers.get(slug);
					return (
						<a class="type" href={`/${slug}`}>
							{cover ? <img src={cover} alt="" /> : <span class="blank" aria-hidden="true" />}
							<span class="stack">
								<strong>{title}</strong>
								<span>{description}</span>
								<small>
									{answered === 0 && plural(items, "thing")}
									{answered > 0 && answered < items && `${items - answered} of ${items} left`}
									{answered > 0 && answered === items && `All ${items} answered`}
								</small>
								{answered > 0 && <progress max={items} value={answered} aria-hidden="true" />}
							</span>
						</a>
					);
				})}
			</div>
			{hasPrivacy && (
				<p>
					For {FOR_WHOM}. <a href="/privacy">What we do with your feedback</a>
				</p>
			)}
		</Page>,
	);
});

site.get("/privacy", async (c) => {
	if (!(await showsPrivacy(c.env.DB, await viewerOf(c)))) return c.notFound();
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
					When you sent them, whether Rick invited you, which emails you asked for, and any note
					Rick adds.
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
					Cloudflare hosts this site, sends its emails and checks for automated submissions. It
					processes your IP address and information about your browser to do this and to improve its
					checks. We also use your IP address to limit repeated requests. We don't store it in our
					feedback database.
				</li>
				<li>We don't sell any of this, and we don't show your feedback to other guests.</li>
			</ul>
			<h2>Emails</h2>
			<ul>
				<li>
					We may email you to confirm your address, to send a link you asked for, or because Rick
					invited you.
				</li>
				<li>We email you about new things only if you ask and confirm your address.</li>
				<li>
					Every invitation and every email about new things has a link that stops both. If you use
					it, we keep a coded copy of your address, even after you delete your feedback, only so we
					don't invite you again. We also keep that coded copy for 60 days after each of these
					emails, so the link still works if you delete your feedback first.
				</li>
			</ul>
			<h2>How long we keep it</h2>
			<ul>
				<li>
					If your email address is unconfirmed, we delete your name and address after 30 days
					without new feedback or an invitation. We keep your answers separately. This doesn't apply
					while you're invited or Rick trusts your feedback.
				</li>
				<li>
					We delete each answer two years after you last changed it. We delete your name and address
					two years after your last feedback or invitation.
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
					Until you send your first feedback, your answers stay in this browser. Once we recognize
					you, we save your answers automatically. We also save any unsent answers in this browser
					and try to send them when you return.
				</li>
				<li>
					We clear unsent answers the next time you open a feedback page after a week without
					changes to that page's answers.
				</li>
				<li>This browser remembers your sort order and whether you hide answered items.</li>
				<li>
					Anyone using this browser may see your answers. This tab also remembers the name and email
					address you entered until you close it.
				</li>
				<li>
					Using someone else's device? Press “Forget this browser” on{" "}
					<a href="/you">Your feedback</a> when you finish.
				</li>
			</ul>
			<h2>Your choices</h2>
			<ul>
				<li>
					Open <a href="/you">Your feedback</a> to delete what you sent or see your answers to items
					you can still open.
				</li>
				<li>
					To get a copy, correct something or delete something you can't reach, tell Rick or email{" "}
					<a href="mailto:legal@two.gg">legal@two.gg</a>.
				</li>
			</ul>
			<h2>Tracking</h2>
			<p>
				We don't track your activity across other websites. Cloudflare may process browser and
				connection information across sites that use its security checks.
			</p>
			<h2>Changes to this notice</h2>
			<p>
				When we make a significant change, we'll post the revised notice here and update its
				effective date.
			</p>
			<p>
				<small>Effective December 23, 2026.</small>
			</p>
		</Page>,
	);
});

site.get("/you", async (c) => {
	const viewer = await viewerOf(c);
	const { person } = viewer;
	const [emails, types, sent] = await Promise.all([
		isOn(c.env.DB, "emails"),
		typesOf(c.env.DB, viewer),
		c.env.DB.prepare(
			`SELECT t.slug, t.title, COUNT(*) AS answers, MIN(f.is_confirmed) AS is_confirmed
			FROM feedback f LEFT JOIN versions v ON v.id = f.version_id JOIN items i ON i.id = COALESCE(f.interest_item_id, v.item_id)
			JOIN types t ON t.slug = i.type WHERE ${MINE} GROUP BY t.slug ORDER BY t.position`,
		)
			.bind(...isMine(viewer))
			.all<{ slug: string; title: string; answers: number; is_confirmed: number }>(),
	]);
	const isConfirmed = Boolean(person?.email_confirmed_at);
	return c.html(
		<Page title="Your feedback" nav={<Nav types={types} />}>
			<h1>Your feedback</h1>
			{sent.results.length === 0 && <p>You haven't sent any feedback from this device.</p>}
			{sent.results.map((row) => (
				<p>
					{types.some(({ slug }) => slug === row.slug) ? (
						<a href={`/${row.slug}?show=done`}>{row.title}</a>
					) : (
						`${row.title} (not open to you right now)`
					)}
					, {plural(row.answers, "answer")}
					{!row.is_confirmed && ". Email not confirmed yet"}
				</p>
			))}
			{emails && isConfirmed && (
				<form method="post" action="/you/updates" class="card stack">
					<p>
						{person?.updates_at
							? "You get an email when there's something new."
							: "Want an email when there's something new?"}
					</p>
					<button type="submit" name="updates" value={person?.updates_at ? "off" : "on"}>
						{person?.updates_at ? "Stop these emails" : "Yes, email me"}
					</button>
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

site.post("/you/updates", async (c) => {
	const { person } = await viewerOf(c);
	const wants = (await c.req.parseBody()).updates === "on";
	if (person && !wants) await stopUpdates(c.env.DB, person.stop_token);
	if (person?.email_confirmed_at && wants) {
		await c.env.DB.prepare("UPDATE people SET updates_at = ? WHERE id = ?")
			.bind(Date.now(), person.id)
			.run();
	}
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
			<p>You won't get invitations or emails about new things.</p>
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
					? "You won't get any more invitations or emails about new things."
					: "We don't have your address anymore."}
			</p>
		</Page>,
	);
});

const isLimited = async (c: C, what: string) =>
	!(
		await c.env.SUBMITS.limit({
			key: `${what} ${c.req.header("cf-connecting-ip") ?? "unknown"}`,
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
	if (await isLimited(c, "sign-in"))
		return c.text("Too many tries. Wait a minute and try again.", 429);
	const form = await c.req.parseBody();
	const email = String(form.email ?? "")
		.trim()
		.toLowerCase();
	const person = await c.env.DB.prepare("SELECT * FROM people WHERE email = ? AND is_blocked = 0")
		.bind(email)
		.first<Person>();
	const sender = await senderOf(c.env.DB, await viewerOf(c));
	const send = async (known: Person & { email: string }) => {
		if (!(await isOn(c.env.DB, "emails")) || !(await mayMail(c.env.DB, known.id))) return;
		// Someone whose first email got lost also confirms what this device sent under that address.
		const isTheirs = sender?.isConfirmed === false && sender.person.id === known.id;
		const url = isTheirs
			? await makeLink(c.env, "confirm", known.id, "/", {
					session: sender.session,
					wantsUpdates: false,
				})
			: await makeLink(c.env, "signin", known.id, "/");
		await sendMail(c.env, known, signInMail(url));
	};
	if (person?.email) {
		c.executionCtx.waitUntil(
			send({ ...person, email: person.email }).catch((error: unknown) => {
				console.error("Sign-in email failed", error instanceof Error ? error.name : String(error));
			}),
		);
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
	session: string | null;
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
	const { DB } = c.env;
	if (link.kind !== "invite") {
		await DB.prepare("DELETE FROM links WHERE hash = ?").bind(link.hash).run();
		await DB.prepare("UPDATE people SET email_confirmed_at = ? WHERE id = ? AND email IS NOT NULL")
			.bind(Date.now(), link.person_id)
			.run();
	}
	if (link.kind === "confirm") await confirmFeedback(DB, link);
	const { session } = await viewerOf(c);
	await DB.prepare(
		`DELETE FROM sessions WHERE hash = ?1
		AND NOT EXISTS (SELECT 1 FROM feedback WHERE session = ?1 AND is_confirmed = 0)`,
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

const versionJson = (item: Item, version: Version) => ({
	id: version.id,
	ref: version.ref,
	name: versionName(item, version),
	productKind: version.productKind,
	isCurrent: currentVersions(item).includes(version),
	made: day(version.made),
	about: version.about,
	details: version.details,
	media: mediaOf(version),
	cover: coverOf(version),
	productPhoto: version.isProductPhoto,
	options: version.options,
	picks: version.picks,
	picksLabel: version.picksLabel,
	changed: version.changed,
	why: version.why,
	...(version.isHeld && { isHeld: true }),
});

/** A person can answer with one tap once we know them and they said this is for them. */
const isReady = ({ person }: Sender) => person.is_owner === 1 || person.agreed_at !== null;

site.get("/api/items/:type", async (c) => {
	const viewer = await viewerOf(c);
	const type = c.req.param("type");
	const { DB } = c.env;
	const [items, mine, sender, emails] = await Promise.all([
		itemsOf(DB, viewer, type),
		answersOf(DB, viewer, type),
		senderOf(DB, viewer),
		isOn(DB, "emails"),
	]);
	c.header("cache-control", "private, no-store");
	if (items.length === 0) return c.json({ error: "This page is private." }, 404);
	const { person } = viewer;
	return c.json({
		items: items.map((item) => ({
			id: item.slug,
			title: item.title,
			kind: item.kind,
			set: item.set,
			isOnSale: item.isOnSale,
			made: item.newest.made,
			// Only Rick sees who else can open an item, and what Rick said about it before.
			...(person?.is_owner && { visibility: item.visibility, said: item.ownerNote }),
			versions: versionsOf(item).map((version) => versionJson(item, version)),
		})),
		mine,
		interests: await interestsOf(DB, viewer, type),
		catalog: type === "merch" ? publicCatalog(await catalogOf(DB)) : [],
		reasons: REASONS,
		hasPairs: hasPairs(type),
		isReady: sender !== null && isReady(sender),
		me: person && {
			name: person.name,
			email: person.email ?? "",
			updates: person.updates_at !== null,
		},
		emails,
		dashboard: person?.is_owner ? c.env.ADMIN_URL : null,
		turnstile: person ? null : c.env.TURNSTILE_SITE_KEY,
	});
});

/** Asks someone to confirm an address, unless it was asked often enough today. */
async function askToConfirm(c: C, type: string, sender: Sender, wantsUpdates: boolean) {
	const { person, session } = sender;
	if (!person.email || !(await isOn(c.env.DB, "emails"))) return false;
	if (!(await mayMail(c.env.DB, person.id))) return false;
	const url = await makeLink(c.env, "confirm", person.id, `/${type}`, { session, wantsUpdates });
	const to = { ...person, email: person.email };
	return sendMail(c.env, to, confirmMail(url, wantsUpdates)).then(
		() => true,
		(error: unknown) => {
			console.error("The confirm email was not sent", String(error));
			return false;
		},
	);
}

/** Saves what someone we already know typed about themselves. */
async function updatePerson(db: D1Database, person: Person, given: Details) {
	const updates = given.updates && person.email_confirmed_at !== null;
	const saved = await db
		.prepare(
			`UPDATE people SET name = ?2, seen_at = ?3, agreed_at = ?3,
			updates_at = CASE WHEN ?4 THEN COALESCE(updates_at, ?3) ELSE updates_at END,
			email = CASE WHEN EXISTS (SELECT 1 FROM people WHERE email = ?5 AND id <> ?1) THEN email ELSE ?5 END
			WHERE id = ?1 RETURNING *`,
		)
		.bind(person.id, given.name, Date.now(), Number(updates), person.email ?? (given.email || null))
		.first<Person>();
	return saved ?? person;
}

/** Works out who is answering from what they typed. Returns the reason if they can't. */
async function introduce(c: C, viewer: Viewer, known: Sender | null, given: Details) {
	if (!given.mayTakePart) return `For now, this is for ${FOR_WHOM}.`;
	const { DB } = c.env;
	if (known?.isConfirmed) {
		return { ...known, person: await updatePerson(DB, known.person, given) };
	}
	if (!given.email) return "Add your email address.";
	if (!(await isHuman(c, given.turnstile))) {
		return "We couldn't check that you're a person. Try again.";
	}
	const person = await findOrAddPerson(DB, given.email, given.name);
	await DB.prepare("UPDATE people SET agreed_at = COALESCE(agreed_at, ?) WHERE id = ?")
		.bind(Date.now(), person.id)
		.run();
	const session = viewer.session ?? (await startSession(c, null));
	return { person, session, isConfirmed: false };
}

site.post("/api/feedback/:type", async (c) => {
	if (await isLimited(c, "feedback")) {
		return c.json({ error: "Too many answers at once. We'll try again in a minute." }, 429);
	}
	const { DB } = c.env;
	const type = c.req.param("type");
	const viewer = await viewerOf(c);
	const items = await itemsOf(DB, viewer, type);
	if (items.length === 0) return c.json({ error: "This page is private." }, 404);
	const given = Submission.safeParse(await c.req.json().catch(() => null));
	if (!given.success) return c.json({ error: "Check your name and email address." }, 400);
	const { answers: asked, interests, details } = given.data;
	const answers = matchAnswers(items, asked);
	const interest = matchInterests(
		items,
		interests,
		await catalogOf(DB),
		await interestsOf(DB, viewer, type),
	);
	if (!answers || !interest)
		return c.json({ error: "This page has changed. Reload it to go on." }, 409);

	const known = await senderOf(DB, viewer);
	if (!details && !(known && isReady(known))) {
		return c.json({ error: "Tell us who you are first.", needsDetails: true }, 403);
	}
	const sender = details ? await introduce(c, viewer, known, details) : known;
	if (!sender) return c.json({ error: "Tell us who you are first.", needsDetails: true }, 403);
	if (typeof sender === "string") return c.json({ error: sender }, 400);
	if (sender.person.is_blocked) {
		return c.json({ error: "We can't take feedback from you." }, 403);
	}
	await saveAnswers(DB, sender, [...answers, ...interest]);
	const wantsUpdates = Boolean(details?.updates) && sender.person.email_confirmed_at === null;
	const asks = details && (!sender.isConfirmed || wantsUpdates);
	const emailed = asks ? await askToConfirm(c, type, sender, wantsUpdates) : false;
	return c.json({ emailed });
});

site.get("/catalog-images/:key", (c) => catalogImage(c.env, c.req.param("key")));

site.get("/media/:version/:name", async (c) => sendMedia(c, await viewerOf(c)));

const Private = ({ emails }: { emails: boolean }) => (
	<Page title="This page is private" nav={<Nav />}>
		<h1>This page is private.</h1>
		<SignIn emails={emails} />
	</Page>
);

const APP_POLICY = [
	"default-src 'self'",
	"script-src 'self' https://challenges.cloudflare.com",
	"style-src 'self' 'unsafe-inline'",
	"frame-src 'self' https://challenges.cloudflare.com",
	"form-action 'self'",
	"base-uri 'none'",
	"frame-ancestors 'none'",
].join("; ");

/** One page holds every item of a type. An item's own address opens the same page on that item. */
async function showType(c: C) {
	const { type = "", slug } = c.req.param();
	const viewer = await viewerOf(c);
	const types = await typesOf(c.env.DB, viewer);
	const about = types.find((one) => one.slug === type);
	const [item] = slug ? await itemsOf(c.env.DB, viewer, type, slug) : [];
	if (!about || (slug && !item)) {
		return c.html(<Private emails={await isOn(c.env.DB, "emails")} />, 404);
	}
	c.header("content-security-policy", APP_POLICY);
	c.header("cache-control", "private, no-cache");
	return c.html(
		<Page
			title={`${item?.title ?? about.title} · TWO Feedback`}
			nav={<Nav types={types} here={type} />}
		>
			<h1>{about.title}</h1>
			<p class="lead">{about.description}</p>
			<div id="items" data-type={type} data-title={about.title}>
				<p role="status">Loading…</p>
			</div>
			<noscript>
				<p>Turn on JavaScript to see and answer these.</p>
			</noscript>
			<script type="module" src="/items.js" />
		</Page>,
	);
}

site.get("/:type/:slug?", showType);
// The first version of this site sent /merch to /merch/, and browsers remember that. Sending them back would loop.
site.get("/:type/", showType);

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
