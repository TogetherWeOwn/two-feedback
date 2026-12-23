import { applyD1Migrations, reset } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error The browser's files have no types.
import { pairsIn, pickPair, readDrafts } from "../public/pairs.js";
import { item, love, no, nothing, openWorld, photos } from "./world.ts";

const first = { ...love, value: "first" };
const second = { ...love, value: "second" };
const neither = { ...love, value: "neither" };

/** The two versions of the fish, and the fish next to the lamp. The mug is another kind. */
const VERSIONS = "fish/v1+fish/v2";
const SHIRTS = "fish/v2+lamp/v1";

async function openShop() {
	const world = openWorld();
	await world.publish("fish", photos("Fish", 2));
	await world.publish("lamp", photos("Lamp"));
	await world.publish("mug", photos("Mug", 1, { kind: "Mug" }));
	await world.show("public", ["fish", "lamp", "mug"]);
	await world.dash("/settings", { emails: "on" });
	return world;
}

type World = Awaited<ReturnType<typeof openShop>>;

async function openFor(world: World, name: string) {
	const device = world.openDevice();
	const email = `${name.toLowerCase()}@example.com`;
	await device.submit({}, { name, email });
	await device.open(world.linkFor(email));
	return device;
}

const results = async (world: World, of = "merch") => (await world.agent(`/results/${of}`)).json();

const rows = async () => {
	const { results } = await env.DB.prepare(
		"SELECT value, reasons, status, is_confirmed FROM feedback ORDER BY id",
	).all();
	return results;
};

