import { env } from "cloudflare:workers";
import { afterEach, assert, beforeEach, expect, it, vi } from "vitest";
import { replaceCatalog } from "../src/catalog.ts";
import { openWorld, photos } from "./world.ts";

type World = ReturnType<typeof openWorld>;
let guest: ReturnType<World["openDevice"]>;
let failNextRead: boolean;

async function openFish() {
	const element = () => ({
		append() {},
		replaceChildren() {},
		setAttribute() {},
		addEventListener() {},
		classList: { toggle() {} },
		showModal() {},
		querySelector: () => ({ focus() {} }),
		value: "",
		textContent: "",
		hidden: false,
		onclick() {},
	});
	const buttons: ReturnType<typeof element>[] = [];
	vi.stubGlobal("document", {
		body: element(),
		querySelector: () => ({ ...element(), dataset: { type: "merch", title: "Merch" } }),
		createElement(tag: string) {
			const node = element();
			if (tag === "button") buttons.push(node);
			return node;
		},
	});
	vi.stubGlobal("location", new URL("/merch/fish", env.SITE_URL));
	vi.stubGlobal("history", { replaceState() {} });
	vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {} }));
	vi.stubGlobal("addEventListener", () => {});
	vi.resetModules();
	// @ts-expect-error The browser's files have no types.
	await import("../public/items.js");
	return buttons.find((button) => button.textContent === "Clear selections" && !button.hidden);
}

beforeEach(async () => {
	const world = openWorld();
	await replaceCatalog(env.DB, [
		{ id: 5, title: "Crew Tee", brand: "Sample", images: ["https://images.printify.com/5"] },
	]);
	await world.publish("fish", photos("Fish"));
	await world.show("public", ["fish"]);
	guest = world.openDevice();
	const details = {
		name: "Sam",
		email: "sam@example.com",
		updates: false,
		mayTakePart: true,
		turnstile: "test",
	};
	const saved = await guest.go("/api/feedback/merch", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ interests: { fish: ["t-shirt"] }, details }),
	});
	expect(saved.status).toBe(200);

	vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
	failNextRead = false;
	const entries: Record<string, string> = {};
	vi.stubGlobal(
		"localStorage",
		Object.assign(entries, {
			getItem(key: string) {
				if (failNextRead && key in entries) {
					failNextRead = false;
					throw new DOMException("Temporary storage read failure", "UnknownError");
				}
				return entries[key] ?? null;
			},
			setItem(key: string, value: string) {
				entries[key] = value;
			},
			removeItem(key: string) {
				delete entries[key];
			},
		}),
	);
	vi.stubGlobal("fetch", guest.go);
	const clear = await openFish();
	assert.isDefined(clear);
	// Lose the connection, then close the tab before the next retry.
	vi.stubGlobal("fetch", async () => {
		throw new TypeError("Offline");
	});
	clear.onclick();
	await vi.runOnlyPendingTimersAsync();
	vi.clearAllTimers();
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

async function revisit() {
	const requests: Promise<Response>[] = [];
	vi.stubGlobal("fetch", (path: string, init?: RequestInit) => {
		const request = guest.go(path, init);
		requests.push(request);
		return request;
	});
	await openFish();
	await vi.runOnlyPendingTimersAsync();
	await Promise.all(requests);
}

async function interestsAfterReturning() {
	await revisit();
	// Give a deferred retry another visit with working storage.
	await revisit();
	const page = await (await guest.go("/api/items/merch")).json<{ interests: object }>();
	return page.interests;
}

it("retries an unsent product withdrawal on return", async () => {
	expect(await interestsAfterReturning()).toEqual({});
});

it("bug 36a2b9d9: retries the withdrawal even if the first storage read fails", async () => {
	failNextRead = true;
	expect(await interestsAfterReturning()).toEqual({});
});
