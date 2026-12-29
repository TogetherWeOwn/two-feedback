import { afterEach, expect, it, vi } from "vitest";
import { item, openWorld } from "./world.ts";

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.resetModules();
});

// Keep the page's elements and click handlers, without a browser or layout.
class Element extends EventTarget {
	children: Element[] = [];
	parent?: Element;
	dataset: Record<string, string> = {};
	className = "";
	textContent = "";
	value = "";
	alt = "";
	open = false;
	disabled = false;
	hidden = false;
	isConnected = true;
	onclick?: (event: Event) => void;
	classes = new Set<string>();
	classList = {
		add: (name: string) => this.classes.add(name),
		remove: (name: string) => this.classes.delete(name),
		contains: (name: string) => this.classes.has(name),
		toggle: (name: string, on: boolean) =>
			on ? this.classes.add(name) : this.classes.delete(name),
	};

	constructor(readonly tag: string) {
		super();
	}

	append(...children: (Element | string)[]) {
		for (const child of children) {
			if (typeof child === "string") continue;
			child.parent = this;
			this.children.push(child);
		}
	}
	replaceChildren(...children: Element[]) {
		this.children = [];
		this.append(...children);
	}
	replaceWith(image: Element) {
		if (!this.parent) throw new Error("Missing image parent");
		this.parent.children[this.parent.children.indexOf(this)] = image;
		image.parent = this.parent;
	}
	decode() {
		return Promise.resolve();
	}
	setAttribute() {}
	focus() {}
	showModal() {
		this.open = true;
	}
	get descendants(): Element[] {
		return this.children.flatMap((child) => [child, ...child.descendants]);
	}
	querySelector(selector: string, label?: string) {
		const found = this.descendants.find(
			(child) =>
				(child.tag === selector || `.${child.className}` === selector) &&
				(!label || child.textContent === label),
		);
		if (!found) throw new Error(`Missing ${selector} ${label ?? ""}`);
		return found;
	}
	click() {
		if (!this.onclick || this.disabled || this.hidden) throw new Error("Unavailable control");
		this.onclick(new Event("click"));
	}
}

class TestHistory {
	state: unknown = null;
	length = 1;

	pushState(state: unknown) {
		this.state = state;
		this.length++;
	}

	replaceState(state: unknown) {
		this.state = state;
	}
}

// Let the viewer finish decoding before reading the message or the displayed image.
async function displayedPicture(viewer: Element) {
	await vi.advanceTimersByTimeAsync(0);
	const stage = viewer.querySelector(".viewer-stage");
	return stage.dataset.note || stage.querySelector("img").alt;
}

async function pictureAfterNext(poster?: string) {
	const world = openWorld();
	const work = item("Rain", 3);
	const middle = work.versions[1];
	if (!middle) throw new Error("Missing second version");
	middle.media = [{ src: "v2/rain.mp3", alt: "Rain on a roof", poster }];
	expect((await world.publish("rain", work)).status).toBe(200);
	await world.show("public", ["rain"]);

	const device = world.openDevice();
	const path = "/merch/rain";
	expect(await (await device.go(path)).text()).toContain('src="/items.js"');
	const body = new Element("body");
	const root = new Element("div");
	root.dataset = { type: "merch", title: "Merch" };
	body.append(root);
	vi.stubGlobal("document", {
		body,
		createElement: (tag: string) => new Element(tag),
		querySelector: () => root,
	});
	vi.stubGlobal("fetch", device.go);
	vi.stubGlobal("location", new URL(path, "https://feedback.two.gg"));
	vi.stubGlobal("history", new TestHistory());
	vi.stubGlobal("localStorage", { getItem: () => null });
	vi.stubGlobal("addEventListener", () => {});
	vi.stubGlobal("matchMedia", () => new EventTarget());
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe() {}
		},
	);
	// @ts-expect-error The browser's files have no types.
	await import("../public/items.js");

	vi.useFakeTimers();
	const dialog = body.querySelector("dialog");
	dialog.querySelector("button", "Side by side").click();
	dialog.querySelector("a").click();
	const viewer = body.querySelector(".viewer");
	expect(await displayedPicture(viewer)).toBe("Newest. Rain, version 3");
	viewer.querySelector("button", "Next").click();
	return displayedPicture(viewer);
}

it("Side by side shows a sound's poster when a guest presses Next", async () => {
	expect(await pictureAfterNext("v2/poster.webp")).toBe("Version 2. Rain on a roof");
});

it("bug b7c84dfb: Next in Side by side skips a sound without a poster and shows the next picture", async () => {
	expect(await pictureAfterNext()).toBe("First version. Rain, version 1");
});
