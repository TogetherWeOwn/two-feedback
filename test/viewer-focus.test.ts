import { setImmediate } from "node:timers/promises";
import { afterEach, assert, expect, it, vi } from "vitest";
import { item, love, openWorld } from "./world.ts";

const inspectModel = vi.fn<() => Promise<void>>();
vi.mock("/public/model.js", () => ({ inspect: inspectModel }));

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	vi.resetModules();
	inspectModel.mockReset();
});

class ClassList extends Set<string> {
	contains = this.has;
	remove = this.delete;
	toggle(name: string, on?: boolean) {
		const next = on ?? !this.has(name);
		if (next) this.add(name);
		else this.delete(name);
		return next;
	}
}

type Listener = {
	callback: EventListenerOrEventListenerObject;
	capture: boolean;
};

type ListenerOptions = boolean | { capture?: boolean; signal?: AbortSignal };

class FakeNode {
	children: FakeElement[] = [];
	parent: FakeNode | null = null;
	private listeners = new Map<string, Listener[]>();

	addEventListener(
		type: string,
		callback: EventListenerOrEventListenerObject | null,
		options?: ListenerOptions,
	) {
		if (!callback) return;
		const capture = typeof options === "boolean" ? options : Boolean(options?.capture);
		const list = this.listeners.get(type) ?? [];
		const entry = { callback, capture };
		list.push(entry);
		this.listeners.set(type, list);
		if (typeof options === "object" && options?.signal) {
			options.signal.addEventListener(
				"abort",
				() => this.removeEventListener(type, callback, capture),
				{ once: true },
			);
		}
	}

	removeEventListener(
		type: string,
		callback: EventListenerOrEventListenerObject | null,
		options?: ListenerOptions,
	) {
		if (!callback) return;
		const capture = typeof options === "boolean" ? options : Boolean(options?.capture);
		const list = this.listeners.get(type);
		if (!list) return;
		this.listeners.set(
			type,
			list.filter((entry) => entry.callback !== callback || entry.capture !== capture),
		);
	}

	invoke(type: string, event: KeyEvent, capture: boolean) {
		const list = [...(this.listeners.get(type) ?? [])];
		for (const entry of list) {
			if (entry.capture !== capture) continue;
			if (event.immediateStopped) break;
			if (typeof entry.callback === "function") {
				entry.callback.call(this, event as unknown as Event);
			} else entry.callback.handleEvent(event as unknown as Event);
			if (event.immediateStopped) break;
		}
	}

	listenerCount(type: string) {
		return this.listeners.get(type)?.length ?? 0;
	}

	contains(node: unknown): boolean {
		if (node === this) return true;
		let current = (node as FakeNode | null)?.parent ?? null;
		while (current) {
			if (current === this) return true;
			current = current.parent;
		}
		return false;
	}
}

type KeyModifiers = {
	shiftKey?: boolean;
	ctrlKey?: boolean;
	metaKey?: boolean;
	altKey?: boolean;
};

class KeyEvent {
	readonly type: string;
	readonly key: string;
	shiftKey = false;
	ctrlKey = false;
	metaKey = false;
	altKey = false;
	target: FakeNode | null = null;
	cancelBubble = false;
	immediateStopped = false;
	defaultPrevented = false;

	constructor(type: string, key = "", modifiers: KeyModifiers = {}) {
		this.type = type;
		this.key = key;
		this.shiftKey = Boolean(modifiers.shiftKey);
		this.ctrlKey = Boolean(modifiers.ctrlKey);
		this.metaKey = Boolean(modifiers.metaKey);
		this.altKey = Boolean(modifiers.altKey);
	}

	preventDefault() {
		this.defaultPrevented = true;
	}

	stopPropagation() {
		this.cancelBubble = true;
	}

	stopImmediatePropagation() {
		this.cancelBubble = true;
		this.immediateStopped = true;
	}
}

class FakeDocument {
	title = "";
	readonly body: FakeElement;
	activeElement: FakeElement;
	readonly window = new FakeNode();

	constructor() {
		this.body = new FakeElement("body", this);
		this.body.parent = this.window;
		this.activeElement = this.body;
	}

