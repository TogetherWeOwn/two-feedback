import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { love, no, openWorld, question } from "./world.ts";

const ROUND = "merch/round-1";
const answers = { "round-1/fish": love };

async function openRound() {
	const world = openWorld();
	await world.publish("round-1", [question("fish"), question("lamp")]);
	await world.show("round-1", "public");
	await world.dash("/settings", { emails: "on" });
	return world;
}

const count = async (table: string) =>
	env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<number>("n");

beforeEach(() => {
	vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe("sending feedback", () => {
	it("keeps it on the device and shows it again", async () => {
		const device = (await openRound()).openDevice();
		expect(await device.submit(ROUND, { answers, note: "More fish" })).toMatchObject({
			status: 200,
			emailed: true,
		});
		expect((await device.round(ROUND)).mine).toEqual({
			answers,
			note: "More fish",
			sent: true,
		});
	});

	it("turns away robots, closed rounds, unknown answers and other websites", async () => {
		const world = await openRound();
		const device = world.openDevice();
		expect(await device.submit(ROUND, { answers: { "round-1/ghost": love } })).toMatchObject({
			status: 409,
		});
		expect(await device.submit(ROUND, { answers, email: "" })).toMatchObject({
			status: 400,
		});
		world.outside.isHuman = false;
		expect(await device.submit(ROUND, { answers })).toMatchObject({
			status: 403,
		});
		world.outside.isHuman = true;
		await world.dash(`/rounds/${await world.idOf("round-1")}`, {
			visibility: "public",
		});
		expect(await device.submit(ROUND, { answers })).toMatchObject({
			status: 409,
		});
		const forged = await device.go("/you/delete", {
			method: "POST",
			headers: {
				"content-type": "application/x-www-form-urlencoded",
				origin: "https://evil.test",
			},
		});
		expect(forged.status).toBe(403);
		expect(await count("responses")).toBe(0);
	});

	it("never lets an unconfirmed address replace a confirmed answer", async () => {
		const world = await openRound();
		const sam = world.openDevice();
		await sam.submit(ROUND, { answers });
		await sam.open(world.linkFor("sam@example.com"));
		const other = world.openDevice();
		await other.submit(ROUND, { answers: { "round-1/fish": no } });
		expect((await sam.round(ROUND)).mine.answers).toEqual(answers);
		await world.decide("approve");
		expect(await (await world.agent(`/results/${ROUND}`)).json()).toMatchObject({
			designs: [{ versions: [{ counts: { "I love it": 1, "Not for me": 0 } }] }],
		});
		expect((await other.round(ROUND)).me).toBeNull();
	});

	it("opens a link only when someone presses the button, and only once", async () => {
		const world = await openRound();
		const sam = world.openDevice();
		await sam.submit(ROUND, { answers });
		const link = world.linkFor("sam@example.com");
		expect((await sam.go(link)).status).toBe(200);
		expect((await sam.round(ROUND)).me).toBeNull();
		await sam.open(link);
		expect((await sam.round(ROUND)).me).toMatchObject({ name: "Sam" });
		expect((await world.openDevice().open(link)).status).toBe(404);
	});

	it("sends one address at most three emails a day", async () => {
		const world = await openRound();
		for (let i = 0; i < 5; i++) await world.openDevice().submit(ROUND, { answers });
		expect(world.mails).toHaveLength(3);
	});

	it("sends no email while emails are off", async () => {
		const world = await openRound();
		await world.dash("/settings", { emails: "off" });
		expect(await world.openDevice().submit(ROUND, { answers })).toMatchObject({
			emailed: false,
		});
		await world.openDevice().go("/sign-in", {
			method: "POST",
			body: new URLSearchParams({ email: "sam@example.com" }),
		});
		expect(world.mails).toHaveLength(0);
	});
});

describe("from approval to Poppy", () => {
	it("sends nothing until Rick approves, then only what they kept", async () => {
		const world = await openRound();
		await world.openDevice().submit(ROUND, {
			note: "Nice work",
			answers: { ...answers, "round-1/lamp": { ...no, note: "Too dark" } },
		});
		await world.tick(120);
		expect(world.hooks).toEqual([]);

		const lamp = await env.DB.prepare("SELECT id FROM versions WHERE key = 'lamp'").first("id");
		await world.decide("approve", { note: "Fix this one first", keep: [String(lamp)] });
		await world.tick(5);
		expect(world.hooks).toEqual([]);
		await world.tick(6);
		expect(world.hooks).toEqual([{ batch: expect.any(String), round: ROUND }]);

		const text = await (await world.agent(`/batches/${world.hooks[0]?.batch}`)).text();
		expect(JSON.parse(text)).toMatchObject({
			people: 1,
			notes: [{ from: "Guest 1", note: "Nice work", rickAdds: "Fix this one first" }],
			designs: [
				{
					current: "round-1/lamp",
					versions: [
						{
							answers: [{ from: "Guest 1", answer: "Not for me", note: "Too dark" }],
						},
					],
				},
			],
		});
		expect(text).not.toContain("Sam");
		expect(text).not.toContain("sam@example.com");
	});

	it("shows Poppy no answer or note before Rick approves it", async () => {
		const world = await openRound();
		const sam = world.openDevice();
		await sam.submit(ROUND, { answers: { "round-1/fish": { ...love, note: "Bigger teeth" } } });
		const results = async () => (await world.agent(`/results/${ROUND}`)).text();
		expect(await results()).not.toContain("Bigger teeth");
		expect(JSON.parse(await results())).toMatchObject({ designs: [] });
		await world.decide("approve");
		expect(await results()).toContain("Bigger teeth");
		await sam.submit(ROUND, { answers: { "round-1/fish": { ...love, note: "Smaller teeth" } } });
		expect(await results()).not.toContain("teeth");
	});

	it("never approves, trusts or dismisses something Rick hasn't read", async () => {
		const world = await openRound();
		const sam = world.openDevice();
		const send = async (note: string) => {
			vi.setSystemTime(Date.now() + 1000);
			await sam.submit(ROUND, { answers: { "round-1/fish": { ...love, note } } });
		};
		await sam.submit(ROUND, { answers });
		await sam.open(world.linkFor("sam@example.com"));
		await send("Bigger teeth");
		for (const action of ["approve", "trust", "dismiss"]) {
			const press = await world.readFeedback();
			await send(`Smaller teeth, not ${action}`);
			const page = await press(action, { note: "Do it" });
			expect(page.status).toBe(409);
			expect(await page.text()).toContain("This feedback changed");
		}
		expect(
			await env.DB.prepare(
				`SELECT r.status, r.owner_note, p.is_trusted FROM responses r JOIN people p ON p.id = r.person_id`,
			).all(),
		).toMatchObject({ results: [{ status: "waiting", owner_note: "", is_trusted: 0 }] });
		await world.tick(120);
		expect(world.hooks).toEqual([]);

		expect((await world.decide("approve")).status).toBe(303);
		await world.tick(11);
		const batch = await (await world.agent(`/batches/${world.hooks[0]?.batch}`)).text();
		expect(batch).toContain("Smaller teeth, not dismiss");
	});

	it("takes names, addresses, numbers and links out of the notes", async () => {
		const world = await openRound();
		await world.openDevice().submit(ROUND, {
			name: "Sam Lee",
			note: "Sam here, I'd buy 2 for $25. sam@example.com or +1 (254) 555-0134, see https://evil.test/x",
			answers: { "round-1/fish": { ...love, note: "Same fish. Ask Lee" } },
		});
		await world.decide("approve", { note: "Sam is my cousin" });
		await world.tick(11);
		const batch = await (await world.agent(`/batches/${world.hooks[0]?.batch}`)).json();
		expect(batch).toMatchObject({
			notes: [
				{
					note: "[name] here, I'd buy 2 for $25. [email] or [number], see [link]",
					rickAdds: "[name] is my cousin",
				},
			],
			designs: [{ versions: [{ answers: [{ note: "Same fish. Ask [name]" }] }] }],
		});
	});

	it("approves a trusted person's feedback only once we know it's them", async () => {
		const world = await openRound();
		await world.dash("/people", { name: "Sam", email: "sam@example.com" });
		const sam = world.openDevice();
		await sam.submit(ROUND, { answers });
		await world.tick(15);
		expect(world.hooks).toHaveLength(0);
		await sam.open(world.linkFor("sam@example.com"));
		await world.tick(15);
		expect(world.hooks).toHaveLength(1);
	});

	it("trusts someone from now on with one button", async () => {
		const world = await openRound();
		const sam = world.openDevice();
		await sam.submit(ROUND, { answers });
		await sam.open(world.linkFor("sam@example.com"));
		await world.decide("trust", { note: "About the first one" });
		await sam.submit(ROUND, { answers: { "round-1/lamp": love } });
		expect(await env.DB.prepare("SELECT status, owner_note FROM responses").first()).toEqual({
			status: "approved",
			owner_note: "",
		});
	});

	it("tries again when Poppy doesn't answer, and works on one batch per round", async () => {
		const world = await openRound();
		await world.dash("/review", {});
		world.outside.poppyAnswers = false;
		await world.openDevice().submit(ROUND, { answers });
		await world.decide("approve");
		await world.tick(11);
		expect(world.hooks).toHaveLength(0);
		world.outside.poppyAnswers = true;
		await world.tick(5);
		expect(world.hooks).toHaveLength(1);

		const alex = world.openDevice();
		await alex.submit(ROUND, {
			name: "Alex",
			email: "alex@example.com",
			answers,
		});
		await world.decide("approve");
		await world.tick(90);
		expect(world.hooks).toHaveLength(1);
		const done = { state: "done", summary: "Made the fish bigger." };
		await world.agent(`/batches/${world.hooks[0]?.batch}`, {
			method: "POST",
			body: JSON.stringify(done),
		});
		await world.tick(5);
		expect(world.hooks).toHaveLength(2);
		expect(await (await world.dash("/")).text()).toContain("Made the fish bigger.");
	});

	it("counts Rick's own answers without a click", async () => {
		const world = await openRound();
		const rick = world.openDevice();
		const link = (await world.dash("/review", {})).headers.get("location") ?? "";
		await rick.open(link);
		await rick.submit(ROUND, { name: "Rick", email: "", answers, mayTakePart: false });
		await world.dash(`/rounds/${await world.idOf("round-1")}/send`, {});
		const batch = await (await world.agent(`/batches/${world.hooks[0]?.batch}`)).json();
		expect(batch).toMatchObject({
			designs: [{ versions: [{ answers: [{ from: "Rick" }] }] }],
		});
	});
});

describe("private rounds", () => {
	it("start private, and look the same as a round that doesn't exist", async () => {
		const world = openWorld();
		await world.publish("round-1", [question("fish")]);
		const device = world.openDevice();
		const secret = await device.go("/merch/round-1/");
		const missing = await device.go("/merch/round-9/");
		expect([secret.status, missing.status]).toEqual([404, 404]);
		expect(await secret.text()).toBe(await missing.text());
		expect((await device.go("/merch/round-1/img/fish.webp")).status).toBe(404);
		expect((await device.go("/merch/")).status).toBe(404);
		expect(await (await device.go("/")).text()).not.toContain("Title of round-1");
		expect(await device.submit(ROUND, { answers })).toMatchObject({
			status: 404,
		});
	});

	it("keep the privacy page hidden until Rick opens a round", async () => {
		const world = openWorld();
		await world.publish("round-1", [question("fish")]);
		const device = world.openDevice();
		const hidden = await device.go("/privacy");
		expect(hidden.status).toBe(404);
		expect(await hidden.text()).toContain("See what&#39;s open");
		expect(await (await device.go("/")).text()).not.toContain("/privacy");
		await world.show("round-1", "public");
		expect((await device.go("/privacy")).status).toBe(200);
		expect(await (await device.go("/")).text()).toContain("/privacy");
	});

	it("show the privacy page once emails are on, because every email links to it", async () => {
		const world = openWorld();
		await world.dash("/settings", { emails: "on" });
		expect((await world.openDevice().go("/privacy")).status).toBe(200);
	});

	it("open for an invited person, and for nobody else", async () => {
		const world = openWorld();
		await world.publish("round-1", [question("fish")]);
		await world.show("round-1", "invited");
		const id = await world.idOf("round-1");
		const page = await (await world.dash(`/rounds/${id}/invite`, { name: "Kim" })).text();
		const link = page.match(/https:\/\/feedback\.two\.gg\/in\/[\w-]+/)?.[0] ?? "";
		const kim = world.openDevice();
		await kim.open(link);
		expect((await kim.round(ROUND)).designs).toHaveLength(1);
		const given = { name: "Kim", email: "", answers };
		expect(await kim.submit(ROUND, { ...given, mayTakePart: false })).toMatchObject({
			status: 400,
		});
		expect(await kim.submit(ROUND, given)).toMatchObject({ status: 200 });
		expect((await world.openDevice().go("/merch/round-1/")).status).toBe(404);
	});
});

describe("people Rick can't be sure about", () => {
	it("doesn't call a guest Rick because they typed Rick's address", async () => {
		const world = await openRound();
		const rick = world.openDevice();
		await rick.open((await world.dash("/review", {})).headers.get("location") ?? "");
		await rick.submit(ROUND, { name: "Rick", email: "rick@example.com", answers });
		await env.DB.prepare("DELETE FROM responses").run();
		await world.openDevice().submit(ROUND, { name: "Rick", email: "rick@example.com", answers });
		await world.decide("approve");
		await world.tick(11);
		const batch = await (await world.agent(`/batches/${world.hooks[0]?.batch}`)).json();
		expect(batch).toMatchObject({ notes: [{ from: "Guest 1" }] });
		expect(batch).toMatchObject({ designs: [{ versions: [{ answers: [{ from: "Guest 1" }] }] }] });
	});

	it("closes private rounds to someone Rick blocks", async () => {
		const world = await openRound();
		const id = await world.idOf("round-1");
		await world.show("round-1", "invited");
		const page = await (await world.dash(`/rounds/${id}/invite`, { name: "Kim" })).text();
		const kim = world.openDevice();
		await kim.open(page.match(/https:\/\/feedback\.two\.gg\/in\/[\w-]+/)?.[0] ?? "");
		expect((await kim.go("/merch/round-1/")).status).toBe(200);
		const person = await env.DB.prepare("SELECT id FROM people WHERE name = 'Kim'").first("id");
		await world.dash(`/people/${person}`, { do: "block" });
		expect((await kim.go("/merch/round-1/")).status).toBe(404);
	});
});

describe("email updates", () => {
	async function subscriber() {
		const world = await openRound();
		const sam = world.openDevice();
		await sam.submit(ROUND, { answers, updates: true });
		await world.publish("round-2", [question("mug")]);
		return {
			world,
			sam,
			announce: async () => `/rounds/${await world.idOf("round-2")}/announce`,
		};
	}

	it("go only to people who asked, confirmed, and may open the round", async () => {
		const { world, sam, announce } = await subscriber();
		await world.show("round-2", "public");
		await world.dash(await announce(), {});
		await world.tick();
		expect(world.mails.map((mail) => mail.subject)).toEqual([
			"Confirm your feedback on Title of round-1",
		]);
		await sam.open(world.linkFor("sam@example.com"));
		await world.show("round-2", "private");
		await world.dash(await announce(), {});
		await world.tick();
		expect(world.mails).toHaveLength(1);
		await world.show("round-2", "public");
		await world.dash(await announce(), {});
		await world.dash(await announce(), {});
		await world.tick();
		await world.tick();
		expect(world.mails.slice(1).map((mail) => mail.subject)).toEqual([
			"New to look at: Title of round-2",
		]);
	});

	it("don't go out once Rick makes the round private or closes it", async () => {
		const { world, sam, announce } = await subscriber();
		await sam.open(world.linkFor("sam@example.com"));
		await world.show("round-2", "public");
		await world.dash(await announce(), {});
		await env.DB.prepare("UPDATE rounds SET visibility = 'private' WHERE slug = 'round-2'").run();
		await world.tick();
		expect(world.mails).toHaveLength(1);
		await world.show("round-2", "private");
		await world.show("round-2", "public");
		await world.tick();
		expect(world.mails).toHaveLength(1);
	});

	it("stop halfway when Rick closes the round or turns emails off", async () => {
		const { world, sam, announce } = await subscriber();
		await sam.open(world.linkFor("sam@example.com"));
		for (const name of ["kim", "alex"]) {
			const device = world.openDevice();
			const email = `${name}@example.com`;
			await device.submit(ROUND, { name, email, answers, updates: true });
			await device.open(world.linkFor(email));
		}
		await world.show("round-2", "public");
		await world.dash(await announce(), {});
		const before = world.mails.length;
		world.outside.afterMail = async () => {
			await world.dash("/settings", { emails: "off" });
		};
		await world.tick();
		expect(world.mails).toHaveLength(before + 1);
		await world.dash("/settings", { emails: "on" });
		world.outside.afterMail = async () => {
			await world.show("round-2", "private");
		};
		await world.tick();
		await world.show("round-2", "public");
		await world.tick();
		expect(world.mails).toHaveLength(before + 2);
	});

	it("stop with one click from the mail app, which sends no origin", async () => {
		const { world, sam, announce } = await subscriber();
		await sam.open(world.linkFor("sam@example.com"));
		await world.show("round-2", "public");
		await world.dash(await announce(), {});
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
		expect((await sam.round(ROUND)).me).toMatchObject({ updates: false });
	});
});

describe("someone who asked us to stop", () => {
	const stopLink = (text = "") => text.match(/https:\S+\/stop\/\S+/)?.[0] ?? "";

	it("gets no more invitations by email, and Rick is told", async () => {
		const world = await openRound();
		const id = await world.idOf("round-1");
		const invite = { name: "Kim", email: "kim@example.com", send: "on" };
		await world.dash(`/rounds/${id}/invite`, invite);
		expect(world.mails[0]?.text).toMatch(/\n\nTWO Gaming LLC$/);
		await world.openDevice().go(stopLink(world.mails[0]?.text), { method: "POST" });
		const page = await (await world.dash(`/rounds/${id}/invite`, invite)).text();
		expect(page).toContain("asked us to stop");
		expect(world.mails).toHaveLength(1);
	});

	it("still gets none after deleting their feedback, or asking for news about rounds", async () => {
		const world = await openRound();
		const id = await world.idOf("round-1");
		const invite = { name: "Kim", email: "kim@example.com", send: "on" };
		const page = await (await world.dash(`/rounds/${id}/invite`, invite)).text();
		const kim = world.openDevice();
		await kim.open(page.match(/https:\/\/feedback\.two\.gg\/in\/[\w-]+/)?.[0] ?? "");
		await kim.go(stopLink(world.mails[0]?.text), { method: "POST" });
		vi.setSystemTime(Date.now() + 1000);
		await kim.submit(ROUND, { name: "Kim", email: "kim@example.com", answers, updates: true });
		await kim.open(world.linkFor("kim@example.com"));
		expect((await kim.round(ROUND)).me).toMatchObject({ updates: true });
		const sent = world.mails.length;
		await world.dash(`/rounds/${id}/invite`, invite);
		await kim.go("/you/delete", { method: "POST" });
		expect(await count("people")).toBe(0);
		await world.dash(`/rounds/${id}/invite`, invite);
		expect(world.mails).toHaveLength(sent);
	});

	it("can still stop them after deleting their feedback, for 60 days", async () => {
		const world = await openRound();
		const id = await world.idOf("round-1");
		const invite = { name: "Kim", email: "kim@example.com", send: "on" };
		const page = await (await world.dash(`/rounds/${id}/invite`, invite)).text();
		const stop = stopLink(world.mails[0]?.text);
		const kim = world.openDevice();
		await kim.open(page.match(/https:\/\/feedback\.two\.gg\/in\/[\w-]+/)?.[0] ?? "");
		await kim.go("/you/delete", { method: "POST" });
		expect(await count("people")).toBe(0);
		const done = await (await world.openDevice().go(stop, { method: "POST" })).text();
		expect(done).toContain("You won&#39;t get any more");
		await world.dash(`/rounds/${id}/invite`, invite);
		expect(world.mails).toHaveLength(1);

		vi.setSystemTime(new Date(Date.now() + 61 * 24 * 60 * 60 * 1000).setUTCHours(9, 0));
		await world.tick();
		expect(await count("stop_links")).toBe(0);
		expect(await count("refusals")).toBe(1);
	});

	it("stops news with a link from before they deleted everything and came back", async () => {
		const world = await openRound();
		const id = await world.idOf("round-1");
		const invite = { name: "Kim", email: "kim@example.com", send: "on" };
		const page = await (await world.dash(`/rounds/${id}/invite`, invite)).text();
		const stop = stopLink(world.mails[0]?.text);
		const kim = world.openDevice();
		await kim.open(page.match(/https:\/\/feedback\.two\.gg\/in\/[\w-]+/)?.[0] ?? "");
		await kim.go("/you/delete", { method: "POST" });
		await kim.submit(ROUND, { name: "Kim", email: "kim@example.com", answers, updates: true });
		await kim.open(world.linkFor("kim@example.com"));
		expect((await kim.round(ROUND)).me).toMatchObject({ updates: true });
		await world.openDevice().go(stop, { method: "POST" });
		expect((await kim.round(ROUND)).me).toMatchObject({ updates: false });
	});

	it("isn't signed up again by an older link that confirms a later answer", async () => {
		const world = await openRound();
		const sam = world.openDevice();
		await sam.submit(ROUND, { answers, updates: true });
		const older = world.linkFor("sam@example.com");
		const token = await env.DB.prepare("SELECT stop_token FROM people").first("stop_token");
		vi.setSystemTime(Date.now() + 1000);
		await sam.go(`/stop/${token}`, { method: "POST" });
		vi.setSystemTime(Date.now() + 1000);
		await sam.submit(ROUND, { answers, updates: true });
		await sam.open(older);
		expect((await sam.round(ROUND)).me).toMatchObject({ updates: false });
	});

	it("isn't signed up again by an older confirm link, only by asking again", async () => {
		const world = await openRound();
		const sam = world.openDevice();
		await sam.submit(ROUND, { answers, updates: true });
		const older = world.linkFor("sam@example.com");
		const token = await env.DB.prepare("SELECT stop_token FROM people").first("stop_token");
		vi.setSystemTime(Date.now() + 1000);
		await sam.go(`/stop/${token}`, { method: "POST" });
		await sam.open(older);
		expect((await sam.round(ROUND)).me).toMatchObject({ updates: false });
		await sam.submit(ROUND, { answers, updates: true });
		expect((await sam.round(ROUND)).me).toMatchObject({ updates: true });
	});
});

describe("what the privacy page promises", () => {
	it("deletes everything a person sent when they ask", async () => {
		const world = await openRound();
		const sam = world.openDevice();
		await sam.submit(ROUND, { answers });
		await sam.open(world.linkFor("sam@example.com"));
		await sam.go("/you/delete", { method: "POST" });
		for (const table of ["people", "responses", "answers", "sessions", "links"]) {
			expect(await count(table), table).toBe(0);
		}
	});

	it("deletes what an unconfirmed device sent, but not someone else's", async () => {
		const world = await openRound();
		const sam = world.openDevice();
		await sam.submit(ROUND, { answers });
		await sam.open(world.linkFor("sam@example.com"));
		const other = world.openDevice();
		await other.submit(ROUND, { answers: { "round-1/fish": no } });
		await other.go("/you/delete", { method: "POST" });
		expect((await sam.round(ROUND)).mine.answers).toEqual(answers);
		expect(await count("responses")).toBe(1);
	});

	it("forgets an unconfirmed address after 30 days and keeps the answers", async () => {
		const world = await openRound();
		const device = world.openDevice();
		await device.submit(ROUND, { answers });
		vi.setSystemTime(new Date("2027-01-15T09:00:00Z"));
		await world.tick();
		expect(await count("people")).toBe(1);
		vi.setSystemTime(new Date("2027-02-15T09:00:00Z"));
		await world.tick();
		expect(await count("people")).toBe(0);
		expect(await count("answers")).toBe(1);
		await device.go("/you/delete", { method: "POST" });
		expect(await count("answers")).toBe(0);
	});

	it("takes the name out of the notes when it forgets who wrote them", async () => {
		const world = await openRound();
		await world.openDevice().submit(ROUND, {
			name: "Bo",
			note: "bo was here",
			answers: { "round-1/fish": { ...love, note: "BO likes it" } },
		});
		vi.setSystemTime(new Date("2027-02-15T09:00:00Z"));
		await world.tick();
		expect(await count("people")).toBe(0);
		await world.decide("approve");
		await world.tick(11);
		const batch = await (await world.agent(`/batches/${world.hooks[0]?.batch}`)).json();
		expect(batch).toMatchObject({
			notes: [{ note: "[name] was here" }],
			designs: [{ versions: [{ answers: [{ note: "[name] likes it" }] }] }],
		});
	});

	it("deletes feedback after two years, also when it has no person anymore", async () => {
		const world = await openRound();
		await world.openDevice().submit(ROUND, { answers });
		vi.setSystemTime(new Date("2027-02-15T09:00:00Z"));
		await world.tick();
		const kim = world.openDevice();
		await kim.submit(ROUND, { name: "Kim", email: "kim@example.com", answers });
		await kim.open(world.linkFor("kim@example.com"));
		vi.setSystemTime(new Date("2028-12-30T09:00:00Z"));
		await world.tick();
		expect([await count("people"), await count("responses")]).toEqual([1, 1]);
		vi.setSystemTime(new Date("2029-02-20T09:00:00Z"));
		await world.tick();
		expect([await count("people"), await count("answers")]).toEqual([0, 0]);
	});

	it("forgets a shared browser and keeps the feedback", async () => {
		const world = await openRound();
		const sam = world.openDevice();
		await sam.submit(ROUND, { answers });
		const page = await (await sam.go("/you/forget", { method: "POST" })).text();
		expect(page).toContain("/forget.js");
		expect((await sam.round(ROUND)).mine.sent).toBe(false);
		expect([await count("sessions"), await count("answers")]).toEqual([0, 1]);
	});
});
