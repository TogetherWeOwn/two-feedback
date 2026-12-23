import { createScheduledController } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
	catalogImage,
	catalogOf,
	normalizeCatalog,
	refreshCatalog,
	replaceCatalog,
} from "../src/catalog.ts";
import { countAnswered } from "../src/feedback.ts";
import worker from "../src/index.ts";
import { currentVersions, itemsOf, OWNER } from "../src/items.ts";
import { love, openWorld, photos } from "./world.ts";

// Official v1 schema, including the punctuation in Printify's documented titles.
const catalog = [
	{
		id: 5,
		title: "Men's Cotton Crew Tee",
		description: "",
		brand: "Next Level",
		model: "3600",
		images: ["https://images.printify.com/5a2ffc81b8e7e3656268fb44"],
	},
	{
		id: 9,
		title: "Women's Favorite Tee",
		description: "",
		brand: "Bella+Canvas",
		model: "6004",
		images: ["https://images.printify.com/5a2ffeeab8e7e364d660836f"],
	},
	{
		id: 10,
		title: "Women's Flowy Racerback Tank",
		brand: "Bella+Canvas",
		images: ["https://images.printify.com/5a27eb68b8e7e364d6608322"],
	},
	{
		id: 9999,
		title: "A New & Unusual Product",
		brand: "Sample",
		images: ["https://images.printify.com/example"],
	},
];
let world: ReturnType<typeof openWorld>;
beforeEach(async () => {
	world = openWorld();
	await replaceCatalog(env.DB, catalog);
});
afterEach(() => vi.restoreAllMocks());
const picks = (keys: string[]) => ({ interests: { fish: keys } });
const details = {
	name: "Sam",
	email: "sam@example.com",
	updates: false,
	mayTakePart: true,
	turnstile: "test",
};
async function post(device: ReturnType<typeof world.openDevice>, body: object, type = "merch") {
	return device.go(`/api/feedback/${type}`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	});
}
async function setup() {
	await world.publish("fish", photos("Fish", 2));
	await world.show("public", ["fish"]);
}
const rows = async () => (await env.DB.prepare("SELECT * FROM feedback ORDER BY id").all()).results;

it("normalizes real punctuation, stable grouped IDs and an unmatched fallback", () => {
	const groups = normalizeCatalog(catalog);
	expect(groups.find((p) => p.key === "t-shirt")?.blueprintIds).toEqual([5, 9]);
	expect(groups.find((p) => p.key === "tank")?.name).toBe("Tank top");
	expect(groups.find((p) => p.key === "blueprint-9999")?.search).toContain("Unusual");
	expect(normalizeCatalog(catalog.toReversed())).toEqual(groups);
});

it("interest alone restores, approves, batches, edits and clears without touching version answers", async () => {
	await setup();
	const guest = world.openDevice();
	expect((await post(guest, { ...picks(["t-shirt", "t-shirt"]), details })).status).toBe(200);
	expect(await rows()).toMatchObject([
		{ version_id: null, interest_item_id: 1, picks: '["t-shirt"]', status: "waiting" },
	]);
	const page = await (await guest.go("/api/items/merch")).json<{ interests: object }>();
	expect(page.interests).toEqual({ fish: ["t-shirt"] });
	expect(await (await world.dash("/")).text()).toContain("T-shirt");
	await world.decide("approve");
	await guest.answer({ "fish/v1": love });
	await world.decide("approve");
	const before = (await rows()).find((r) => r.version_id !== null);
	await world.dash("/works/merch/send", {});
	const batches = await (await world.agent("/batches")).json<{ batches: { id: string }[] }>();
	const batch = await (await world.agent(`/batches/${batches.batches[0]?.id}`)).json<{
		items: { productInterest: unknown }[];
	}>();
	expect(batch.items[0]?.productInterest).toEqual([
		{
			key: "t-shirt",
			productType: "T-shirt",
			approvedCount: 1,
			blueprintIds: [5, 9],
			available: true,
		},
	]);
	const approved = (await rows()).find((r) => r.version_id === null);
	await post(guest, picks(["t-shirt"]));
	expect((await rows()).find((r) => r.version_id === null)).toEqual(approved);
	await post(guest, picks(["tank"]));
	expect((await rows()).find((r) => r.version_id === null)).toMatchObject({
		status: "waiting",
		batch_id: null,
	});
	expect((await rows()).find((r) => r.version_id !== null)).toMatchObject({
		...before,
		batch_id: batches.batches[0]?.id,
	});
	expect(
		(
			await (
				await world.agent(`/batches/${batches.batches[0]?.id}`)
			).json<{ items: { productInterest: unknown[] }[] }>()
		).items[0]?.productInterest,
	).toEqual([]);
	await post(guest, picks([]));
	expect((await rows()).filter((r) => r.version_id === null)).toHaveLength(0);
	expect((await rows()).filter((r) => r.version_id !== null)).toHaveLength(1);
});

