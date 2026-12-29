import { afterEach, expect, it, vi } from "vitest";
import { item, love, no, openWorld } from "./world.ts";

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.resetModules();
});

class Element extends EventTarget {
	textContent = "";
	value = "";
	disabled = false;
	open = false;
	classList = { toggle() {} };
	append() {}
	replaceChildren() {}
	setAttribute() {}
	focus() {}
	querySelector() {
		return this;
	}
	showModal() {
		this.open = true;
	}
	onclick?(): void;
	click() {
		if (!this.disabled) this.onclick?.();
	}
}

async function openItem(slug: string) {
	const world = openWorld();
	await world.publish("fish", item("Fish"));
	await world.publish("lamp", item("Lamp"));
	await world.publish("mug", item("Mug"));
	await world.show("public", ["fish", "lamp", "mug"]);
	const guest = world.openDevice();
	expect(await guest.submit({ "fish/v1": no })).toMatchObject({ status: 200 });

	const location = new URL(`https://feedback.two.gg/merch/${slug}?hide=1`);
	const page = await guest.go(location.href);
	expect(await page.text()).toContain('src="/items.js"');
	const root = Object.assign(new Element(), { dataset: { type: "merch", title: "Merch" } });
	const buttons: Element[] = [];
	const document = {
		title: "",
		body: new Element(),
		querySelector: () => root,
		createElement(tag: string) {
			const element = new Element();
			if (tag === "button") buttons.push(element);
			return element;
		},
	};
	const events = new EventTarget();
	vi.stubGlobal("document", document);
	vi.stubGlobal("addEventListener", events.addEventListener.bind(events));
	vi.stubGlobal("matchMedia", () => new EventTarget());
	vi.stubGlobal("Image", class {});
	vi.stubGlobal("localStorage", { getItem: () => null, setItem() {} });
	vi.stubGlobal("location", location);
	vi.stubGlobal("history", {
		replaceState(_state: unknown, _title: string, url: string) {
			location.href = new URL(url, location).href;
		},
	});
	let saved: Promise<Response> | undefined;
	vi.stubGlobal("fetch", (path: string, init?: RequestInit) => {
		const response = guest.go(path, init);
		if (init?.method === "POST") saved = response;
		return response;
	});
	// @ts-expect-error The browser's files have no types.
	await import("../public/items.js");
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	const press = (key: string) => events.dispatchEvent(Object.assign(new Event("keydown"), { key }));
	return {
		title: document.title,
		next: buttons.find((button) => button.textContent === "Next"),
		async moveAndAnswer() {
			press("ArrowRight");
			press("1");
			vi.runOnlyPendingTimers();
			expect((await saved)?.status).toBe(200);
			return { address: location.pathname + location.search, answers: (await guest.items()).mine };
		},
	};
}

it("ArrowRight moves to the next visible item and the number key answers it", async () => {
	const page = await openItem("lamp");
	expect(page.title).toBe("Lamp · TWO Feedback");
	expect(page.next?.disabled).toBe(false);
	expect(await page.moveAndAnswer()).toEqual({
		address: "/merch/mug?hide=1",
		answers: { "fish/v1": no, "mug/v1": love },
	});
});

it("bug 56b7d9eb: when Next is disabled, ArrowRight leaves the next answer on the open item", async () => {
	const page = await openItem("fish");
	expect(page.title).toBe("Fish · TWO Feedback");
	expect(page.next?.disabled).toBe(true);
	expect(await page.moveAndAnswer()).toEqual({
		address: "/merch/fish?hide=1",
		answers: { "fish/v1": love },
	});
});
