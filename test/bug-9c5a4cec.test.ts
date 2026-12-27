import { afterEach, assert, expect, it, vi } from "vitest";
import { item, openWorld } from "./world.ts";

afterEach(() => {
	vi.unstubAllGlobals();
});

async function publishRevision() {
	const world = openWorld();
	const guest = world.openDevice();
	const fish = item("Fish", 2);
	const lamp = item("Lamp");
	const [first, revision] = fish.versions;
	const [other] = lamp.versions;
	assert(first && revision && other);
	first.made = "2026-12-01";
	other.made = "2026-12-02";
	revision.made = "2026-12-03";

	await world.publish("fish", { ...fish, versions: [first] });
	await world.publish("lamp", lamp);
	await world.show("public", ["fish", "lamp"]);

	async function cover() {
		const home = await guest.go("/");
		expect(home.status).toBe(200);
		let src = "";
		await new HTMLRewriter()
			.on('a[href="/merch"] img', {
				element(img) {
					src = img.getAttribute("src") ?? "";
				},
			})
			.transform(home)
			.text();
		assert(src);
		const image = await guest.go(src);
		expect(image.status).toBe(200);
		// world.publish uses the slug and file path as the image bytes.
		return new TextDecoder().decode(await image.arrayBuffer());
	}

	expect(await cover()).toBe("lamp v1/1.webp");
	const published = await world.publish("fish", fish);
	expect(await published.json()).toMatchObject({ isHeld: true });
	const heldCover = await cover();
	return { world, cover, heldCover };
}

it("shows the new Fish picture on the guest homepage once Rick releases it", async () => {
	const { world, cover } = await publishRevision();
	await world.dash("/works/merch/fish/show", { upto: "2" });
	expect(await cover()).toBe("fish v2/1.webp");
});

it("bug 9c5a4cec: guests keep seeing Lamp on the homepage while the Fish revision is held", async () => {
	const { heldCover } = await publishRevision();
	expect(heldCover).toBe("lamp v1/1.webp");
});