it("confirms interest-only devices, trusts future edits, and deletes their feedback", async () => {
	await setup();
	await env.DB.prepare("INSERT INTO settings VALUES ('emails', 'on')").run();
	const guest = world.openDevice();
	await post(guest, { ...picks(["tank"]), details });
	const link = world.linkFor(details.email);
	expect(link).toContain("/in/");
	await guest.open(link);
	expect(await rows()).toMatchObject([{ is_confirmed: 1, status: "waiting" }]);
	await world.decide("trust");
	await post(guest, picks(["t-shirt"]));
	expect(await rows()).toMatchObject([{ is_confirmed: 1, status: "approved" }]);
	await guest.go("/you/delete", { method: "POST" });
	expect(await rows()).toEqual([]);
});

it("keeps private, held-only, non-merch and blocked submissions out", async () => {
	await world.publish("fish", photos("Fish"));
	const guest = world.openDevice();
	expect((await post(guest, { ...picks(["tank"]), details })).status).toBe(404);
	await world.show("public", ["fish"]);
	expect((await post(guest, { ...picks(["invented"]), details })).status).toBe(409);
	await env.DB.prepare("UPDATE versions SET is_held = 1").run();
	expect((await post(guest, { ...picks(["tank"]), details })).status).toBe(404);
	await env.DB.prepare("UPDATE versions SET is_held = 0").run();
	await post(guest, { ...picks(["tank"]), details });
	await env.DB.prepare("UPDATE people SET is_blocked = 1").run();
	expect((await post(guest, picks(["t-shirt"]))).status).toBe(403);
	await world.publish("fish", photos("Fish"), "art");
	await world.show("public", ["fish"], "art");
	expect((await post(guest, { ...picks(["tank"]), details }, "art")).status).toBe(409);
});

it("retains unavailable selections, lets their owner remove them, and rejects new retired picks", async () => {
	await setup();
	const guest = world.openDevice();
	await post(guest, { ...picks(["t-shirt"]), details });
	await replaceCatalog(env.DB, [catalog[2]]);
	expect((await catalogOf(env.DB)).find((p) => p.key === "t-shirt")).toMatchObject({
		available: false,
		blueprintIds: [],
	});
	expect((await post(guest, picks(["t-shirt", "tank"]))).status).toBe(200);
	expect((await post(world.openDevice(), { ...picks(["t-shirt"]), details })).status).toBe(409);
	await post(guest, picks(["tank"]));
	expect(await rows()).toMatchObject([{ picks: '["tank"]' }]);
});