beforeEach(() => {
	vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe("which one would you buy", () => {
	it("is kept next to the ordinary answers, and never counts as one", async () => {
		const world = await openShop();
		const sam = await openFor(world, "Sam");
		await sam.answer({ "fish/v1": no, "fish/v2": love });
		await sam.answer({ [VERSIONS]: first, [SHIRTS]: neither });
		expect((await sam.items()).mine).toEqual({
			"fish/v1": no,
			"fish/v2": love,
			[VERSIONS]: first,
			[SHIRTS]: neither,
		});
		expect(await (await sam.go("/")).text()).toContain("2 of 3 left");
		expect(await (await world.dash("/works/merch/fish")).text()).not.toContain("neither");
		expect(await (await world.dash("/works/merch")).text()).toContain("2 answers");

		const kim = await openFor(world, "Kim");
		await kim.answer({ [VERSIONS]: first, [SHIRTS]: first });
		expect(await (await kim.go("/")).text()).toContain("3 things");
	});

	it("can be changed and taken back without touching the ordinary answer", async () => {
		const world = await openShop();
		const sam = await openFor(world, "Sam");
		await sam.answer({ "fish/v1": love, [VERSIONS]: first, [SHIRTS]: first });
		await sam.answer({ [VERSIONS]: second });
		expect((await sam.items()).mine).toEqual({
			"fish/v1": love,
			[VERSIONS]: second,
			[SHIRTS]: first,
		});
		await sam.answer({ [VERSIONS]: nothing });
		expect((await sam.items()).mine).toEqual({ "fish/v1": love, [SHIRTS]: first });
		await sam.answer({ "fish/v1": nothing });
		expect((await sam.items()).mine).toEqual({ [SHIRTS]: first });
	});

	it("refuses a pair that makes no sense", async () => {
		const world = await openShop();
		await world.publish("robot", photos("Robot", 2), "art");
		await world.show("public", ["robot"], "art");
		const sam = await openFor(world, "Sam");
		const refused = {
			"the wrong order": { "fish/v2+fish/v1": first },
			"the same version": { "fish/v1+fish/v1": first },
			"another kind": { "fish/v2+mug/v1": first },
			"something unknown": { "fish/v1+ghost/v1": first },
			"nothing on one side": { "fish/v1+": first },
			"three versions": { "fish/v1+fish/v2+lamp/v1": first },
			"an answer for one version": { [VERSIONS]: love },
			"a note": { [VERSIONS]: { ...first, note: "Hi" } },
			"a choice for one version": { "fish/v1": first },
		};
		for (const [what, answers] of Object.entries(refused)) {
			expect((await sam.answer({ "lamp/v1": love, ...answers })).status, what).toBe(409);
		}
		expect((await sam.submit({ "robot/v1+robot/v2": first }, {}, "art")).status).toBe(409);
		expect(await rows()).toEqual([]);
		expect([(await sam.items()).hasPairs, (await sam.items("art")).hasPairs]).toEqual([
			true,
			false,
		]);
	});

	it("compares only real product photos, and publishing again can change which those are", async () => {
		const world = await openShop();
		await world.publish("fish", item("Fish", 2));
		const sam = await openFor(world, "Sam");
		const marks = async () =>
			(await sam.items()).items
				.find(({ id }) => id === "fish")
				?.versions.map(({ productPhoto }) => productPhoto);
		const both = async () => [
			(await sam.answer({ [VERSIONS]: first })).status,
			(await sam.answer({ [SHIRTS]: first })).status,
		];
		expect(await marks()).toEqual([false, false]);
		expect(await both()).toEqual([409, 409]);
		expect((await sam.answer({ "fish/v1": no, "fish/v2": love })).status).toBe(200);
		const ordinary = { "fish/v1": no, "fish/v2": love };

		await world.publish("fish", photos("Fish", 2));
		expect(await marks()).toEqual([true, true]);
		expect(await both()).toEqual([200, 200]);
		const all = { ...ordinary, [VERSIONS]: first, [SHIRTS]: first };
		expect((await sam.items()).mine).toEqual(all);

		// Only one version loses its photo. The lamp is next to the second one.
		for (const [unmarked, status, left] of [
			["v1", 200, { [SHIRTS]: first }],
			["v2", 409, {}],
		] as const) {
			const work = photos("Fish", 2);
			const versions = work.versions.map((one) => ({ ...one, productPhoto: one.id !== unmarked }));
			await world.publish("fish", { ...work, versions });
			expect(await both()).toEqual([409, status]);
			expect((await sam.items()).mine).toEqual({ ...ordinary, ...left });
		}

		await world.publish("fish", photos("Fish", 2));
		expect((await sam.items()).mine).toEqual(all);
	});

	it("never names something hidden, on either side", async () => {
		const world = await openShop();
		const sam = await openFor(world, "Sam");
		await sam.answer({ [SHIRTS]: first });
		for (const hidden of ["fish", "lamp"]) {
			await world.show("private", [hidden]);
			expect((await sam.items()).mine).toEqual({});
			expect((await sam.answer({ [SHIRTS]: second })).status).toBe(409);
			await world.show("public", [hidden]);
		}
		expect((await sam.items()).mine).toEqual({ [SHIRTS]: first });

		// Rick can compare a version that only Rick can see. A guest can't.
		await world.publish("lamp", photos("Lamp", 2));
		const rick = await world.openAsRick();
		expect((await rick.answer({ "lamp/v1+lamp/v2": second })).status).toBe(200);
		expect((await rick.items()).mine).toEqual({ "lamp/v1+lamp/v2": second });
		expect((await sam.answer({ "lamp/v1+lamp/v2": second })).status).toBe(409);
	});

	it("replaces only the same pair when someone confirms their address", async () => {
		const world = await openShop();
		const sam = await openFor(world, "Sam");
		await sam.answer({ "fish/v1": love, [VERSIONS]: first, [SHIRTS]: first });
		const phone = world.openDevice();
		await phone.submit({ [VERSIONS]: second });
		await phone.answer({ [VERSIONS]: neither });
		expect((await sam.items()).mine).toMatchObject({ [VERSIONS]: first });
		await phone.open(world.linkFor("sam@example.com"));
		const mine = { "fish/v1": love, [VERSIONS]: neither, [SHIRTS]: first };
		expect((await phone.items()).mine).toEqual(mine);
		expect((await sam.items()).mine).toEqual(mine);

		const tablet = world.openDevice();
		await tablet.submit({ "fish/v1": no });
		await tablet.open(world.linkFor("sam@example.com"));
		expect((await sam.items()).mine).toEqual({ ...mine, "fish/v1": no });
	});

	it("waits for Rick, who can read both sides", async () => {
		const world = await openShop();
		const sam = await openFor(world, "Sam");
		await sam.answer({ [VERSIONS]: { ...first, reasons: ["the joke", "the colors"] } });
		const page = await (await world.dash("/")).text();
		const text = page.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
		expect(text).toContain(
			"Which one would you buy? Fish First version Would buy this one Fish Newest Why: the joke, the colors",
		);
		expect(await results(world)).toEqual({ items: [] });
		await world.decide("approve");
		expect(JSON.stringify(await results(world))).toContain("the joke");
		await sam.answer({ [VERSIONS]: second });
		expect(await results(world)).toEqual({ items: [] });
	});

	it("goes to Poppy in a batch, with both sides and Rick's note", async () => {
		const world = await openShop();
		const sam = await openFor(world, "Sam");
		await sam.answer({ [SHIRTS]: { ...second, reasons: ["the drawing"] } });
		await world.decide("approve", { note: "Sam knows lamps" });
		await world.tick(16);
		const batch = await (await world.agent(`/batches/${world.hooks[0]?.batch}`)).json();
		const said = { from: "Guest 1", reasons: ["the drawing"], rickAdds: "[name] knows lamps" };
		const side = (slug: string, version: string, result: "won" | "lost") => ({
			answers: [],
			wouldBuy: {
				wins: Number(result === "won"),
				losses: Number(result === "lost"),
				neither: 0,
				against: [{ item: `merch/${slug}`, version, answers: [{ ...said, result }] }],
			},
		});
		expect(batch).toMatchObject({
			items: [
				{ item: "merch/fish", versions: [{ version: "v2", ...side("lamp", "v1", "lost") }] },
				{ item: "merch/lamp", versions: [{ version: "v1", ...side("fish", "v2", "won") }] },
			],
		});
	});

	it("says how each version did against each other one", async () => {
		const world = await openShop();
		const said = { Sam: first, Kim: first, Alex: second, Robin: neither };
		for (const [name, choice] of Object.entries(said)) {
			const guest = await openFor(world, name);
			await guest.answer({ [VERSIONS]: choice, "fish/v2": love });
			if (name === "Sam") await guest.answer({ [SHIRTS]: first });
			await world.decide("approve");
		}
		const versions = { wins: 1, losses: 2, neither: 1 };
		const fish = {
			item: "merch/fish",
			versions: [
				{
					version: "v2",
					isNewest: true,
					counts: { "I love it": 4, "Not for me": 0 },
					wouldBuy: {
						wins: 2,
						losses: 2,
						neither: 1,
						against: [
							{ item: "merch/fish", version: "v1", isNewest: false, ...versions },
							{ item: "merch/lamp", title: "Lamp", version: "v1", wins: 1, losses: 0, neither: 0 },
						],
					},
				},
				{
					version: "v1",
					isNewest: false,
					counts: { "I love it": 0, "Not for me": 0 },
					answers: [],
					wouldBuy: {
						wins: 2,
						losses: 1,
						neither: 1,
						against: [{ item: "merch/fish", version: "v2", isNewest: true, wins: 2, losses: 1 }],
					},
				},
			],
		};
		expect(await results(world, "merch/fish")).toMatchObject({ items: [fish] });
		expect(await results(world)).toMatchObject({
			items: [fish, { item: "merch/lamp", versions: [{ wouldBuy: { wins: 0, losses: 1 } }] }],
		});
		expect((await world.agent("/results/merch/ghost")).status).toBe(404);
	});

	it("keeps both versions from being removed, and goes when its person goes", async () => {
		const world = await openShop();
		const sam = await openFor(world, "Sam");
		await sam.answer({ [VERSIONS]: first });
		expect((await world.publish("fish", photos("Fish", 1))).status).toBe(409);
		await sam.go("/you/delete", { method: "POST" });
		expect(await rows()).toEqual([]);
		expect((await world.publish("fish", photos("Fish", 1))).status).toBe(200);
	});
});

describe("reasons", () => {
	it("are saved with an answer, and only the ones we offer", async () => {
		const world = await openShop();
		const sam = await openFor(world, "Sam");
		await sam.answer({ "fish/v2": { ...love, reasons: ["too small", "the joke"] } });
		const saved = { ...love, reasons: ["the joke", "too small"] };
		expect((await sam.items()).mine).toEqual({ "fish/v2": saved });
		expect(await sam.answer({ "fish/v2": { ...love, reasons: ["the smell"] } })).toMatchObject({
			status: 409,
		});
		expect(await (await world.dash("/")).text()).toContain("Why: the joke, too small");
		await world.decide("approve");
		expect(await results(world, "merch/fish")).toMatchObject({
			items: [{ versions: [{ answers: [{ from: "Guest 1", reasons: saved.reasons }] }] }],
		});
		// The same reasons in another order are nothing new for Rick.
		await sam.answer({ "fish/v2": { ...love, reasons: ["too small", "the joke"] } });
		expect(await rows()).toMatchObject([{ status: "approved" }]);
		await sam.answer({ "fish/v2": { ...love, reasons: ["the joke"] } });
		expect(await rows()).toMatchObject([{ status: "waiting" }]);
	});

	it("aren't needed, so a page or a draft from before them still works", async () => {
		const sam = await openFor(await openShop(), "Sam");
		const old = { value: "love", picks: [], note: "Nice" };
		const response = await sam.go("/api/feedback/merch", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ answers: { "fish/v2": old } }),
		});
		expect(response.status).toBe(200);
		expect((await sam.items()).mine).toEqual({ "fish/v2": { ...old, reasons: [] } });
	});
});