	createElement(tag: string) {
		return new FakeElement(tag, this);
	}

	dropFocusIfDetachedOrDisabled() {
		const active = this.activeElement;
		if (active === this.body) return;
		if (active.disabled || active.hidden || !this.body.contains(active)) {
			this.activeElement = this.body;
		}
	}
}

class FakeElement extends FakeNode {
	className = "";
	textContent = "";
	value = "";
	src = "";
	alt = "";
	href = "";
	hidden = false;
	open = false;
	tabIndex?: number;
	clientWidth = 800;
	clientHeight = 600;
	naturalWidth = 0;
	naturalHeight = 0;
	classList = new ClassList();
	dataset: Record<string, string> = {};
	style: Record<string, string> = {};
	onclick?: (event?: KeyEvent) => void | Promise<void>;
	private isDisabled = false;

	constructor(
		readonly tag: string,
		private readonly doc: FakeDocument,
	) {
		super();
	}

	get isConnected() {
		return this.doc.body.contains(this);
	}

	get disabled() {
		return this.isDisabled;
	}

	set disabled(value: boolean) {
		this.isDisabled = Boolean(value);
		this.doc.dropFocusIfDetachedOrDisabled();
	}

	append(...children: (FakeElement | string | number)[]) {
		for (const child of children) {
			if (!(child instanceof FakeElement)) continue;
			if (child.parent) {
				child.parent.children = child.parent.children.filter((one) => one !== child);
			}
			child.parent = this;
			this.children.push(child);
		}
	}

	prepend(...children: (FakeElement | string | number)[]) {
		for (const child of [...children].reverse()) {
			if (!(child instanceof FakeElement)) continue;
			if (child.parent) {
				child.parent.children = child.parent.children.filter((one) => one !== child);
			}
			child.parent = this;
			this.children.unshift(child);
		}
	}

	replaceChildren(...children: (FakeElement | string | number)[]) {
		for (const child of this.children) child.parent = null;
		this.children = [];
		this.append(...children);
		this.doc.dropFocusIfDetachedOrDisabled();
	}

	replaceWith(other: FakeElement) {
		if (!this.parent) return;
		const at = this.parent.children.indexOf(this);
		if (at >= 0) this.parent.children[at] = other;
		other.parent = this.parent;
		this.parent = null;
		this.doc.dropFocusIfDetachedOrDisabled();
	}

	remove() {
		if (this.parent) {
			this.parent.children = this.parent.children.filter((one) => one !== this);
			this.parent = null;
		}
		this.doc.dropFocusIfDetachedOrDisabled();
	}

	setAttribute() {}
	scrollIntoView() {}

	focus() {
		if (this.disabled || this.hidden || !this.isConnected) return;
		if (this.tag === "button" || this.tag === "a" || this.tabIndex !== undefined) {
			this.doc.activeElement = this;
		}
	}

	showModal() {
		this.open = true;
		const firstFocusable = this.find(
			(el) =>
				el !== this &&
				!el.hidden &&
				!el.disabled &&
				(el.tag === "button" || el.tag === "a" || (el.tabIndex ?? -1) >= 0),
		);
		if (firstFocusable) firstFocusable.focus();
		else if (this.tabIndex !== undefined) this.focus();
	}

	close() {
		if (!this.open) return;
		this.open = false;
		const event = new KeyEvent("close");
		event.target = this;
		this.invoke("close", event, false);
		this.doc.dropFocusIfDetachedOrDisabled();
	}

	click() {
		if (this.disabled || this.hidden) return;
		this.focus();
		const event = new KeyEvent("click");
		event.target = this;
		void this.onclick?.(event);
	}

	closest(selector: string): FakeElement | null {
		const tags = selector.split(",").map((part) => part.trim());
		let current: FakeNode | null = this;
		while (current instanceof FakeElement) {
			if (tags.includes(current.tag)) return current;
			current = current.parent;
		}
		return null;
	}

	querySelector(selector: string): FakeElement | null {
		const cls = selector.startsWith(".") ? selector.slice(1) : null;
		return (
			this.find((el) => (cls ? el.className.split(/\s+/).includes(cls) : el.tag === selector)) ??
			null
		);
	}

