import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { item, love, openWorld } from "./world.ts";

const answers = { "fish/v1": love };

const failures = [
	{ label: "a string", reason: "synthetic-secret" },
	{
		label: "an error with a custom name",
		reason: Object.assign(new Error("synthetic-secret"), { name: "SyntheticName" }),
	},
	{
		label: "an object that can't become a string",
		reason: {
			name: "SyntheticName",
			toString() {
				throw new Error("synthetic-secret");
			},
		},
	},
];

/** Everything the site logs from now on, whichever console method it uses. */
function readLogs() {
	const logs: unknown[][] = [];
	for (const method of ["debug", "log", "info", "warn", "error"] as const) {
		vi.spyOn(console, method).mockImplementation((...given) => void logs.push(given));
	}
	return logs;
}

async function openShop() {
	const world = openWorld();
	await world.publish("fish", item("Fish"));
	await world.show("public", ["fish"]);
	await world.dash("/settings", { emails: "on" });
	return world;
}

beforeEach(() => {
	vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe.each(failures)("when a delivery fails with $label", ({ reason }) => {
	it("logs only which batch Poppy didn't get, and sends that batch again", async () => {
		const world = await openShop();
		await world.openDevice().submit(answers);
		await world.decide("approve");
		world.outside.beforePoppy = () => Promise.reject(reason);
		const logs = readLogs();
		await world.tick(16);
		const batch = await env.DB.prepare("SELECT id, delivered_at, attempts FROM batches").first();
		expect(batch).toEqual({ id: expect.any(String), delivered_at: null, attempts: 0 });
		expect(logs).toStrictEqual([
			["The batch was not delivered", batch?.id],
			["The batch was not accepted", batch?.id, undefined],
		]);

		world.outside.beforePoppy = async () => {};
		await world.tick(5);
		expect(world.hooks).toEqual([{ batch: batch?.id, type: "merch" }]);
		expect(await env.DB.prepare("SELECT delivered_at, attempts FROM batches").first()).toEqual({
			delivered_at: Date.now(),
			attempts: 1,
		});
	});

	it("logs only that the confirm email failed, and saves the answers without it", async () => {
		const world = await openShop();
		const sam = world.openDevice();
		world.outside.afterMail = () => Promise.reject(reason);
		const logs = readLogs();
		expect(await sam.submit(answers)).toEqual({ status: 200, emailed: false });
		expect(world.mails).toHaveLength(1);
		expect(logs).toStrictEqual([["The confirm email was not sent"]]);
		expect((await sam.items()).mine).toEqual(answers);
	});
});
