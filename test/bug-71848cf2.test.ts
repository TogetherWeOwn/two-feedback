import { afterEach, expect, it, vi } from "vitest";
import { item, openWorld } from "./world.ts";

afterEach(() => {
	vi.unstubAllGlobals();
});

async function checkRevision(kind: string) {
	const world = openWorld();
	const work = item("Fox", 2, { kind });
	const revision = work.versions[1];
	if (!revision) throw new Error("Missing second version");
	revision.productKind = kind;

	const withoutNotes = await world.publish("fox", {
		...work,
		versions: work.versions.map((v) => ({ ...v, changed: undefined, why: undefined })),
	});

	expect((await world.publish("fox", work)).status).toBe(200);
	expect((await world.show("public", ["fox"])).status).toBe(303);
	const { items } = await world.openDevice().items();
	expect({ withoutNotes: withoutNotes.status, versions: items[0]?.versions }).toMatchObject({
		withoutNotes: 400,
		versions: [
			{ ref: "fox/v2", isCurrent: true },
			{ ref: "fox/v1", isCurrent: false },
		],
	});
}

it("requires revision notes and shows only the newest version as current for the same product", () =>
	checkRevision("Beanie"));

it("bug 71848cf2: matching padded product names still require notes and have one current version", () =>
	checkRevision(" Beanie "));