	find(match: (element: FakeElement) => boolean): FakeElement | undefined {
		if (match(this)) return this;
		for (const child of this.children) {
			const found = child.find(match);
			if (found) return found;
		}
	}

	findAll(match: (element: FakeElement) => boolean): FakeElement[] {
		const found: FakeElement[] = [];
		if (match(this)) found.push(this);
		for (const child of this.children) found.push(...child.findAll(match));
		return found;
	}

	async decode() {
		this.naturalWidth = 400;
		this.naturalHeight = 300;
	}
}

async function openFeedbackItem(slug: "alpha" | "beta" = "alpha") {
	const world = openWorld();
	const alpha = item("Alpha");
	const [v1] = alpha.versions;
	assert.isDefined(v1);
	v1.made = "2026-12-03";
	v1.media = [
		{ src: "v1/1.webp", alt: "Alpha front" },
		{ src: "v1/2.webp", alt: "Alpha back" },
		{ src: "v1/model.glb", poster: "v1/1.webp", alt: "Alpha 3D" },
	];
	const beta = item("Beta");
	const [bv1] = beta.versions;
	assert.isDefined(bv1);
	bv1.made = "2026-12-02";
	bv1.media = [
		{ src: "v1/1.webp", alt: "Beta front" },
		{ src: "v1/2.webp", alt: "Beta back" },
	];
	await world.publish("alpha", alpha);
	await world.publish("beta", beta);
	await world.show("public", ["alpha", "beta"]);
	const guest = await world.openAsRick();

	const doc = new FakeDocument();
	const root = Object.assign(doc.createElement("div"), {
		dataset: { type: "merch", title: "Merch" },
	});
	doc.body.append(root);
	const location = new URL(`https://feedback.two.gg/merch/${slug}`);
	vi.stubGlobal("document", {
		get title() {
			return doc.title;
		},
		set title(value: string) {
			doc.title = value;
		},
		body: doc.body,
		get activeElement() {
			return doc.activeElement;
		},
		querySelector: (selector: string) => (selector === "#items" ? root : null),
		createElement: (tag: string) => doc.createElement(tag),
	});
	vi.stubGlobal("addEventListener", doc.window.addEventListener.bind(doc.window));
	vi.stubGlobal("removeEventListener", doc.window.removeEventListener.bind(doc.window));
	vi.stubGlobal("matchMedia", () => Object.assign(new EventTarget(), { matches: false }));
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe() {}
			disconnect() {}
		},
	);
	vi.stubGlobal("Image", class {});
	vi.stubGlobal("localStorage", { getItem: () => null, setItem() {}, removeItem() {} });
	vi.stubGlobal("sessionStorage", { getItem: () => null, setItem() {} });
	vi.stubGlobal("location", location);
	const historyState: { state: unknown } = { state: null };
	vi.stubGlobal("history", {
		get state() {
			return historyState.state;
		},
		pushState(state: unknown, _title: string, url: string) {
			historyState.state = state;
			location.href = new URL(url, location).href;
		},
		replaceState(state: unknown, _title: string, url: string) {
			historyState.state = state;
			location.href = new URL(url, location).href;
		},
		back() {},
	});
	let saved: Promise<Response> | undefined;
	vi.stubGlobal("fetch", (path: string, init?: RequestInit) => {
		const response = guest.go(path, init);
		if (init?.method === "POST") saved = response;
		return response;
	});
	// @ts-expect-error The site's browser scripts are plain JavaScript.
	await import("../public/items.js");
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

	function focusableIn(dialog: FakeElement) {
		return dialog.findAll(
			(el) =>
				el !== dialog &&
				!el.hidden &&
				!el.disabled &&
				(el.tag === "button" || el.tag === "a" || (el.tabIndex ?? -1) >= 0),
		);
	}

	function press(key: string, modifiers: KeyModifiers = {}) {
		const target = doc.activeElement;
		const path: FakeNode[] = [];
		let node: FakeNode | null = target;
		while (node) {
			path.unshift(node);
			node = node.parent;
		}
		const event = new KeyEvent("keydown", key, modifiers);
		event.target = target;
		for (const current of path) {
			current.invoke("keydown", event, true);
			if (event.cancelBubble) break;
		}
		if (!event.cancelBubble) {
			for (const current of [...path].reverse()) {
				current.invoke("keydown", event, false);
				if (event.cancelBubble) break;
			}
		}
		if (event.defaultPrevented) return event;
		if (key === "Enter" && target.tag === "button") {
			target.click();
		} else if (key === "Tab") {
			const modal = viewer();
			if (modal?.open) {
				const items = focusableIn(modal);
				const now = doc.activeElement;
				if (modifiers.shiftKey) {
					if (now === doc.body) {
						items.at(-1)?.focus();
					} else if (now === modal || now === items[0]) {
						doc.activeElement = doc.body;
					} else {
						const at = items.indexOf(now);
						if (at > 0) items[at - 1]?.focus();
						else doc.activeElement = doc.body;
					}
				} else if (now === doc.body || now === modal) {
					items[0]?.focus();
				} else {
					const at = items.indexOf(now);
					if (at >= 0 && at < items.length - 1) items[at + 1]?.focus();
					else doc.activeElement = doc.body;
				}
			}
		}
		return event;
	}

	function pressShiftTab() {
		press("Shift", { shiftKey: true });
		press("Tab", { shiftKey: true });
	}

	async function waitFor<T>(read: () => T | undefined): Promise<T> {
		const deadline = Date.now() + 5000;
		for (;;) {
			const value = read();
			if (value !== undefined) return value;
			if (Date.now() > deadline) throw new Error("Timed out waiting for viewer state");
			await setImmediate();
		}
	}

	const viewer = () =>
		doc.body.find((el) => el.tag === "dialog" && el.className.split(/\s+/).includes("viewer"));
	const viewerCaption = () => viewer()?.find((el) => el.tag === "p")?.textContent;
	const viewerButton = (label: string) =>
		viewer()?.find((el) => el.tag === "button" && el.textContent === label);
	const closer = () =>
		doc.body.find((el) => el.tag === "dialog" && el.className.split(/\s+/).includes("closer"));

	return {
		doc,
		location,
		closer,
		viewer,
		viewerCaption,
		viewerButton,
		press,
		pressShiftTab,
		waitFor,
		activeLabel() {
			const active = doc.activeElement;
			return active.tag === "button" ? active.textContent : active.tag;
		},
		windowKeydownListeners: () => doc.window.listenerCount("keydown"),
		openPicture(at: number) {
			const links = closer()?.findAll((el) => el.tag === "a" && el.className === "opens") ?? [];
			const link = links[at];
			assert.isDefined(link);
			link.click();
		},
		openModel() {
			const opener = closer()?.find((el) => el.tag === "button" && el.className === "opens");
			assert.isDefined(opener);
			opener.click();
		},
		async flushSaved() {
			vi.runOnlyPendingTimers();
			if (saved) expect((await saved).status).toBe(200);
			return (await guest.items()).mine;
		},
	};
}

