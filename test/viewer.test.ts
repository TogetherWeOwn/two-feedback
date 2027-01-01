import { setImmediate } from "node:timers/promises";
import { afterEach, expect, it, vi } from "vitest";
// @ts-expect-error The site's browser scripts are plain JavaScript.
import { openPictures } from "../public/viewer.js";
import { stubViewerHistory } from "./viewer-history.ts";

afterEach(() => {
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

class Element extends EventTarget {
	children: Element[] = [];
	parent?: Element;
	classList = new ClassList();
	dataset: Record<string, string> = {};
	style = {};
	isConnected = true;
	clientWidth = 800;
	clientHeight = 600;
	naturalWidth = 0;
	naturalHeight = 0;
	src = "";
	textContent = "";

	constructor(readonly tag: string) {
		super();
	}

	append(...children: Element[]) {
		for (const child of children) child.parent = this;
		this.children.push(...children);
	}

	replaceChildren(...children: Element[]) {
		this.children = [];
		this.append(...children);
	}

	replaceWith(other: Element) {
		if (!this.parent) throw new Error("Detached element");
		this.parent.children[this.parent.children.indexOf(this)] = other;
		other.parent = this.parent;
		this.parent = undefined;
	}

	get tree(): Element[] {
		return [this, ...this.children.flatMap((child) => child.tree)];
	}

	find(tag: string) {
		const found = this.tree.find((element) => element.tag === tag);
		if (!found) throw new Error(`Missing ${tag}`);
		return found;
	}

	setAttribute() {}
	showModal() {}

	async decode() {
		if (this.src !== "front.webp") throw new Error("Missing picture");
		this.naturalWidth = 400;
		this.naturalHeight = 300;
	}
}

it("returns to the previous picture with Fit and Left after zooming during a failed load", async () => {
	const body = new Element("body");
	stubViewerHistory("/merch/shirt");
	vi.stubGlobal("document", {
		body,
		createElement: (tag: string) => new Element(tag),
	});
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe() {}
		},
	);
	openPictures([
		{ src: "front.webp", alt: "Front" },
		{ src: "back.webp", full: "back-full.webp", alt: "Back" },
	]);
	await setImmediate();
	const dialog = body.find("dialog");
	const key = (key: string) => dialog.dispatchEvent(Object.assign(new Event("keydown"), { key }));
	expect(dialog.find("output").textContent).toBe("1.0×");

	key("ArrowRight");
	key("+");
	expect(dialog.find("output").textContent).toBe("1.5×");
	await setImmediate();
	expect(dialog.find("p").textContent).toBe("2 of 2. Back");
	expect(dialog.tree.map((element) => element.dataset.note)).toContain("This picture didn't load");

	key("0");
	key("ArrowLeft");
	await setImmediate();
	expect(dialog.find("p").textContent).toBe("1 of 2. Front");
	expect(dialog.find("img").src).toBe("front.webp");
});
