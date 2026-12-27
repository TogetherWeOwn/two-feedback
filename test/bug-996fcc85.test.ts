import { afterEach, expect, it, vi } from "vitest";
import { item, love, openWorld } from "./world.ts";

afterEach(() => {
	vi.unstubAllGlobals();
});

async function approvedNote(name: string) {
	const world = openWorld();
	await world.publish("fish", item("Fish"));
	await world.show("public", ["fish"]);
	const answer = { ...love, note: "Love the colors! राम रामेश्वर" };
	const submitted = await world.openDevice().submit({ "fish/v1": answer }, { name });
	expect(submitted.status).toBe(200);
	expect((await world.decide("approve")).status).toBe(303);

	const response = await world.agent("/results/merch/fish");
	expect(response.status).toBe(200);
	const { items } = await response.json<{
		items: { versions: { answers: { note: string }[] }[] }[];
	}>();
	return items[0]?.versions[0]?.answers[0]?.note;
}

it("hides both names in Poppy's results when the guest lists the longer name first", async () => {
	expect(await approvedNote("रामेश्वर राम")).toBe("Love the colors! [name] [name]");
});

it("bug 996fcc85: hides both names from Poppy even with the shorter name first", async () => {
	expect(await approvedNote("राम रामेश्वर")).toBe("Love the colors! [name] [name]");
});