it("labels existing versions without changing IDs, content, visibility or feedback; keeps both products current", async () => {
	await setup();
	const rick = await world.openAsRick();
	await rick.answer({ "fish/v1": love });
	const before = (await env.DB.prepare("SELECT * FROM versions ORDER BY id").all()).results;
	const feedback = await rows();
	expect(
		(
			await world.agent("/items/merch/fish/products", {
				method: "PATCH",
				body: JSON.stringify({ v1: "Beanie", v2: "Headband" }),
			})
		).status,
	).toBe(200);
	const after = (await env.DB.prepare("SELECT * FROM versions ORDER BY id").all()).results;
	expect(after.map(({ product_kind, ...v }) => v)).toEqual(
		before.map(({ product_kind, ...v }) => v),
	);
	expect(await rows()).toEqual(feedback);
	const [item] = await itemsOf(env.DB, OWNER, "merch");
	if (!item) throw new Error("Missing sample item");
	expect(currentVersions(item).map((v) => v.productKind)).toEqual(["Headband", "Beanie"]);
	expect(
		(await rick.answer({ "fish/v1+fish/v2": { value: "first", picks: [], note: "", reasons: [] } }))
			.status,
	).toBe(409);
	const next = photos("Fish", 3);
	next.versions.forEach((v, at) => {
		v.productKind = at === 1 ? "Headband" : "Beanie";
	});
	await world.publish("fish", next);
	const guest = world.openDevice();
	expect((await guest.items()).items[0]?.versions).toHaveLength(2);
	const [visible] = await itemsOf(env.DB, { person: null, session: null }, "merch");
	if (!visible) throw new Error("Missing visible item");
	expect(currentVersions(visible).map((v) => v.key)).toEqual(["v2", "v1"]);
	const counts = await countAnswered(env.DB, { person: null, session: null }, '["public"]');
	expect(counts.get("merch")?.answered).toBe(0);
});

it("catalog failures retain last good data and cannot block scheduled batch delivery", async () => {
	await setup();
	const rick = await world.openAsRick();
	await post(rick, picks(["tank"]));
	const original = await catalogOf(env.DB);
	for (const body of [
		[],
		{},
		[{ id: 1 }],
		[catalog[0], catalog[0]],
		[{ ...catalog[0], images: ["https://evil.test/image"] }],
	]) {
		vi.stubGlobal("fetch", async () => Response.json(body));
		expect(await refreshCatalog({ ...env, PRINTIFY_CATALOG_TOKEN: "fixture-only" })).toBe(false);
		expect(await catalogOf(env.DB)).toEqual(original);
	}
	vi.stubGlobal("fetch", async () => {
		throw new Error("offline");
	});
	expect(await refreshCatalog({ ...env, PRINTIFY_CATALOG_TOKEN: "fixture-only" })).toBe(false);
	world = openWorld();
	await world.tick(20);
	expect(world.hooks).toHaveLength(1);
});

it("refresh sends a catalog GET and image cache rejects unsafe bytes and caches safe rasters", async () => {
	const fetcher = vi.fn(async () => Response.json(catalog));
	vi.stubGlobal("fetch", fetcher);
	expect(await refreshCatalog({ ...env, PRINTIFY_CATALOG_TOKEN: "fixture-only" })).toBe(true);
	expect(fetcher.mock.calls[0]).toMatchObject([
		"https://api.printify.com/v1/catalog/blueprints.json",
		{ redirect: "manual", headers: { "User-Agent": expect.stringContaining("TWO-Feedback") } },
	]);
	vi.stubGlobal(
		"fetch",
		async () => new Response("<svg/>", { headers: { "content-type": "image/png" } }),
	);
	expect((await catalogImage(env, "t-shirt")).status).toBe(503);
	const image = vi.fn(async () => new Response(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])));
	vi.stubGlobal("fetch", image);
	expect((await catalogImage(env, "t-shirt")).status).toBe(200);
	expect((await catalogImage(env, "t-shirt")).status).toBe(200);
	expect(image).toHaveBeenCalledTimes(1);
	expect(image.mock.calls[0]).toMatchObject([expect.stringMatching(/\?s=320$/), {}]);
	expect((await catalogImage(env, "unknown")).status).toBe(404);
});

