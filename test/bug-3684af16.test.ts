import { afterEach, expect, it, vi } from "vitest";
import { stubViewerHistory } from "./viewer-history.ts";
import { item, openWorld } from "./world.ts";

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

class ClassList extends Set<string> {
	contains = this.has;
	remove = this.delete;
	toggle(name: string, on: boolean) {
		if (on) this.add(name);
		else this.delete(name);
	}
}

// Workers have no DOM. Keep the tree so we read only what the dialog still displays.
class Element {
	children: Element[] = [];
	parent?: Element;
	dataset: Record<string, string> = {};
	textContent = "";
	src = "";
	style = {};
	hidden = false;
	disabled = false;
	clientWidth = 800;
	clientHeight = 600;
	naturalWidth = 0;
	naturalHeight = 0;
	classList = new ClassList();

	constructor(readonly tag: string) {}

	addEventListener() {}
	setAttribute() {}
	showModal() {}
	onclick(_event: { preventDefault(): void }) {}

	get isConnected(): boolean {
		return this.tag === "body" || !!this.parent?.isConnected;
	}

	append(...children: Element[]) {
		for (const child of children) child.parent = this;
		this.children.push(...children);
	}

	replaceChildren(...children: Element[]) {
		for (const child of this.children) child.parent = undefined;
		this.children = [];
		this.append(...children);
	}

	replaceWith(other: Element) {
		if (!this.parent) throw new Error("Detached element");
		this.parent.children[this.parent.children.indexOf(this)] = other;
		other.parent = this.parent;
		this.parent = undefined;
	}

	get visible(): Element[] {
		return this.hidden ? [] : [this, ...this.children.flatMap((child) => child.visible)];
	}

	find(tag: string, label?: string) {
		const found = this.visible.find(
			(node) => node.tag === tag && (!label || node.textContent === label),
		);
		if (!found) throw new Error(`Missing ${label ?? tag}`);
		return found;
	}

	async click() {
		if (this.disabled) throw new Error("Disabled button");
		this.onclick({ preventDefault() {} });
		await vi.runAllTimersAsync();
	}
}

async function nextPicture(previewLoads: boolean) {
	const world = openWorld();
	const shirt = item("Shirt");
	const [version] = shirt.versions;
	if (!version) throw new Error("Missing version");
	version.media = [
		{ src: "v1/front.webp", alt: "Front" },
		{ src: "v1/back.webp", full: "v1/back-full.webp", alt: "Back" },
	];
	expect((await world.publish("shirt", shirt)).status).toBe(200);
	const [media] = await world.filesOn("/works/merch/shirt");
	const [front, back] = media ?? [];
	if (!front || !back?.full) throw new Error("Missing pictures");

	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	const available = new Set([front.src]);
	if (previewLoads) available.add(back.src);
	class Picture extends Element {
		async decode() {
			await new Promise((resolve) => setTimeout(resolve, 1));
			if (!available.has(this.src)) throw new Error("Image unavailable");
			this.naturalWidth = 400;
			this.naturalHeight = 300;
		}
	}
	const body = new Element("body");
	const box = new Element("div");
	box.dataset.media = JSON.stringify(media);
	body.append(box);
	stubViewerHistory("/works/merch/shirt");
	vi.stubGlobal("document", {
		body,
		createElement: (tag: string) => (tag === "img" ? new Picture(tag) : new Element(tag)),
		querySelectorAll: (selector: string) => (selector === "[data-media]" ? [box] : []),
	});
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe() {}
		},
	);
	vi.resetModules();
	// @ts-expect-error The browser's files have no types.
	await import("../public/item.js");

	await box.find("a").click();
	const dialog = body.find("dialog");
	const picture = () => dialog.visible.find((node) => node.tag === "img")?.src || null;
	expect(picture()).toBe(front.src);
	await dialog.find("button", "Next").click();
	expect(dialog.find("p").textContent).toBe("2 of 2. Back");
	const note = dialog.visible.find((node) => node.dataset.note)?.dataset.note;
	return { picture: picture(), note, preview: back.src };
}

it("keeps the next picture's preview when only the full size fails", async () => {
	const { picture, note, preview } = await nextPicture(true);
	expect(note).toBeUndefined();
	expect(picture).toBe(preview);
});

it("bug 3684af16: Next clears the previous picture when neither copy loads", async () => {
	const { picture, note } = await nextPicture(false);
	expect(note).toBe("This picture didn't load");
	expect(picture).toBeNull();
});