describe("the pairs a page asks about", () => {
	const version = (id: number, ref: string, productPhoto = true) => ({ id, ref, productPhoto });
	const items = [
		{
			kind: "Shirt",
			versions: [version(9, "fish/v3"), version(2, "fish/v2"), version(1, "fish/v1")],
		},
		{ kind: "Shirt", versions: [version(3, "lamp/v1")] },
		{ kind: "Shirt", versions: [version(4, "drawing/v1", false)] },
		{ kind: "Mug", versions: [version(5, "mug/v1"), version(6, "mug/v0", false)] },
	];
	type Pair = { ref: string; sides: { choice: string; version: { ref: string } }[] };

	it("are two versions of one item, or the newest of two of a kind", () => {
		expect(pairsIn(items).map((group: Pair[]) => group.map(({ ref }) => ref))).toEqual([
			["fish/v2+fish/v3", "fish/v1+fish/v3", "fish/v1+fish/v2"],
			["lamp/v1+fish/v3"],
		]);
	});

	it("show either one on the left, and mean the same choice", () => {
		const groups = pairsIn(items);
		const shown = new Set<string>();
		for (let i = 0; i < 100; i++) {
			const pair: Pair = pickPair(groups, ({ ref }: Pair) => ref === "lamp/v1+fish/v3");
			shown.add(pair.sides.map(({ choice, version }) => `${choice} ${version.ref}`).join(", "));
		}
		expect([...shown].sort()).toEqual([
			"first lamp/v1, second fish/v3",
			"second fish/v3, first lamp/v1",
		]);
		expect(pickPair(groups, () => false)).toBeUndefined();
	});

	it("keep the drafts that are still good, also from before reasons", () => {
		const old = { value: "love", picks: [], note: "Nice" };
		const good = {
			"fish/v1": old,
			"drawing/v1": love,
			"fish/v1+fish/v3": first,
			"fish/v2+lamp/v1": neither,
		};
		const bad = {
			"gone/v1": love,
			"fish/v1+gone/v1": first,
			"gone/v1+lamp/v1": first,
			"lamp/v1+mug/v1": first,
			"lamp/v1+drawing/v1": first,
			"mug/v1+mug/v0": first,
		};
		expect(readDrafts({ ...good, ...bad }, items, true)).toEqual({
			...good,
			"fish/v1": { ...old, reasons: [] },
		});
		expect(Object.keys(readDrafts(good, items, false))).toEqual(["fish/v1", "drawing/v1"]);
		expect(readDrafts(undefined, items, true)).toEqual({});
	});
});

