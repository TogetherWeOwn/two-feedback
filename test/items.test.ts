import { afterEach, describe, expect, it, vi } from "vitest";
import { item, love, no, openWorld } from "./world.ts";

afterEach(() => {
	vi.unstubAllGlobals();
});

async function openShop() {
	const world = openWorld();
	await world.publish("fish", item("Fish", 3, { ownerNote: "You said no to this one." }));
	await world.publish("lamp", item("Lamp"));
	await world.show("public", ["fish", "lamp"]);
	return world;
}

describe("a type's page", () => {
	it("has every item once, with its versions from newest to oldest", async () => {
		const { items } = await (await openShop()).openDevice().items();
		expect(items.map(({ id }) => id)).toEqual(["fish", "lamp"]);
		expect(items[0]?.versions.map(({ ref, name }) => [ref, name])).toEqual([
			["fish/v3", "Newest"],
			["fish/v2", "Version 2"],
			["fish/v1", "First version"],
		]);
		expect(items[0]?.versions[0]).toMatchObject({
			changed: "What changed in v3",
			why: "Why v3 changed",
		});
	});

	it("has one address, and one for each item", async () => {
		const device = (await openShop()).openDevice();
		expect((await device.go("/merch")).status).toBe(200);
		expect(await (await device.go("/merch/fish")).text()).toContain("<title>Fish · TWO Feedback");
		expect((await device.go("/merch/")).status).toBe(200);
	});

	it("shows only what a guest may see, one item at a time", async () => {
		const world = await openShop();
		await world.show("private", ["fish"]);
		const device = world.openDevice();
		expect((await device.items()).items.map(({ id }) => id)).toEqual(["lamp"]);
		expect((await device.go("/merch/fish")).status).toBe(404);
		expect(await device.submit({ "fish/v1": love })).toMatchObject({ status: 409 });
		const rick = await (await world.openAsRick()).items();
		expect(rick.items.map(({ id, visibility }) => [id, visibility])).toEqual([
			["fish", "private"],
			["lamp", "public"],
		]);
	});

	it("tells nobody but Rick who can see an item or what Rick said about it", async () => {
		const world = await openShop();
		expect(JSON.stringify(await world.openDevice().items())).not.toMatch(/You said no|visibility/);
		expect((await (await world.openAsRick()).items()).items[0]?.said).toBe(
			"You said no to this one.",
		);
	});

	it("counts what is left on the home page", async () => {
		const device = (await openShop()).openDevice();
		expect(await (await device.go("/")).text()).toContain("2 things");
		// An answer to an older version doesn't finish an item.
		await device.submit({ "fish/v1": no });
		expect(await (await device.go("/")).text()).toContain("2 things");
		await device.answer({ "fish/v3": love });
		expect(await (await device.go("/")).text()).toContain("1 of 2 left");
		await device.answer({ "lamp/v1": love });
		expect(await (await device.go("/")).text()).toContain("All 2 answered");
	});

	it("takes a separate vote on each version", async () => {
		const world = await openShop();
		await world.openDevice().submit({ "fish/v3": love, "fish/v1": no });
		await world.decide("approve");
		expect(await (await world.agent("/results/merch/fish")).json()).toMatchObject({
			items: [
				{
					item: "merch/fish",
					versions: [
						{ version: "v3", isNewest: true, counts: { "I love it": 1, "Not for me": 0 } },
						{ version: "v1", isNewest: false, counts: { "I love it": 0, "Not for me": 1 } },
					],
				},
			],
		});
	});
});

describe("publishing", () => {
	it("lets a guest open a picture named webp without a dot", async () => {
		const world = openWorld();
		const work = item("Fish");
		const [version] = work.versions;
		if (version) version.media = [{ src: "webp", alt: "A fish" }];
		await world.publish("fish", work);
		await world.show("public", ["fish"]);
		const device = world.openDevice();
		const address = (await device.items()).items[0]?.versions[0]?.media[0]?.src ?? "";
		const picture = await device.go(address);
		expect(picture.status).toBe(200);
		expect(await picture.text()).toBe("fish webp");
	});

	it("starts private and stays the way Rick set it", async () => {
		const world = openWorld();
		await world.publish("fish", item("Fish"));
		const device = world.openDevice();
		expect((await device.go("/merch")).status).toBe(404);
		await world.publish("fish", item("Fish", 2));
		await world.show("public", ["fish"]);
		expect((await device.items()).items[0]?.versions).toHaveLength(2);
		await world.publish("fish", item("A better fish", 2));
		expect((await device.items()).items[0]?.title).toBe("A better fish");
	});

	it("keeps a new version of something people can see for Rick, until Rick shows it", async () => {
		const world = await openShop();
		const device = world.openDevice();
		await device.submit({ "lamp/v1": love });
		await world.publish("lamp", item("Lamp", 2));
		const seen = async (who: typeof device) =>
			(await who.items()).items.find(({ id }) => id === "lamp")?.versions.map(({ ref }) => ref);
		const rick = await world.openAsRick();
		expect(await seen(device)).toEqual(["lamp/v1"]);
		expect(await seen(rick)).toEqual(["lamp/v2", "lamp/v1"]);
		expect(await (await device.go("/")).text()).toContain("1 of 2 left");
		expect(await device.answer({ "lamp/v2": love })).toMatchObject({ status: 409 });
		const picture = (await rick.items()).items.find(({ id }) => id === "lamp")?.versions[0]
			?.media[0]?.src;
		expect((await device.go(picture ?? "")).status).toBe(404);

		expect(await (await world.dash("/")).text()).toContain("What changed in v2");
		await world.publish("lamp", item("Lamp", 3));
		// Rick was looking at version 2 when version 3 arrived.
		await world.dash("/works/merch/lamp/show", { upto: "2", back: "/" });
		expect(await seen(device)).toEqual(["lamp/v2", "lamp/v1"]);
		expect((await device.go(picture ?? "")).status).toBe(200);
		expect(await (await device.go("/")).text()).toContain("2 things");
	});

	it("keeps the answers when an item gets a new version or a better name", async () => {
		const world = await openShop();
		const device = world.openDevice();
		await device.submit({ "lamp/v1": love });
		await world.publish("lamp", item("A better lamp", 2));
		await world.dash("/works/merch/lamp/show", { upto: "2" });
		expect((await device.items()).mine).toEqual({ "lamp/v1": love });
		await world.decide("approve");
		expect(await (await world.agent("/results/merch/lamp")).json()).toMatchObject({
			items: [{ title: "A better lamp", versions: [{ version: "v1", isNewest: false }] }],
		});
	});

	it("drops a version only while nobody has answered it", async () => {
		const world = await openShop();
		expect((await world.publish("fish", item("Fish", 2))).status).toBe(200);
		await world.openDevice().submit({ "fish/v2": love });
		expect((await world.publish("fish", item("Fish", 1))).status).toBe(409);
	});

	it("refuses a type that would hide one of our own pages", async () => {
		expect((await openWorld().publish("fish", item("Fish"), "privacy")).status).toBe(400);
	});

	it("needs the key", async () => {
		expect((await openWorld().openDevice().go("/agent/batches")).status).toBe(401);
	});
});