it("a catalog answer that isn't JSON is never repeated in the log", async () => {
	const log = vi.spyOn(console, "error").mockImplementation(() => {});
	vi.stubGlobal("fetch", async () => new Response("PRIVATE"));
	expect(await refreshCatalog({ ...env, PRINTIFY_CATALOG_TOKEN: "fixture-only" })).toBe(false);
	expect(log.mock.calls).toEqual([["Catalog: kept the last good one. SyntaxError"]]);
	log.mockRestore();
});

it("batch totals exclude other batches while results include all approved respondents", async () => {
	await setup();
	const a = world.openDevice(),
		b = world.openDevice();
	await post(a, { ...picks(["tank"]), details });
	await world.decide("approve");
	await world.dash("/works/merch/send", {});
	const { batches } = await (await world.agent("/batches")).json<{ batches: { id: string }[] }>();
	await post(b, { ...picks(["tank"]), details: { ...details, email: "other@example.com" } });
	await world.decide("approve");
	const result = await (await world.agent("/results/merch/fish")).json<{
		items: { productInterest: { approvedCount: number }[] }[];
	}>();
	const batch = await (await world.agent(`/batches/${batches[0]?.id}`)).json<typeof result>();
	expect(result.items[0]?.productInterest[0]?.approvedCount).toBe(2);
	expect(batch.items[0]?.productInterest[0]?.approvedCount).toBe(1);
	await world.decide("dismiss");
	await a.go("/you/delete", { method: "POST" });
	expect(
		(await (await world.agent(`/batches/${batches[0]?.id}`)).json<{ items: unknown[] }>()).items,
	).toEqual([]);
});

it("dismissed picks stay editable, stale approval cannot approve edits, and Rick sees his own picks", async () => {
	await setup();
	const guest = world.openDevice();
	await post(guest, { ...picks(["tank"]), details });
	const decide = await world.readFeedback();
	vi.setSystemTime(Date.now() + 1000);
	await post(guest, picks(["t-shirt"]));
	expect((await decide("approve")).status).toBe(409);
	await world.decide("dismiss");
	expect(await rows()).toMatchObject([{ status: "dismissed" }]);
	await post(guest, picks(["tank"]));
	expect(await rows()).toMatchObject([{ status: "waiting" }]);
	const rick = await world.openAsRick();
	await post(rick, picks(["t-shirt"]));
	expect(await (await world.dash("/")).text()).toContain("Your product picks");
	const dashboard = await (await world.dash("/works/merch/fish")).text();
	expect(dashboard).toContain("T-shirt");
	expect(dashboard).toContain("Product picks");
});

it("migration copies every old feedback field exactly", async () => {
	// Rebuild only this isolated test database at the preceding migration.
	const { reset, applyD1Migrations } = await import("cloudflare:test");
	await reset();
	await applyD1Migrations(env.DB, env.MIGRATIONS.slice(0, -1));
	await env.DB.exec(`INSERT INTO types VALUES ('merch','Merch','Sample',1,'[]');
 INSERT INTO items VALUES (1,'merch','old','Old','Shirt',NULL,0,'','public');
 INSERT INTO versions (id,item_id,key,number,made,about,details,media,picks,picks_label,is_held,is_product_photo) VALUES (1,1,'v1',1,'2026-12-01','','','[]','[]','',0,1),(2,1,'v2',2,'2026-12-02','','','[]','[]','',0,1);
 INSERT INTO feedback(id,version_id,is_confirmed,value,picks,note,status,owner_note,created_at,updated_at,opponent_id,reasons) VALUES (31,1,0,'love','[]','Keep this note','approved','Rick note',1,2,NULL,'["the joke"]'),(32,1,0,'first','[]','','waiting','',1,2,2,'[]');`);
	const before = (await env.DB.prepare("SELECT * FROM feedback ORDER BY id").all()).results;
	await applyD1Migrations(env.DB, env.MIGRATIONS);
	const after = (await env.DB.prepare("SELECT * FROM feedback ORDER BY id").all()).results;
	expect(after.map(({ interest_item_id, ...row }) => row)).toEqual(before);
});

