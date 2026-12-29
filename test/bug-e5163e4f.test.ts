import { afterEach, expect, it, vi } from "vitest";
import { item, nothing, openWorld } from "./world.ts";

afterEach(() => {
	vi.unstubAllGlobals();
	vi.resetModules();
});

// Keep the elements rendered by the page so we can use its select and read the grid.
class PageElement extends EventTarget {
	children: PageElement[] = [];
	dataset: Record<string, string | null> = {};
	textContent = "";
	value = "";
	declare onchange: () => void;
	classList = { toggle() {} };
	attributes = new Map<string, string>();

	constructor(readonly tag: string) {
		super();
	}

	setAttribute(name: string, value: string) {
		this.attributes.set(name, value);
	}

	append(...nodes: (PageElement | string)[]) {
		this.children.push(...nodes.filter((node) => typeof node !== "string"));
	}

	replaceChildren(...nodes: PageElement[]) {
		this.children = nodes;
	}

	all(tag: string): PageElement[] {
		return this.children.flatMap((child) => (child.tag === tag ? [child] : child.all(tag)));
	}
}

async function guestWithAnswers(rentValue: string) {
	const world = openWorld();
	for (const [title, value, label] of [
		["Fish", "pick", "Buy"],
		["Lamp", rentValue, "Rent"],
	] as const) {
		const work = item(title);
		for (const version of work.versions) {
			version.options = [
				{ value, label, tone: "good" },
				{ value: "pass", label: "Pass", tone: "bad" },
			];
		}
		expect((await world.publish(title.toLowerCase(), work)).status).toBe(200);
	}
	await world.show("public", ["fish", "lamp"]);
	const guest = world.openDevice();
	const saved = await guest.submit({
		"fish/v1": { ...nothing, value: "pick" },
		"lamp/v1": { ...nothing, value: rentValue },
	});
	expect(saved.status).toBe(200);
	return guest;
}

async function answerFilters(rentValue: string) {
	const guest = await guestWithAnswers(rentValue);
	const root = new PageElement("div");
	const page = await guest.go("/merch");
	const html = await new HTMLRewriter()
		.on("#items", {
			element(el) {
				root.dataset.type = el.getAttribute("data-type");
				root.dataset.title = el.getAttribute("data-title");
			},
		})
		.transform(page)
		.text();
	expect(html).toContain("/items.js");
	vi.stubGlobal("document", {
		querySelector: () => root,
		createElement: (tag: string) => new PageElement(tag),
		body: new PageElement("body"),
	});
	vi.stubGlobal("location", new URL("https://feedback.two.gg/merch"));
	vi.stubGlobal("history", { replaceState() {} });
	vi.stubGlobal("localStorage", { getItem: () => null, setItem() {} });
	vi.stubGlobal("matchMedia", () => new EventTarget());
	vi.stubGlobal("addEventListener", () => {});
	vi.stubGlobal("fetch", guest.go);
	// @ts-expect-error The browser's files have no types.
	await import("../public/items.js");

	const pressed = root
		.all("button")
		.filter((button) => button.attributes.get("aria-pressed") === "true");
	expect(pressed.map((button) => button.textContent)).toEqual(["Buy", "Rent"]);
	const matches: Record<string, string[]> = {};
	for (const select of root.all("select")) {
		for (const option of select.all("option")) {
			if (!option.textContent.startsWith("My answer: ")) continue;
			select.value = option.value;
			select.onchange();
			matches[option.textContent] = root
				.all("article")
				.flatMap((card) => card.all("strong").map((title) => title.textContent));
		}
	}
	return matches;
}

const expected = {
	"My answer: Buy": ["Fish"],
	"My answer: Rent": ["Lamp"],
	"My answer: Pass": [],
};

it("filters saved answers when Buy and Rent have distinct values", async () => {
	expect(await answerFilters("rent")).toEqual(expected);
});

it("bug e5163e4f: Buy and Rent show only their own items even when they share a value", async () => {
	expect(await answerFilters("pick")).toEqual(expected);
});