it("keeps ArrowRight and number keys in the picture viewer when opening picture 1", async () => {
	const page = await openFeedbackItem();
	page.openPicture(0);
	expect(page.viewerCaption()).toBe("1 of 2. Alpha front");
	expect(page.activeLabel()).toBe("Next");

	page.press("ArrowRight");
	page.press("1");
	expect({
		caption: page.viewerCaption(),
		path: page.location.pathname,
		answers: await page.flushSaved(),
	}).toEqual({
		caption: "2 of 2. Alpha back",
		path: "/merch/alpha",
		answers: {},
	});
});

it("focuses Next on picture 1 so Enter advances immediately and Shift+Tab wraps cleanly", async () => {
	const page = await openFeedbackItem();
	page.openPicture(0);
	page.press("Enter");
	expect(page.viewerCaption()).toBe("2 of 2. Alpha back");
	expect(page.activeLabel()).toBe("dialog");

	page.pressShiftTab();
	expect(page.activeLabel()).toBe("body");
	page.pressShiftTab();
	expect(page.activeLabel()).toBe("Close");
});

it("lets Shift+Tab wrap past Back in one body stop while still blocking item keys on body", async () => {
	const page = await openFeedbackItem();
	page.openPicture(1);
	expect(page.activeLabel()).toBe("Back");

	page.pressShiftTab();
	expect(page.activeLabel()).toBe("body");
	page.pressShiftTab();
	expect(page.activeLabel()).toBe("Close");

	page.viewerButton("Back")?.focus();
	page.pressShiftTab();
	expect(page.activeLabel()).toBe("body");
	page.press("ArrowRight");
	page.press("1");
	expect({
		path: page.location.pathname,
		answers: await page.flushSaved(),
	}).toEqual({
		path: "/merch/alpha",
		answers: {},
	});
});

