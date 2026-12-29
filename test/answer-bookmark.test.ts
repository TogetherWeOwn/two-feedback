import { afterEach, expect, it, vi } from "vitest";
import { item, nothing, openWorld } from "./world.ts";

afterEach(() => {
	vi.unstubAllGlobals();
	vi.resetModules();
});

// Keep the links a guest can follow after the page applies the bookmarked filter.
class PageElement extends EventTarget {
	href = "";
	children: PageElement[] = [];
	classList = { toggle() {} };
	setAttribute() {}

	append(...nodes: (PageElement | string)[]) {
		this.children.push(...nodes.filter((node) => typeof node !== "string"));
	}

	replaceChildren(...nodes: PageElement[]) {
		this.children = nodes;
	}

	get links(): string[] {
		return this.href ? [this.href] : this.children.flatMap((child) => child.links);
	}
}

it.each(["Rent", "pick"])("reopens a Buy bookmark when Lamp's label is %s", async (lampLabel) => {
	const world = openWorld();
	for (const [title, value, label] of [
		["Fish", "pick", "Buy"],
		["Lamp", "lease", lampLabel],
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
		"lamp/v1": { ...nothing, value: "lease" },
	});
	expect(saved.status).toBe(200);

	const root = Object.assign(new PageElement(), { dataset: { type: "merch", title: "Merch" } });
	vi.stubGlobal("document", {
		querySelector: () => root,
		createElement: () => new PageElement(),
		body: new PageElement(),
	});
	vi.stubGlobal("location", new URL("https://feedback.two.gg/merch?show=is-pick"));
	vi.stubGlobal("localStorage", { getItem: () => null });
	vi.stubGlobal("matchMedia", () => new EventTarget());
	vi.stubGlobal("addEventListener", () => {});
	vi.stubGlobal("fetch", guest.go);
	// @ts-expect-error The browser's files have no types.
	await import("../public/items.js");

	expect(root.links).toEqual(["/merch/fish"]);
});