it("keeps the answers from before pairs", async () => {
	await reset();
	await applyD1Migrations(env.DB, env.MIGRATIONS.slice(0, 2));
	await env.DB.batch(
		[
			"INSERT INTO types VALUES ('merch', 'Merch', '', 1, '[]')",
			`INSERT INTO items (id, type, slug, title, kind, is_on_sale, owner_note, visibility)
				VALUES (1, 'merch', 'fish', 'Fish', 'Shirt', 0, '', 'public')`,
			`INSERT INTO versions (id, item_id, key, number, made, about, details, media, picks,
				picks_label, is_held) VALUES (1, 1, 'v1', 1, '2026-12-01', '', '', '[]', '[]', '', 0)`,
			`INSERT INTO people (id, name, stop_token, created_at, seen_at) VALUES (1, 'Sam', 'x', 1, 1)`,
			`INSERT INTO feedback (version_id, person_id, is_confirmed, value, picks, note, status,
				approved_at, created_at, updated_at)
				VALUES (1, 1, 1, 'love', '["Teeth"]', 'Nice', 'approved', 5, 1, 1)`,
		].map((sql) => env.DB.prepare(sql)),
	);
	await applyD1Migrations(env.DB, env.MIGRATIONS);
	const world = openWorld();
	expect((await world.openDevice().items()).items[0]?.versions[0]?.productPhoto).toBe(false);
	expect(await results(world)).toMatchObject({
		items: [{ versions: [{ answers: [{ picks: ["Teeth"], note: "Nice", reasons: [] }] }] }],
	});
});
