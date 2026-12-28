import { afterEach, expect, it, vi } from "vitest";
import { item, love, openWorld } from "./world.ts";

afterEach(() => {
	vi.unstubAllGlobals();
});

it.each([
	["Player1 Player1️⃣राम रामेश्वर", "Player1️⃣रामेश्वर", "[name]"],
	["राम रामानंद नंदिनी", "रामानंदिनी", "[name]"],
	["रामेराम", "रामेरामेराम", "[name]"],
	[
		"Sam 小明 Player1",
		"♡\uFE0FSam 不错。\uFE00小明 Player1\uFE0F\u20E3 ℹ️Sam 1️⃣Sam 1Sam",
		"♡\uFE0F[name] 不错。\uFE00[name] [name]\uFE0F\u20E3 ℹ️[name] 1️⃣[name] 1Sam",
	],
])("hides %s in approved notes and Rick's comments", async (name, note, hidden) => {
	const world = openWorld();
	await world.publish("fish", item("Fish"));
	await world.show("public", ["fish"]);
	const answers = { "fish/v1": { ...love, note } };
	const submitted = await world.openDevice().submit(answers, { name });
	expect(submitted.status).toBe(200);
	expect((await world.decide("approve", { note })).status).toBe(303);

	const response = await world.agent("/results/merch/fish");
	expect(response.status).toBe(200);
	expect(await response.json()).toMatchObject({
		items: [{ versions: [{ answers: [{ note: hidden, rickAdds: hidden }] }] }],
	});
});
