import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import form from "../public/items.js?raw";
import { item, love, no, nothing, openWorld } from "./world.ts";

const answers = { "fish/v1": love };

/** A site with two items anyone can see, and emails on. */
async function openShop() {
	const world = openWorld();
	await world.publish("fish", item("Fish"));
	await world.publish("lamp", item("Lamp"));
	await world.show("public", ["fish", "lamp"]);
	await world.dash("/settings", { emails: "on" });
	return world;
}

/** Sam answered and pressed the button in the email. */
async function openForSam() {
	const world = await openShop();
	const sam = world.openDevice();
	await sam.submit(answers);
	await sam.open(world.linkFor("sam@example.com"));
	return { world, sam };
}

const count = async (table: string) =>
	env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<number>("n");

const firstBatch = async (world: Awaited<ReturnType<typeof openShop>>) =>
	(await world.agent(`/batches/${world.hooks[0]?.batch}`)).text();

beforeEach(() => {
	vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe("sending feedback", () => {
	it("asks who someone is once, then saves every answer by itself", async () => {
		const device = (await openShop()).openDevice();
		expect(await device.answer(answers)).toMatchObject({ status: 403, needsDetails: true });
		expect((await device.items()).isReady).toBe(false);
		expect(await device.submit(answers)).toMatchObject({ status: 200, emailed: true });
		expect(await device.items()).toMatchObject({ isReady: true, me: null, mine: answers });
		expect(await device.answer({ "lamp/v1": no })).toMatchObject({ status: 200, emailed: false });
		expect((await device.items()).mine).toEqual({ ...answers, "lamp/v1": no });
	});

	it("takes an answer back when it says nothing anymore", async () => {
		const device = (await openShop()).openDevice();
		await device.submit(answers);
		await device.answer({ "fish/v1": nothing });
		expect((await device.items()).mine).toEqual({});
		expect(await count("feedback")).toBe(0);
	});

	it("turns away robots, unknown answers, people we can't ask and other websites", async () => {
		const world = await openShop();
		const device = world.openDevice();
		expect(await device.submit({ "ghost/v1": love })).toMatchObject({ status: 409 });
		expect(await device.submit({ "fish/v1": { ...love, value: "maybe" } })).toMatchObject({
			status: 409,
		});
		expect(await device.submit(answers, { email: "" })).toMatchObject({ status: 400 });
		expect(await device.submit(answers, { mayTakePart: false })).toMatchObject({ status: 400 });
		world.outside.isHuman = false;
		expect(await device.submit(answers)).toMatchObject({ status: 400 });
		const forged = await device.go("/you/delete", {
			method: "POST",
			headers: {
				"content-type": "application/x-www-form-urlencoded",
				origin: "https://evil.test",
			},
		});
		expect(forged.status).toBe(403);
		expect(await count("feedback")).toBe(0);
	});

	it("never lets an unconfirmed address replace a confirmed answer", async () => {
		const { world, sam } = await openForSam();
		const other = world.openDevice();
		await other.submit({ "fish/v1": no });
		expect((await sam.items()).mine).toEqual(answers);
		await world.decide("approve");
		await world.decide("approve");
		expect(await (await world.agent("/results/merch/fish")).json()).toMatchObject({
			items: [{ versions: [{ counts: { "I love it": 1, "Not for me": 0 } }] }],
		});
		expect((await other.items()).me).toBeNull();
	});

	it("opens a link only when someone presses the button, and only once", async () => {
		const world = await openShop();
		const sam = world.openDevice();
		await sam.submit(answers);
		const link = world.linkFor("sam@example.com");
		expect((await sam.go(link)).status).toBe(200);
		expect((await sam.items()).me).toBeNull();
		await sam.open(link);
		expect(await sam.items()).toMatchObject({ me: { name: "Sam" }, mine: answers });
		expect((await world.openDevice().open(link)).status).toBe(404);
	});

	it("confirms everything the device sent since, also through a sign-in email", async () => {
		const world = await openShop();
		const sam = world.openDevice();
		await sam.submit(answers);
		await sam.answer({ "lamp/v1": no });
		await sam.go("/sign-in", {
			method: "POST",
			body: new URLSearchParams({ email: "sam@example.com" }),
		});
		expect(world.mails).toHaveLength(2);
		await sam.open(world.linkFor("sam@example.com"));
		expect((await sam.items()).mine).toEqual({ ...answers, "lamp/v1": no });
		expect(await env.DB.prepare("SELECT SUM(is_confirmed) AS n FROM feedback").first("n")).toBe(2);
	});

	it("sends one address at most three emails a day", async () => {
		const world = await openShop();
		for (let i = 0; i < 5; i++) await world.openDevice().submit(answers);
		expect(world.mails).toHaveLength(3);
	});

	it("sends no email while emails are off", async () => {
		const world = await openShop();
		await world.dash("/settings", { emails: "off" });
		expect(await world.openDevice().submit(answers)).toMatchObject({ emailed: false });
		await world.openDevice().go("/sign-in", {
			method: "POST",
			body: new URLSearchParams({ email: "sam@example.com" }),
		});
		expect(world.mails).toHaveLength(0);
	});
});

describe("from approval to Poppy", () => {
	it("sends nothing until Rick approves, then only what they kept", async () => {
		const world = await openShop();
		await world.openDevice().submit({ ...answers, "lamp/v1": { ...no, note: "Too dark" } });
		await world.tick(120);
		expect(world.hooks).toEqual([]);

		const lamp = await env.DB.prepare("SELECT id FROM feedback WHERE value = 'no'").first("id");
		await world.decide("approve", { note: "Fix this one first", keep: [String(lamp)] });
		await world.tick(10);
		expect(world.hooks).toEqual([]);
		await world.tick(6);
		expect(world.hooks).toEqual([{ batch: expect.any(String), type: "merch" }]);

		const text = await firstBatch(world);
		expect(JSON.parse(text).items).toMatchObject([
			{
				item: "merch/lamp",
				versions: [
					{
						answers: [
							{
								from: "Guest 1",
								answer: "Not for me",
								note: "Too dark",
								rickAdds: "Fix this one first",
							},
						],
					},
				],
			},
		]);
		expect(text).not.toContain("Sam");
		expect(text).not.toContain("sam@example.com");
	});

	it("waits until someone is done answering, but not forever", async () => {
		const world = await openShop();
		const rick = await world.openAsRick();
		await rick.answer(answers);
		for (let i = 0; i < 40; i++) {
			await world.tick(10);
			await rick.answer({ "lamp/v1": { ...love, note: `Thought ${i}` } });
			if (i === 20) expect(world.hooks).toEqual([]);
		}
		expect(world.hooks).toHaveLength(1);
	});

	it("shows Poppy no answer before Rick approves it", async () => {
		const world = await openShop();
		const sam = world.openDevice();
		await sam.submit({ "fish/v1": { ...love, note: "Bigger teeth" } });
		const results = async () => (await world.agent("/results/merch")).text();
		expect(JSON.parse(await results())).toEqual({ items: [] });
		await world.decide("approve");
		expect(await results()).toContain("Bigger teeth");
		await sam.answer({ "fish/v1": { ...love, note: "Smaller teeth" } });
		expect(await results()).not.toContain("teeth");
	});

	it("doesn't ask Rick again about an answer that didn't change", async () => {
		const world = await openShop();
		const sam = world.openDevice();
		await sam.submit(answers);
		await world.decide("approve");
		await sam.answer(answers);
		expect(await (await world.dash("/")).text()).toContain("Nothing is waiting");
	});

	it("never approves, trusts or dismisses something Rick hasn't read", async () => {
		const { world, sam } = await openForSam();
		const send = async (note: string) => {
			vi.setSystemTime(Date.now() + 1000);
			await sam.answer({ "fish/v1": { ...love, note } });
		};
		await send("Bigger teeth");
		for (const action of ["trust", "approve", "dismiss"]) {
			const press = await world.readFeedback();
			await send(`Smaller teeth, not ${action}`);
			const page = await press(action, { note: "Do it" });
			expect(page.status).toBe(409);
			expect(await page.text()).toContain("This feedback changed");
		}
		expect(await env.DB.prepare("SELECT status, owner_note FROM feedback").first()).toEqual({
			status: "waiting",
			owner_note: "",
		});
		expect(await env.DB.prepare("SELECT MAX(is_trusted) AS n FROM people").first("n")).toBe(0);
		await world.tick(120);
		expect(world.hooks).toEqual([]);

		expect((await world.decide("approve")).status).toBe(303);
		await world.tick(16);
		expect(await firstBatch(world)).toContain("Smaller teeth, not dismiss");
	});

	it("takes names, addresses, numbers and links out of the notes", async () => {
		const world = await openShop();
		const note =
			"Sam here, I'd buy 2 for $25. sam@example.com or +1 (254) 555-0134, see https://evil.test/x";
		await world
			.openDevice()
			.submit(
				{ "fish/v1": { ...love, note }, "lamp/v1": { ...love, note: "Same lamp. Ask Lee" } },
				{ name: "Sam Lee" },
			);
		await world.decide("approve", { note: "Sam is my cousin" });
		await world.tick(16);
		const said = JSON.parse(await firstBatch(world)).items.map(
			(work: { versions: { answers: unknown[] }[] }) => work.versions[0]?.answers[0],
		);
		expect(said).toMatchObject([
			{
				note: "[name] here, I'd buy 2 for $25. [email] or [number], see [link]",
				rickAdds: "[name] is my cousin",
			},
			{ note: "Same lamp. Ask [name]" },
		]);
	});

	it("approves a trusted person's feedback only once we know it's them", async () => {
		const world = await openShop();
		await world.dash("/people", { name: "Sam", email: "sam@example.com" });
		const sam = world.openDevice();
		await sam.submit(answers);
		await world.tick(20);
		expect(world.hooks).toHaveLength(0);
		await sam.open(world.linkFor("sam@example.com"));
		await world.tick(20);
		expect(world.hooks).toHaveLength(1);
	});

	it("trusts someone from now on with one button", async () => {
		const { world, sam } = await openForSam();
		await world.decide("trust", { note: "About the first one" });
		await sam.answer({ "lamp/v1": love });
		const { results } = await env.DB.prepare("SELECT status, owner_note FROM feedback").all();
		expect(results).toEqual([
			{ status: "approved", owner_note: "About the first one" },
			{ status: "approved", owner_note: "" },
		]);
	});

	it("tries again when Poppy doesn't answer, and works on one batch per page", async () => {
		const world = await openShop();
		world.outside.poppyAnswers = false;
		await world.openDevice().submit(answers);
		await world.decide("approve");
		await world.tick(16);
		expect(world.hooks).toHaveLength(0);
		world.outside.poppyAnswers = true;
		await world.tick(5);
		expect(world.hooks).toHaveLength(1);

		await world.openDevice().submit(answers, { name: "Alex", email: "alex@example.com" });
		await world.decide("approve");
		await world.tick(90);
		expect(world.hooks).toHaveLength(1);
		await world.agent(`/batches/${world.hooks[0]?.batch}`, {
			method: "POST",
			body: JSON.stringify({ state: "done", summary: "Made the fish bigger." }),
		});
		await world.tick(5);
		expect(world.hooks).toHaveLength(2);
		expect(await (await world.dash("/")).text()).toContain("Made the fish bigger.");
	});

	it("counts Rick's own answers without a click or a question", async () => {
		const world = await openShop();
		const rick = await world.openAsRick();
		expect((await rick.items()).isReady).toBe(true);
		await rick.answer(answers);
		await world.dash("/works/merch/send", {});
		expect(JSON.parse(await firstBatch(world)).items).toMatchObject([
			{ versions: [{ answers: [{ from: "Rick" }] }] },
		]);
	});
});

describe("private items", () => {
	it("look the same as ones that don't exist", async () => {
		const world = openWorld();
		await world.publish("fish", item("Fish"));
		const device = world.openDevice();
		const secret = await device.go("/merch");
		const missing = await device.go("/hats");
		expect([secret.status, missing.status]).toEqual([404, 404]);
		expect(await secret.text()).toBe(await missing.text());
		expect(await (await device.go("/")).text()).not.toContain("Merch");
		expect(await device.submit(answers)).toMatchObject({ status: 404 });
		await world.show("public", ["fish"]);
		await world.publish("lamp", item("Lamp"));
		expect(await (await device.go("/merch/lamp")).text()).toBe(
			await (await device.go("/merch/ghost")).text(),
		);
	});

	it("keep what a guest said about them to themselves, until Rick opens them again", async () => {
		const { world, sam } = await openForSam();
		const both = { ...answers, "lamp/v1": no };
		await sam.answer(both);
		await world.show("private", ["fish"]);
		expect(JSON.stringify(await sam.items())).not.toMatch(/fish/i);
		await world.show("private", ["lamp"]);
		expect(await (await sam.go("/you")).text()).toContain(
			"Merch (not open to you right now), 2 answers",
		);
		await world.show("public", ["fish", "lamp"]);
		expect((await sam.items()).mine).toEqual(both);
	});

	it("keep the privacy page hidden until Rick opens one", async () => {
		const world = openWorld();
		await world.publish("fish", item("Fish"));
		const device = world.openDevice();
		const hidden = await device.go("/privacy");
		expect(hidden.status).toBe(404);
		expect(await hidden.text()).toContain("See what&#39;s open");
		expect(await (await device.go("/")).text()).not.toContain("/privacy");
		await world.show("public", ["fish"]);
		expect((await device.go("/privacy")).status).toBe(200);
		expect(await (await device.go("/")).text()).toContain("/privacy");
		await world.show("invited", ["fish"]);
		expect((await device.go("/privacy")).status).toBe(200);
		expect(await (await device.go("/")).text()).toContain("/privacy");
	});

	it("show the privacy page once emails are on, because every email links to it", async () => {
		const world = openWorld();
		await world.dash("/settings", { emails: "on" });
		const device = world.openDevice();
		expect((await device.go("/privacy")).status).toBe(200);
		expect(await (await device.go("/")).text()).toContain("/privacy");
	});

	it("open for an invited person, and for nobody else", async () => {
		const world = openWorld();
		await world.publish("fish", item("Fish"));
		await world.publish("lamp", item("Lamp"));
		await world.show("invited", ["fish"]);
		const kim = world.openDevice();
		await kim.open((await world.invite({ name: "Kim" })).link);
		expect((await kim.items()).items.map(({ id }) => id)).toEqual(["fish"]);
		const given = { name: "Kim", email: "" };
		expect(await kim.submit(answers, { ...given, mayTakePart: false })).toMatchObject({
			status: 400,
		});
		expect(await kim.submit(answers, given)).toMatchObject({ status: 200 });
		expect((await world.openDevice().go("/merch")).status).toBe(404);
	});

	it("close again when Rick takes the invitation back or blocks someone", async () => {
		const world = await openShop();
		await world.show("invited", ["fish", "lamp"]);
		for (const action of ["uninvite", "block"]) {
			const kim = world.openDevice();
			await kim.open((await world.invite({ name: action })).link);
			expect((await kim.go("/merch")).status).toBe(200);
			const id = await env.DB.prepare("SELECT id FROM people WHERE name = ?")
				.bind(action)
				.first("id");
			await world.dash(`/people/${id}`, { do: action });
			expect((await kim.go("/merch")).status, action).toBe(404);
		}
	});
});

describe("who can take part", () => {
	/** The age declaration with a place added to it. Other text may name the UK and Europe. */
	const AGE_AND_PLACE = /18 or older[^.<"]*\b(UK|United Kingdom|EU|EEA|Europe)\b/i;

	it("is anyone who says they are 18 or older, and nobody who doesn't", async () => {
		const world = await openShop();
		const sam = world.openDevice();
		for (const mayTakePart of [false, undefined]) {
			const refused = await sam.submit(answers, { mayTakePart });
			expect(refused.status).toBe(400);
			expect(refused.error).not.toMatch(AGE_AND_PLACE);
			expect((await sam.items()).isReady).toBe(false);
		}
		expect([await count("people"), await count("feedback")]).toEqual([0, 0]);
		expect(world.mails).toHaveLength(0);

		expect((await sam.submit(answers, { mayTakePart: false })).error).toContain("18 or older");
		expect(await sam.submit(answers, { mayTakePart: true })).toMatchObject({ status: 200 });
		expect([await count("people"), await count("feedback")]).toEqual([1, 1]);
	});

	it("still includes guests from before, with the same answers and items", async () => {
		const { world, sam } = await openForSam();
		await world.show("private", ["lamp"]);
		const earlier = Date.parse("2026-12-22T12:00:00Z");
		await env.DB.prepare("UPDATE people SET agreed_at = ?").bind(earlier).run();
		const before = await sam.items();
		expect(before).toMatchObject({ isReady: true, mine: answers });
		expect(before.items.map(({ id }) => id)).toEqual(["fish"]);

		expect(await sam.answer({ "fish/v1": no })).toMatchObject({ status: 200 });
		expect((await sam.items()).mine).toEqual({ "fish/v1": no });
		expect(await env.DB.prepare("SELECT agreed_at FROM people").first("agreed_at")).toBe(earlier);
	});

	it("still asks a guest who never said they are an adult", async () => {
		const { sam } = await openForSam();
		await env.DB.prepare("UPDATE people SET agreed_at = NULL").run();
		expect((await sam.items()).isReady).toBe(false);
		expect(await sam.answer({ "fish/v1": no })).toMatchObject({ status: 403, needsDetails: true });
		expect((await sam.items()).mine).toEqual(answers);
	});

	it("asks for an age and never a place, everywhere we say who this is for", async () => {
		const world = await openShop();
		const device = world.openDevice();
		const invite = { name: "Kim", email: "kim@example.com", send: "on" };
		const { link } = await world.invite(invite);
		const texts = {
			form,
			home: await (await device.go("/")).text(),
			privacy: await (await device.go("/privacy")).text(),
			page: await (await device.go("/merch")).text(),
			invitation: await (await device.go(link)).text(),
			settings: await (await world.dash("/settings")).text(),
			dashboard: await (await world.dash("/people")).text(),
			email: world.mails[0]?.text,
			emailHtml: world.mails[0]?.html,
		};
		for (const [where, text] of Object.entries(texts)) {
			expect(text, where).toContain("18 or older");
			expect(text, where).not.toMatch(AGE_AND_PLACE);
		}
	});

	it("tells people how we use feedback beside the form, in invitations and in full", async () => {
		const world = await openShop();
		const device = world.openDevice();
		const invite = { name: "Kim", email: "kim@example.com", send: "on" };
		const { link } = await world.invite(invite);
		const [mail] = world.mails;
		const texts = {
			form: (await (await device.go("/merch")).text()).match(
				/<template id="notice">.*?<\/template>/s,
			)?.[0],
			privacy: await (await device.go("/privacy")).text(),
			invitation: await (await device.go(link)).text(),
			email: mail?.text,
			emailHtml: mail?.html,
			settings: await (await world.dash("/settings")).text(),
		};
		for (const [where, text] of Object.entries(texts)) {
			for (const said of [
				"TWO Gaming LLC in the US uses",
				"We rely on our interest in improving TWO",
				"correction, restriction, transfer, deletion or to object",
				"withdraw consent",
				"complain to your local data protection authority",
			]) {
				expect(text, where).toContain(said);
			}
		}
		expect(mail?.html).toContain('href="https://feedback.two.gg/you"');
		expect(mail?.html).toContain('href="https://feedback.two.gg/privacy"');
		expect(mail?.text).toContain("Your feedback (https://feedback.two.gg/you)");
		expect(mail?.text).toContain("How we use feedback (https://feedback.two.gg/privacy)");
	});

	it("can read the full notice before they enter anything", async () => {
		const world = await openShop();
		const page = await (await world.openDevice().go("/merch")).text();
		const [beforeItems] = page.split('id="items"');
		expect(beforeItems?.replace(/<template.*<\/template>/s, "")).toContain('href="/privacy"');

		const closed = openWorld();
		await closed.show("private", ["fish", "lamp"]);
		await closed.dash("/settings", { emails: "off" });
		const kim = closed.openDevice();
		expect((await kim.go("/privacy")).status).toBe(404);
		const { link } = await closed.invite({ name: "Kim" });
		expect(await (await kim.go(link)).text()).toContain('href="/privacy"');
		expect((await kim.go("/privacy")).status).toBe(200);
		vi.setSystemTime(Date.now() + 61 * 24 * 60 * 60 * 1000);
		expect((await closed.openDevice().go("/privacy")).status).toBe(404);
	});
});

describe("people Rick can't be sure about", () => {
	it("doesn't call a guest Rick because they typed Rick's address", async () => {
		const world = await openShop();
		const rick = await world.openAsRick();
		await rick.submit(answers, { name: "Rick", email: "rick@example.com" });
		await env.DB.prepare("DELETE FROM feedback").run();
		await world.openDevice().submit(answers, { name: "Rick", email: "rick@example.com" });
		await world.decide("approve");
		await world.tick(16);
		expect(JSON.parse(await firstBatch(world)).items).toMatchObject([
			{ versions: [{ answers: [{ from: "Guest 1" }] }] },
		]);
	});
});

describe("email updates", () => {
	async function subscriber() {
		const world = await openShop();
		const sam = world.openDevice();
		await sam.submit(answers, { updates: true });
		return { world, sam, announce: () => world.dash("/works/merch/announce", {}) };
	}

	it("go only to people who asked, confirmed, and can open something", async () => {
		const { world, sam, announce } = await subscriber();
		await announce();
		await world.tick();
		expect(world.mails.map((mail) => mail.subject)).toEqual(["Confirm your feedback"]);
		await sam.open(world.linkFor("sam@example.com"));
		await world.show("private", ["fish", "lamp"]);
		await announce();
		await world.tick();
		expect(world.mails).toHaveLength(1);
		await world.show("public", ["fish", "lamp"]);
		await announce();
		await announce();
		await world.tick();
		await world.tick();
		expect(world.mails.slice(1).map((mail) => mail.subject)).toEqual(["New to look at: Merch"]);
	});

	it("don't go out once Rick makes everything private", async () => {
		const { world, sam, announce } = await subscriber();
		await sam.open(world.linkFor("sam@example.com"));
		await world.show("public", ["fish", "lamp"]);
		await announce();
		await world.show("private", ["fish", "lamp"]);
		await world.tick();
		expect(world.mails).toHaveLength(1);
	});

	it("go to an invited person when only invited people can see it", async () => {
		const world = await openShop();
		await world.show("invited", ["fish", "lamp"]);
		const kim = world.openDevice();
		await kim.open((await world.invite({ name: "Kim", email: "kim@example.com" })).link);
		await kim.submit(answers, { name: "Kim", email: "kim@example.com", updates: true });
		await kim.open(world.linkFor("kim@example.com"));
		const before = world.mails.length;
		await world.dash("/works/merch/announce", {});
		await world.tick();
		expect(world.mails).toHaveLength(before + 1);
	});

	it("stop halfway when Rick hides everything or turns emails off", async () => {
		const { world, sam, announce } = await subscriber();
		await sam.open(world.linkFor("sam@example.com"));
		for (const name of ["kim", "alex"]) {
			const device = world.openDevice();
			const email = `${name}@example.com`;
			await device.submit(answers, { name, email, updates: true });
			await device.open(world.linkFor(email));
		}
		await world.show("public", ["fish", "lamp"]);
		await announce();
		const before = world.mails.length;
		world.outside.afterMail = async () => {
			await world.dash("/settings", { emails: "off" });
		};
		await world.tick();
		expect(world.mails).toHaveLength(before + 1);
		await world.dash("/settings", { emails: "on" });
		world.outside.afterMail = async () => {
			await world.show("private", ["fish", "lamp"]);
		};
		await world.tick();
		await world.show("public", ["fish", "lamp"]);
		await world.tick();
		expect(world.mails).toHaveLength(before + 2);
	});

	it("stop with one click from the mail app, which sends no origin", async () => {
		const { world, sam, announce } = await subscriber();
		await sam.open(world.linkFor("sam@example.com"));
		await world.show("public", ["fish", "lamp"]);
		await announce();
		await world.tick();
		const stop = world.mails[1]?.text.match(/https:\S+\/stop\/\S+/)?.[0] ?? "";
		const response = await world.send(
			new Request(stop, {
				method: "POST",
				headers: { "content-type": "application/x-www-form-urlencoded" },
				body: "List-Unsubscribe=One-Click",
			}),
		);
		expect(response.status).toBe(200);
		expect((await sam.items()).me).toMatchObject({ updates: false });
	});
});

describe("someone who asked us to stop", () => {
	const stopLink = (text = "") => text.match(/https:\S+\/stop\/\S+/)?.[0] ?? "";

	it("gets no more invitations by email, and Rick is told", async () => {
		const world = await openShop();
		const invite = { name: "Kim", email: "kim@example.com", send: "on" };
		await world.invite(invite);
		expect(world.mails[0]?.text).toMatch(/\n\nTWO Gaming LLC$/);
		await world.openDevice().go(stopLink(world.mails[0]?.text), { method: "POST" });
		const { page } = await world.invite(invite);
		expect(page).toContain("asked us to stop");
		expect(world.mails).toHaveLength(1);
	});

	it("still gets none after deleting their feedback, or asking for news", async () => {
		const world = await openShop();
		const invite = { name: "Kim", email: "kim@example.com", send: "on" };
		const { link } = await world.invite(invite);
		const kim = world.openDevice();
		await kim.open(link);
		await kim.go(stopLink(world.mails[0]?.text), { method: "POST" });
		vi.setSystemTime(Date.now() + 1000);
		await kim.submit(answers, { name: "Kim", email: "kim@example.com", updates: true });
		await kim.open(world.linkFor("kim@example.com"));
		expect((await kim.items()).me).toMatchObject({ updates: true });
		const sent = world.mails.length;
		await world.invite(invite);
		await kim.go("/you/delete", { method: "POST" });
		expect(await count("people")).toBe(0);
		await world.invite(invite);
		expect(world.mails).toHaveLength(sent);
	});

	it("can still stop them after deleting their feedback, for 60 days", async () => {
		const world = await openShop();
		const invite = { name: "Kim", email: "kim@example.com", send: "on" };
		const { link } = await world.invite(invite);
		const stop = stopLink(world.mails[0]?.text);
		const kim = world.openDevice();
		await kim.open(link);
		await kim.go("/you/delete", { method: "POST" });
		expect(await count("people")).toBe(0);
		const done = await (await world.openDevice().go(stop, { method: "POST" })).text();
		expect(done).toContain("You won&#39;t get any more");
		await world.invite(invite);
		expect(world.mails).toHaveLength(1);

		vi.setSystemTime(new Date(Date.now() + 61 * 24 * 60 * 60 * 1000).setUTCHours(9, 0));
		await world.tick();
		expect(await count("stop_links")).toBe(0);
		expect(await count("refusals")).toBe(1);
	});

	it("stops news with a link from before they deleted everything and came back", async () => {
		const world = await openShop();
		const invite = { name: "Kim", email: "kim@example.com", send: "on" };
		const { link } = await world.invite(invite);
		const stop = stopLink(world.mails[0]?.text);
		const kim = world.openDevice();
		await kim.open(link);
		await kim.go("/you/delete", { method: "POST" });
		await kim.submit(answers, { name: "Kim", email: "kim@example.com", updates: true });
		await kim.open(world.linkFor("kim@example.com"));
		expect((await kim.items()).me).toMatchObject({ updates: true });
		await world.openDevice().go(stop, { method: "POST" });
		expect((await kim.items()).me).toMatchObject({ updates: false });
	});

	it("isn't signed up again by an older link that confirms a later answer", async () => {
		const world = await openShop();
		const sam = world.openDevice();
		await sam.submit(answers, { updates: true });
		const older = world.linkFor("sam@example.com");
		const token = await env.DB.prepare("SELECT stop_token FROM people").first("stop_token");
		vi.setSystemTime(Date.now() + 1000);
		await sam.go(`/stop/${token}`, { method: "POST" });
		vi.setSystemTime(Date.now() + 1000);
		await sam.submit(answers, { updates: true });
		await sam.open(older);
		expect((await sam.items()).me).toMatchObject({ updates: false });
	});

	it("isn't signed up again by an older confirm link, only by asking again", async () => {
		const world = await openShop();
		const sam = world.openDevice();
		await sam.submit(answers, { updates: true });
		const older = world.linkFor("sam@example.com");
		const token = await env.DB.prepare("SELECT stop_token FROM people").first("stop_token");
		vi.setSystemTime(Date.now() + 1000);
		await sam.go(`/stop/${token}`, { method: "POST" });
		await sam.open(older);
		expect((await sam.items()).me).toMatchObject({ updates: false });
		await sam.submit(answers, { updates: true });
		expect((await sam.items()).me).toMatchObject({ updates: true });
	});
});

describe("what the privacy page promises", () => {
	it("deletes everything a person sent when they ask", async () => {
		const world = await openShop();
		const sam = world.openDevice();
		await sam.submit(answers);
		await sam.open(world.linkFor("sam@example.com"));
		await sam.go("/you/delete", { method: "POST" });
		for (const table of ["people", "feedback", "sessions", "links"]) {
			expect(await count(table), table).toBe(0);
		}
	});

	it("deletes what an unconfirmed device sent, but not someone else's", async () => {
		const world = await openShop();
		const sam = world.openDevice();
		await sam.submit(answers);
		await sam.open(world.linkFor("sam@example.com"));
		const other = world.openDevice();
		await other.submit({ "fish/v1": no });
		await other.go("/you/delete", { method: "POST" });
		expect((await sam.items()).mine).toEqual(answers);
		expect(await count("feedback")).toBe(1);
	});

	it("forgets an unconfirmed address after 30 days and keeps the answers", async () => {
		const world = await openShop();
		const device = world.openDevice();
		await device.submit(answers);
		vi.setSystemTime(new Date("2027-01-15T09:00:00Z"));
		await world.tick();
		expect(await count("people")).toBe(1);
		vi.setSystemTime(new Date("2027-02-15T09:00:00Z"));
		await world.tick();
		expect(await count("people")).toBe(0);
		expect(await count("feedback")).toBe(1);
		await device.go("/you/delete", { method: "POST" });
		expect(await count("feedback")).toBe(0);
	});

	it("takes the name out of the notes when it forgets who wrote them", async () => {
		const world = await openShop();
		await world
			.openDevice()
			.submit({ "fish/v1": { ...love, note: "bo was here" } }, { name: "Bo" });
		vi.setSystemTime(new Date("2027-02-15T09:00:00Z"));
		await world.tick();
		expect(await count("people")).toBe(0);
		await world.decide("approve");
		await world.tick(16);
		expect(await firstBatch(world)).toContain("[name] was here");
	});

	it("deletes feedback after two years, also when it has no person anymore", async () => {
		const world = await openShop();
		await world.openDevice().submit(answers);
		vi.setSystemTime(new Date("2027-02-15T09:00:00Z"));
		await world.tick();
		const kim = world.openDevice();
		await kim.submit(answers, { name: "Kim", email: "kim@example.com" });
		await kim.open(world.linkFor("kim@example.com"));
		vi.setSystemTime(new Date("2028-12-30T09:00:00Z"));
		await world.tick();
		expect([await count("people"), await count("feedback")]).toEqual([1, 1]);
		vi.setSystemTime(new Date("2029-02-20T09:00:00Z"));
		await world.tick();
		expect([await count("people"), await count("feedback")]).toEqual([0, 0]);
	});

	it("forgets a shared browser and keeps the feedback", async () => {
		const world = await openShop();
		const sam = world.openDevice();
		await sam.submit(answers);
		const page = await (await sam.go("/you/forget", { method: "POST" })).text();
		expect(page).toContain("/forget.js");
		expect((await sam.items()).mine).toEqual({});
		expect([await count("sessions"), await count("feedback")]).toEqual([0, 1]);
	});
});
