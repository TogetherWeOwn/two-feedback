import { env } from "cloudflare:workers";
import { afterEach, expect, it, vi } from "vitest";
import { love, openWorld, photos } from "./world.ts";

afterEach(() => {
	vi.unstubAllGlobals();
});

it("keeps a comparison visible and editable when one of two older items is republished", async () => {
	const world = openWorld();
	const kind = " Beanie ";
	const fox = photos("Fox", 1, { kind });
	const owl = photos("Owl", 1, { kind });
	await world.publish("fox", fox);
	await world.publish("owl", owl);
	// Older publications kept the spaces around the item kind.
	await env.DB.prepare("UPDATE items SET kind = ? WHERE slug IN ('fox', 'owl')").bind(kind).run();
	await world.show("public", ["fox", "owl"]);

	const guest = world.openDevice();
	const ref = "fox/v1+owl/v1";
	const vote = { [ref]: { ...love, value: "first" } };
	expect((await guest.submit(vote)).status).toBe(200);
	expect((await guest.items()).mine).toEqual(vote);

	expect((await world.publish("fox", fox)).status).toBe(200);
	const { mine } = await guest.items();
	const edit = { [ref]: { ...love, value: "second" } };
	const { status } = await guest.answer(edit);
	expect({ mine, status }).toEqual({ mine: vote, status: 200 });
	expect((await guest.items()).mine).toEqual(edit);
});
