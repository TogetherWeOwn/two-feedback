import { describe, expect, it } from "vitest";
import { love, no, openWorld, question, revision } from "./world.ts";

async function threeRounds() {
	const world = openWorld();
	await world.publish("round-1", [question("fish"), question("lamp")]);
	await world.publish("round-2", [revision("angler", "round-1/fish")]);
	await world.publish("round-3", [revision("a3", "round-2/angler"), question("mug")]);
	for (const slug of ["round-1", "round-2", "round-3"]) await world.show(slug, "public");
	return world;
}

describe("a design with several versions", () => {
	it("is one entry in the newest round, newest version first", async () => {
		const device = (await threeRounds()).openDevice();
		const newest = await device.round("merch/round-3");
		expect(newest.designs.map((design) => design.id)).toEqual(["a3", "mug"]);
		expect(newest.designs[0]?.versions.map(({ ref, name }) => [ref, name])).toEqual([
			["round-3/a3", "Newest"],
			["round-2/angler", "Version 2"],
			["round-1/fish", "First version"],
		]);
		expect(newest.designs[0]?.versions[0]).toMatchObject({
			changed: "What changed in a3",
			why: "Why a3 changed",
		});
	});

	it("moves out of the older rounds, which link to the newest one", async () => {
		const device = (await threeRounds()).openDevice();
		const oldest = await device.round("merch/round-1");
		expect(oldest.designs.map((design) => design.id)).toEqual(["lamp"]);
		expect(oldest.moved).toMatchObject([{ id: "fish", url: "/merch/round-3/#q=a3" }]);
	});

	it("is listed once on the index", async () => {
		const page = await (await (await threeRounds()).openDevice().go("/merch/")).text();
		expect(page.match(/class="tile"/g)).toHaveLength(3);
		expect(page).toContain("3 versions");
		expect(page).toContain("/merch/round-3/#q=a3");
		expect(page).not.toContain("#q=fish");
	});

	it("takes a separate vote on each version", async () => {
		const world = await threeRounds();
		const answers = { "round-3/a3": love, "round-1/fish": no };
		await world.openDevice().submit("merch/round-3", { answers });
		await world.decide("approve");
		const results = await (await world.agent("/results/merch/round-3")).json();
		expect(results).toMatchObject({
			designs: [
				{
					current: "round-3/a3",
					versions: [
						{
							version: "round-3/a3",
							counts: { "I love it": 1, "Not for me": 0 },
						},
						{
							version: "round-1/fish",
							counts: { "I love it": 0, "Not for me": 1 },
						},
					],
				},
			],
		});
	});

	it("opens on the newest version a guest may see, and serves only versions older than that", async () => {
		const world = await threeRounds();
		await world.show("round-3", "private");
		await world.show("round-1", "private");
		const device = world.openDevice();
		const { designs } = await device.round("merch/round-2");
		expect(designs[0]?.versions.map((version) => version.ref)).toEqual([
			"round-2/angler",
			"round-1/fish",
		]);
		const old = await device.go(`/merch/round-2/${designs[0]?.versions[1]?.image}`);
		expect(await old.text()).toBe("round-1 img/fish.webp");
		expect((await device.go("/merch/round-2/~/round-3/a3/image")).status).toBe(404);
		expect((await device.go("/merch/round-1/img/fish.webp")).status).toBe(404);
		const form = await (await world.dash(`/rounds/${await world.idOf("round-2")}`)).text();
		expect(form).toContain("also see the earlier versions of 1 design,");
	});
});

describe("publishing", () => {
	it("keeps the answers when a round is published again", async () => {
		const world = await threeRounds();
		await world.openDevice().submit("merch/round-3", { answers: { "round-3/mug": love } });
		await world.publish("round-3", [
			revision("a3", "round-2/angler"),
			question("mug", { label: "A better name" }),
		]);
		await world.decide("approve");
		const results = await (await world.agent("/results/merch/round-3")).json();
		expect(results).toMatchObject({
			designs: [{ design: "A better name", versions: [{ counts: { "I love it": 1 } }] }],
		});
	});

	it("refuses to drop a design that has answers or a newer version", async () => {
		const world = await threeRounds();
		await world.openDevice().submit("merch/round-3", { answers: { "round-3/mug": love } });
		const response = await world.publish("round-3", [revision("a3", "round-2/angler")]);
		expect(response.status).toBe(409);
		expect((await world.publish("round-1", [question("lamp")])).status).toBe(409);
	});

	it("refuses a version of something that isn't there", async () => {
		const world = await threeRounds();
		const response = await world.publish("round-4", [revision("b1", "round-9/fish")]);
		expect(response.status).toBe(409);
	});

	it("needs the key", async () => {
		const response = await openWorld().openDevice().go("/agent/batches");
		expect(response.status).toBe(401);
	});
});