it("does not intercept browser modifier chords when focus is on body", async () => {
	const page = await openFeedbackItem();
	page.openPicture(1);
	page.pressShiftTab();
	expect(page.activeLabel()).toBe("body");

	const seen: string[] = [];
	page.doc.window.addEventListener("keydown", (event) => {
		seen.push((event as unknown as KeyEvent).key);
	});
	page.press("a", { ctrlKey: true });
	page.press("r", { metaKey: true });
	page.press("ArrowLeft", { altKey: true });
	expect(seen).toEqual(["a", "r", "ArrowLeft"]);
	expect(page.activeLabel()).toBe("body");
});

it("keeps focus and keys in the picture viewer after clicking Next to the last picture", async () => {
	const page = await openFeedbackItem("beta");
	page.openPicture(0);
	const next = page.viewerButton("Next");
	assert.isDefined(next);
	next.click();
	expect(page.viewerCaption()).toBe("2 of 2. Beta back");
	expect(next.disabled).toBe(true);

	page.press("ArrowLeft");
	page.press("1");
	expect({
		caption: page.viewerCaption(),
		path: page.location.pathname,
		answers: await page.flushSaved(),
	}).toEqual({
		caption: "1 of 2. Beta front",
		path: "/merch/beta",
		answers: {},
	});
});

it("keeps focus and keys in the picture viewer after clicking Back to the first picture", async () => {
	const page = await openFeedbackItem();
	page.openPicture(1);
	expect(page.viewerCaption()).toBe("2 of 2. Alpha back");
	const back = page.viewerButton("Back");
	assert.isDefined(back);
	back.click();
	expect(page.viewerCaption()).toBe("1 of 2. Alpha front");
	expect(back.disabled).toBe(true);

	page.press("ArrowRight");
	page.press("1");
	expect({
		caption: page.viewerCaption(),
		path: page.location.pathname,
		answers: await page.flushSaved(),
	}).toEqual({
		caption: "2 of 2. Alpha back",
		path: "/merch/alpha",
		answers: {},
	});
});

it("keeps keys out of the item behind the 3D viewer while retrying after a load error", async () => {
	vi.spyOn(console, "error").mockImplementation(() => {});
	inspectModel.mockRejectedValueOnce(new Error("boom")).mockReturnValueOnce(new Promise(() => {}));
	const page = await openFeedbackItem();
	page.openModel();
	const retry = await page.waitFor(() => page.viewerButton("Try again"));
	retry.click();

	page.pressShiftTab();
	expect(page.activeLabel()).toBe("Close");

	page.pressShiftTab();
	expect(page.activeLabel()).toBe("body");
	page.press("ArrowRight");
	page.press("1");
	expect({
		path: page.location.pathname,
		answers: await page.flushSaved(),
	}).toEqual({
		path: "/merch/alpha",
		answers: {},
	});
});

it("restores item keyboard shortcuts and removes the window listener after the viewer closes", async () => {
	const page = await openFeedbackItem();
	const baselineListeners = page.windowKeydownListeners();
	page.openPicture(0);
	expect(page.windowKeydownListeners()).toBe(baselineListeners + 1);
	page.viewer()?.close();
	expect(page.windowKeydownListeners()).toBe(baselineListeners);

	page.press("ArrowRight");
	page.press("1");
	expect({
		path: page.location.pathname,
		answers: await page.flushSaved(),
	}).toEqual({
		path: "/merch/beta",
		answers: { "beta/v1": love },
	});
});