it("merges confirmed interest across devices without duplicates or resetting a version answer", async () => {
	await setup();
	await env.DB.prepare("INSERT INTO settings VALUES ('emails','on')").run();
	const first = world.openDevice();
	await post(first, { ...picks(["tank"]), details });
	await first.open(world.linkFor(details.email));
	await first.answer({ "fish/v1": love });
	await world.decide("approve");
	const previous = (await rows()).find((r) => r.version_id !== null);
	const second = world.openDevice();
	await post(second, { ...picks(["t-shirt"]), details });
	await second.open(world.linkFor(details.email));
	expect((await rows()).filter((r) => r.interest_item_id !== null)).toMatchObject([
		{ is_confirmed: 1, picks: '["t-shirt"]' },
	]);
	expect((await rows()).find((r) => r.version_id !== null)).toEqual(previous);
});

it("batch and results choose the same latest answer when an address has two pending devices", async () => {
	await setup();
	const a = world.openDevice(),
		b = world.openDevice();
	await post(a, { ...picks(["t-shirt"]), details });
	vi.setSystemTime(Date.now() + 1000);
	await post(b, { ...picks(["tank"]), details });
	await world.decide("approve");
	await world.dash("/works/merch/send", {});
	const { batches } = await (await world.agent("/batches")).json<{ batches: { id: string }[] }>();
	const result = await (await world.agent("/results/merch")).json<{
		items: { productInterest: unknown[] }[];
	}>();
	const batch = await (await world.agent(`/batches/${batches[0]?.id}`)).json<typeof result>();
	expect(result.items[0]?.productInterest).toEqual([
		{ key: "tank", productType: "Tank top", approvedCount: 1, blueprintIds: [10], available: true },
	]);
	expect(batch.items[0]?.productInterest).toEqual(result.items[0]?.productInterest);
});

it("the 08:00 scheduled catalog outage does not block approved batch delivery", async () => {
	await setup();
	const rick = await world.openAsRick();
	await post(rick, picks(["tank"]));
	vi.setSystemTime(Date.now() + 20 * 60_000);
	const at = new Date();
	at.setUTCHours(8, 0, 0, 0);
	const prior = await catalogOf(env.DB);
	// The world rejects any unexpected catalog request; refresh must contain that failure.
	await worker.scheduled(createScheduledController({ scheduledTime: at }), {
		...env,
		PRINTIFY_CATALOG_TOKEN: "fixture-only",
	});
	expect(world.hooks).toHaveLength(1);
	expect(await catalogOf(env.DB)).toEqual(prior);
});

it("leaves out an odd product, and keeps one with hundreds of photos", async () => {
	const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
	const many = Array.from({ length: 428 }, () => catalog[0]?.images[0] ?? "");
	const good = Array.from({ length: 10 }, (_, i) => ({
		...catalog[0],
		id: 1000 + i,
		images: many,
	}));
	const odd = { ...catalog[0], id: 2000, brand: null };
	await replaceCatalog(env.DB, [...good, odd]);
	const ids = (await catalogOf(env.DB)).flatMap((p) => p.blueprintIds);
	expect(ids).toHaveLength(10);
	expect(ids).not.toContain(2000);
	expect(warn).toHaveBeenCalledWith("Catalog: left out 1 of 11 products");
	await expect(replaceCatalog(env.DB, [...good.slice(0, 8), odd])).rejects.toThrow("Too many");
});

it("fetches the first catalog without waiting for 08:00", async () => {
	const at = new Date();
	at.setUTCHours(14, 0, 0, 0);
	const fetcher = vi.fn(async () => Response.json(catalog));
	vi.stubGlobal("fetch", fetcher);
	const run = () =>
		worker.scheduled(createScheduledController({ scheduledTime: at }), {
			...env,
			PRINTIFY_CATALOG_TOKEN: "fixture-only",
		});
	await run();
	expect((await catalogOf(env.DB)).length).toBeGreaterThan(0);
	const calls = fetcher.mock.calls.length;
	await run();
	expect(fetcher.mock.calls.length).toBe(calls);
});
