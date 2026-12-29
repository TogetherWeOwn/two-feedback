import { afterEach, assert, expect, it, vi } from "vitest";
import { item, openWorld } from "./world.ts";

const inspectModel = vi.fn<() => Promise<void>>();
vi.mock("/public/model.js", () => ({ inspect: inspectModel }));

afterEach(() => {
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

class FakeEvent {
	target: FakeNode | null = null;
	cancelBubble = false;
	immediateStopped = false;
	defaultPrevented = false;

	constructor(readonly type: string) {}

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
		list.push({ callback, capture });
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

	dispatch(event: FakeEvent) {
		const list = [...(this.listeners.get(event.type) ?? [])];
		for (const entry of list) {
			if (event.immediateStopped) break;
			if (typeof entry.callback === "function") {
				entry.callback.call(this, event as unknown as Event);
			} else entry.callback.handleEvent(event as unknown as Event);
			if (event.immediateStopped) break;
		}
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
	disabled = false;
	tabIndex?: number;
	clientWidth = 800;
	clientHeight = 600;
	naturalWidth = 0;
	naturalHeight = 0;
	classList = new ClassList();
	dataset: Record<string, string> = {};
	style: Record<string, string> = {};
	attributes = new Map<string, string>();
	onclick?: (event?: FakeEvent) => void | Promise<void>;

	constructor(
		readonly tag: string,
		private readonly doc: FakeDocument,
	) {
		super();
	}

	get isConnected() {
		let cur: FakeNode | null = this;
		while (cur) {
			if (cur === this.doc.body) return true;
			cur = cur.parent;
		}
		return false;
	}

	append(...children: (FakeElement | string | number)[]) {
		for (const child of children) {
			if (typeof child === "string" || typeof child === "number") {
				this.textContent += String(child);
				continue;
			}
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
		this.textContent = "";
		this.append(...children);
	}

	replaceWith(other: FakeElement) {
		if (!this.parent) return;
		const at = this.parent.children.indexOf(this);
		if (at >= 0) this.parent.children[at] = other;
		other.parent = this.parent;
		this.parent = null;
	}

	remove() {
		if (!this.parent) return;
		this.parent.children = this.parent.children.filter((one) => one !== this);
		this.parent = null;
	}

	setAttribute(name: string, value: string) {
		this.attributes.set(name, String(value));
	}

	getAttribute(name: string) {
		return this.attributes.get(name) ?? null;
	}

	scrollIntoView() {}

	focus() {
		this.doc.activeElement = this;
	}

	showModal() {
		this.open = true;
	}

	close() {
		if (!this.open) return;
		this.open = false;
		const event = new FakeEvent("close");
		event.target = this;
		this.dispatch(event);
	}

	click() {
		if (this.disabled || this.hidden) return;
		const event = new FakeEvent("click");
		event.target = this;
		void this.onclick?.(event);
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

type HistoryEntry = { state: unknown; url: string; sameDoc: boolean };

function createBrowser(
	initialUrls: string[],
	existing?: { entries: HistoryEntry[]; index: number },
) {
	const doc = new FakeDocument();
	const entries: HistoryEntry[] =
		existing?.entries ??
		initialUrls.map((path, at) => ({
			state: null,
			url: new URL(path, "https://feedback.two.gg").href,
			sameDoc: at === initialUrls.length - 1,
		}));
	let index = existing?.index ?? entries.length - 1;
	const location = new URL(entries[index]?.url ?? "https://feedback.two.gg/");
	const pending: (() => void)[] = [];

	let departed: HistoryEntry | undefined;
	function leave(url: URL, navigationType: "push" | "traverse") {
		const activation = url.origin === location.origin ? { navigationType } : null;
		doc.window.dispatch(Object.assign(new FakeEvent("pageswap"), { activation }));
		departed = entries[index];
	}

	function traverse(delta: number) {
		pending.push(() => {
			const target = index + delta;
			if (target < 0 || target >= entries.length) return;
			const returns = !entries[index]?.sameDoc;
			const entry = entries[target];
			assert.isDefined(entry);
			if (!returns && !entry.sameDoc) leave(new URL(entry.url), "traverse");
			index = target;
			location.href = entry.url;
			if (!entry.sameDoc) return;
			if (returns) {
				doc.window.dispatch(Object.assign(new FakeEvent("pageshow"), { persisted: true }));
				if (entry === departed) return;
			}
			const event = new FakeEvent("popstate");
			event.target = doc.window;
			doc.window.dispatch(event);
		});
	}

	async function settle() {
		for (let i = 0; i < 20 && pending.length > 0; i++) {
			const next = pending.shift();
			next?.();
			await Promise.resolve();
		}
	}

	const history = {
		get length() {
			return entries.length;
		},
		get state() {
			return entries[index]?.state ?? null;
		},
		pushState(state: unknown, _title: string, url: string) {
			const href = new URL(url, location).href;
			entries.splice(index + 1, entries.length - index - 1, {
				state: structuredClone(state),
				url: href,
				sameDoc: true,
			});
			index = entries.length - 1;
			location.href = href;
		},
		replaceState(state: unknown, _title: string, url: string) {
			const href = new URL(url, location).href;
			entries[index] = { state: structuredClone(state), url: href, sameDoc: true };
			location.href = href;
		},
		back() {
			traverse(-1);
		},
		forward() {
			traverse(1);
		},
		go: traverse,
	};

	const root = Object.assign(doc.createElement("div"), {
		dataset: { type: "merch", title: "Merch" },
	});
	doc.body.append(root);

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
		fullscreenEnabled: false,
		querySelector: (selector: string) => (selector === "#items" ? root : null),
		querySelectorAll: (selector: string) =>
			selector === "[data-media]" ? doc.body.findAll((el) => el.dataset.media !== undefined) : [],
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
	vi.stubGlobal("history", history);

	const viewer = () =>
		doc.body.find((el) => el.tag === "dialog" && el.className.split(/\s+/).includes("viewer"));
	const closer = () =>
		doc.body.find((el) => el.tag === "dialog" && el.className.split(/\s+/).includes("closer"));

	return {
		doc,
		location,
		history,
		entries,
		index: () => index,
		visit(path: string) {
			const destination = new URL(path, location);
			leave(destination, "push");
			const url = destination.href;
			entries.splice(index + 1, entries.length, { state: null, url, sameDoc: false });
			if (entries.length > 50) entries.shift();
			index = entries.length - 1;
			location.href = url;
		},
		viewer,
		closer,
		viewerCount: () =>
			doc.body.findAll((el) => el.tag === "dialog" && el.className.split(/\s+/).includes("viewer"))
				.length,
		viewerButton: (label: string) =>
			viewer()?.find((el) => el.tag === "button" && el.textContent === label),
		closerButton: (label: string) =>
			closer()?.find((el) => el.tag === "button" && el.textContent === label),
		async back() {
			history.back();
			await settle();
		},
		async forward() {
			history.forward();
			await settle();
		},
		async closeTopDialog() {
			const top = [...doc.body.findAll((el) => el.tag === "dialog" && el.open)].at(-1);
			if (top) top.close();
			await settle();
		},
		settle,
	};
}

async function openSite(initialUrls: string[] = ["/merch"]) {
	const world = openWorld();
	const alpha = item("Alpha", 2);
	const [v1, v2] = alpha.versions;
	assert.isDefined(v1);
	assert.isDefined(v2);
	v2.media = [
		{ src: "v2/1.webp", alt: "Alpha front" },
		{ src: "v2/demo.html", poster: "v2/1.webp", alt: "Alpha demo" },
		{ src: "v2/model.glb", poster: "v2/1.webp", alt: "Alpha 3D" },
	];
	await world.publish("alpha", alpha);
	await world.show("public", ["alpha"]);
	const guest = await world.openAsRick();

	const browser = createBrowser(initialUrls);
	vi.stubGlobal("fetch", (path: string, init?: RequestInit) => guest.go(path, init));
	// @ts-expect-error The site's browser scripts are plain JavaScript.
	await import("../public/items.js");

	return {
		...browser,
		async reload() {
			vi.resetModules();
			const fresh = createBrowser([], { entries: browser.entries, index: browser.index() });
			// @ts-expect-error The site's browser scripts are plain JavaScript.
			await import("../public/items.js");
			await fresh.settle();
			return fresh;
		},
		openItem(title: string) {
			const link = browser.doc.body.find(
				(el) => el.tag === "a" && el.find((child) => child.textContent === title) !== undefined,
			);
			assert.isDefined(link);
			link.click();
		},
		openPicture() {
			const link = browser.closer()?.find((el) => el.tag === "a" && el.className === "opens");
			assert.isDefined(link);
			link.click();
		},
		openOpener(flagText: string) {
			const opener = browser
				.closer()
				?.find(
					(el) =>
						el.tag === "button" &&
						el.className === "opens" &&
						el.find((child) => child.textContent === flagText) !== undefined,
				);
			assert.isDefined(opener);
			opener.click();
		},
	};
}

async function openDashboardItem() {
	const mediaJson = JSON.stringify([
		{ kind: "picture", src: "/media/1.webp", full: "/media/1.webp", alt: "Alpha front" },
		{ kind: "page", src: "/media/demo.html", poster: "/media/1.webp", alt: "Alpha demo" },
		{ kind: "model", src: "/media/model.glb", poster: "/media/1.webp", alt: "Alpha 3D" },
	]);
	const browser = createBrowser(["/works", "/works/merch/alpha"]);
	async function mount(page: ReturnType<typeof createBrowser>) {
		const box = page.doc.createElement("div");
		box.dataset.media = mediaJson;
		page.doc.body.append(box);
		// @ts-expect-error The site's browser scripts are plain JavaScript.
		await import("../public/item.js");
	}
	await mount(browser);

	return {
		...browser,
		async reload() {
			vi.resetModules();
			const fresh = createBrowser([], { entries: browser.entries, index: browser.index() });
			await mount(fresh);
			await fresh.settle();
			return fresh;
		},
		openPicture() {
			const link = browser.doc.body.find((el) => el.tag === "a" && el.className === "opens");
			assert.isDefined(link);
			link.click();
		},
	};
}

it("closes only the picture, page, or 3D viewer on browser Back, then closes the item on the next Back", async () => {
	inspectModel.mockReturnValue(new Promise(() => {}));
	const page = await openSite();
	page.openItem("Alpha");
	expect(page.closer()?.open).toBe(true);
	expect(page.location.pathname).toBe("/merch/alpha");

	for (const open of [
		() => page.openPicture(),
		() => page.openOpener("Open and try it"),
		() => page.openOpener("Look around in 3D"),
	]) {
		open();
		expect(page.viewer()?.open).toBe(true);
		await page.back();
		expect({
			viewerOpen: Boolean(page.viewer()?.open),
			closerOpen: Boolean(page.closer()?.open),
			path: page.location.pathname,
		}).toEqual({
			viewerOpen: false,
			closerOpen: true,
			path: "/merch/alpha",
		});
	}

	await page.back();
	expect({
		closerOpen: Boolean(page.closer()?.open),
		path: page.location.pathname,
	}).toEqual({
		closerOpen: false,
		path: "/merch",
	});
});

it("leaves no extra history step when closed via the Close button or Escape", async () => {
	const page = await openSite();
	page.openItem("Alpha");
	const itemIndex = page.index();

	page.openPicture();
	page.viewerButton("Close")?.click();
	await page.settle();
	expect({ viewerOpen: Boolean(page.viewer()?.open), index: page.index() }).toEqual({
		viewerOpen: false,
		index: itemIndex,
	});
	await page.back();
	expect({ closerOpen: Boolean(page.closer()?.open), path: page.location.pathname }).toEqual({
		closerOpen: false,
		path: "/merch",
	});

	page.openItem("Alpha");
	page.openPicture();
	await page.closeTopDialog();
	expect({
		viewerOpen: Boolean(page.viewer()?.open),
		closerOpen: Boolean(page.closer()?.open),
	}).toEqual({
		viewerOpen: false,
		closerOpen: true,
	});
	await page.back();
	expect({ closerOpen: Boolean(page.closer()?.open), path: page.location.pathname }).toEqual({
		closerOpen: false,
		path: "/merch",
	});
});

it("does not open a broken or empty viewer on Forward after Back", async () => {
	const page = await openSite();
	page.openItem("Alpha");
	page.openPicture();
	await page.back();
	expect(page.viewerCount()).toBe(0);
	expect(page.closer()?.open).toBe(true);

	await page.forward();
	expect({
		viewerCount: page.viewerCount(),
		closerOpen: Boolean(page.closer()?.open),
		path: page.location.pathname,
	}).toEqual({
		viewerCount: 0,
		closerOpen: true,
		path: "/merch/alpha",
	});

	await page.back();
	expect({ closerOpen: Boolean(page.closer()?.open), path: page.location.pathname }).toEqual({
		closerOpen: false,
		path: "/merch",
	});
});

it("does not pile up history steps when opening and closing the viewer repeatedly", async () => {
	const page = await openSite();
	page.openItem("Alpha");
	const startIndex = page.index();
	const startLength = page.history.length;

	for (let i = 0; i < 4; i++) {
		page.openPicture();
		if (i % 3 === 0) {
			page.viewerButton("Close")?.click();
			await page.settle();
		} else if (i % 3 === 1) {
			await page.closeTopDialog();
		} else {
			await page.back();
		}
	}

	expect(page.index()).toBe(startIndex);
	expect(page.history.length).toBeLessThanOrEqual(startLength + 1);
	await page.back();
	expect({ closerOpen: Boolean(page.closer()?.open), path: page.location.pathname }).toEqual({
		closerOpen: false,
		path: "/merch",
	});
});

it("preserves the selected item version when closing the viewer with Back", async () => {
	const page = await openSite();
	page.openItem("Alpha");
	const older = page
		.closer()
		?.find((el) => el.tag === "button" && el.textContent.includes("First version"));
	assert.isDefined(older);
	older.click();
	const selectedBefore = page
		.closer()
		?.find((el) => el.tag === "button" && el.getAttribute("aria-pressed") === "true");
	expect(selectedBefore?.textContent).toContain("First version");

	page.openPicture();
	await page.back();
	const selected = page
		.closer()
		?.find((el) => el.tag === "button" && el.getAttribute("aria-pressed") === "true");
	expect(selected?.textContent).toContain("First version");
});

it("keeps the dashboard viewer working with Back, Forward, Close, and Escape", async () => {
	const dash = await openDashboardItem();
	dash.openPicture();
	expect(dash.viewer()?.open).toBe(true);

	await dash.back();
	expect({ viewerOpen: Boolean(dash.viewer()?.open), path: dash.location.pathname }).toEqual({
		viewerOpen: false,
		path: "/works/merch/alpha",
	});

	await dash.forward();
	expect({ viewerCount: dash.viewerCount(), path: dash.location.pathname }).toEqual({
		viewerCount: 0,
		path: "/works/merch/alpha",
	});

	dash.openPicture();
	dash.viewerButton("Close")?.click();
	await dash.settle();
	expect(dash.viewerCount()).toBe(0);
	await dash.back();
	expect(dash.location.pathname).toBe("/works");
});

it("closes one window at a time on sequential close gestures", async () => {
	const page = await openSite();
	page.openItem("Alpha");
	page.openPicture();

	await page.closeTopDialog();
	expect({
		viewerOpen: Boolean(page.viewer()?.open),
		closerOpen: Boolean(page.closer()?.open),
		path: page.location.pathname,
	}).toEqual({
		viewerOpen: false,
		closerOpen: true,
		path: "/merch/alpha",
	});

	await page.closeTopDialog();
	expect({
		closerOpen: Boolean(page.closer()?.open),
		path: page.location.pathname,
	}).toEqual({
		closerOpen: false,
		path: "/merch",
	});
});

it("keeps a shared item link behaving as on main after opening and closing the viewer", async () => {
	const pageA = await openSite(["/", "/merch/alpha"]);
	expect(pageA.closer()?.open).toBe(true);
	pageA.openPicture();
	await pageA.back();
	expect({
		viewerOpen: Boolean(pageA.viewer()?.open),
		closerOpen: Boolean(pageA.closer()?.open),
		path: pageA.location.pathname,
	}).toEqual({
		viewerOpen: false,
		closerOpen: true,
		path: "/merch/alpha",
	});
	await pageA.back();
	expect(pageA.location.pathname).toBe("/");

	vi.resetModules();
	const pageB = await openSite(["/", "/merch/alpha"]);
	pageB.openPicture();
	pageB.viewerButton("Close")?.click();
	await pageB.settle();
	pageB.closerButton("Close")?.click();
	await pageB.settle();
	expect({ closerOpen: Boolean(pageB.closer()?.open), path: pageB.location.pathname }).toEqual({
		closerOpen: false,
		path: "/merch",
	});
	await pageB.forward();
	expect({
		viewerCount: pageB.viewerCount(),
		closerOpen: Boolean(pageB.closer()?.open),
		path: pageB.location.pathname,
	}).toEqual({
		viewerCount: 0,
		closerOpen: false,
		path: "/merch",
	});

	vi.resetModules();
	const pageC = await openSite(["/", "/merch/alpha"]);
	pageC.openPicture();
	pageC.viewerButton("Close")?.click();
	pageC.closerButton("Close")?.click();
	await pageC.settle();
	expect({ closerOpen: Boolean(pageC.closer()?.open), path: pageC.location.pathname }).toEqual({
		closerOpen: false,
		path: "/merch",
	});
});

for (const { source, urls, destination } of [
	{ source: "grid", urls: ["/merch"], destination: "/merch" },
	{ source: "shared link", urls: ["/", "/merch/alpha"], destination: "/" },
]) {
	for (const close of [false, true]) {
		it(`after reloading a picture from a ${source}, ${close ? "Close then Back" : "Back"} leaves the item`, async () => {
			const page = await openSite(urls);
			if (source === "grid") page.openItem("Alpha");
			page.openPicture();
			expect(page.viewer()?.open).toBe(true);
			const fresh = await page.reload();
			expect(fresh.viewerCount()).toBe(0);
			expect(fresh.closer()?.open).toBe(true);
			expect(fresh.location.pathname).toBe("/merch/alpha");
			if (close) {
				fresh.closerButton("Close")?.click();
				await fresh.settle();
				expect(fresh.closer()?.open).toBe(false);
				expect(fresh.location.pathname).toBe("/merch");
			}
			await fresh.back();
			expect(fresh.location.pathname).toBe(destination);
			if (destination === "/merch") expect(fresh.closer()?.open).toBe(false);
		});
	}
}

it("leaves the dashboard item on the first Back after reloading a picture", async () => {
	const dash = await openDashboardItem();
	dash.openPicture();
	expect(dash.viewer()?.open).toBe(true);
	const fresh = await dash.reload();
	expect(fresh.viewerCount()).toBe(0);
	expect(fresh.location.pathname).toBe("/works/merch/alpha");
	await fresh.forward();
	expect(fresh.viewerCount()).toBe(0);
	expect(fresh.location.pathname).toBe("/works/merch/alpha");
	await fresh.back();
	expect(fresh.location.pathname).toBe("/works");
});

for (const { source, open } of [
	{
		source: "grid",
		async open() {
			const page = await openSite();
			page.openItem("Alpha");
			return page;
		},
	},
	{ source: "shared link", open: () => openSite(["/", "/merch/alpha"]) },
	{ source: "dashboard", open: openDashboardItem },
]) {
	for (const reload of [false, true]) {
		it(`Forward reaches the later page from a ${source} item ${reload ? "after a reload" : "once Back closed the picture"}`, async () => {
			const page = await open();
			const item = { index: page.index(), path: page.location.pathname };
			page.openPicture();
			page.visit("/away");
			await page.back();
			expect(page.viewer()?.open).toBe(true);

			const now = reload ? await page.reload() : page;
			if (!reload) await now.back();
			expect({ index: now.index(), viewers: now.viewerCount() }).toEqual({
				index: item.index,
				viewers: 0,
			});
			await now.forward();
			expect(now.location.pathname).toBe("/away");

			// Coming back shows the item, and the next Back leaves it.
			await now.back();
			expect({ index: now.index(), path: now.location.pathname }).toEqual(item);
			await now.back();
			expect(now.index()).toBe(item.index - 1);
		});
	}
}

for (const reload of [false, true]) {
	it(`Forward reaches another site in a full tab after ${reload ? "reload" : "Back"}`, async () => {
		const page = await openSite(Array<string>(48).fill("/merch"));
		page.openItem("Alpha");
		page.openPicture();
		expect(page.history.length).toBe(50);
		page.visit("https://other.example/away");
		await page.back();
		expect(page.viewer()?.open).toBe(true);

		const item = reload ? await page.reload() : page;
		if (!reload) await item.back();
		expect(item.viewerCount()).toBe(0);
		await item.forward();
		expect(item.location.href).toBe("https://other.example/away");
		await item.back();
		expect(item.location.pathname).toBe("/merch/alpha");
		await item.back();
		expect(item.location.pathname).toBe("/merch");
	});
}

for (const target of ["grid", "item"]) {
	it(`Forward reaches another site after a jump back to the ${target} in a full tab`, async () => {
		const page = await openSite(Array<string>(48).fill("/merch"));
		page.openItem("Alpha");
		page.openPicture();
		page.visit("https://other.example/away");
		page.history.go(target === "grid" ? -3 : -2);
		await page.settle();
		if (target === "grid") {
			expect(page.location.pathname).toBe("/merch");
			await page.forward();
		}
		expect(page.location.pathname).toBe("/merch/alpha");
		expect(page.viewerCount()).toBe(0);
		await page.forward();
		expect(page.location.href).toBe("https://other.example/away");
		await page.back();
		expect(page.location.pathname).toBe("/merch/alpha");
		await page.back();
		expect(page.location.pathname).toBe("/merch");
	});
}

it("Back leaves the item after a jump to an earlier site and Forward to the end of the tab", async () => {
	const page = await openSite(["https://other.example/prior", "/merch"]);
	page.openItem("Alpha");
	page.openPicture();
	page.history.go(-3);
	await page.settle();
	await page.forward();
	await page.forward();
	await page.forward();
	expect(page.location.pathname).toBe("/merch/alpha");
	expect(page.viewerCount()).toBe(0);
	await page.back();
	expect(page.location.pathname).toBe("/merch");
});

it("reaches the later page when Forward arrives before the viewer's close event", async () => {
	const page = await openSite();
	page.openItem("Alpha");
	page.openOpener("Look around in 3D");
	page.visit("/away");
	await page.back();
	const viewer = page.viewer();
	assert.isDefined(viewer);
	vi.spyOn(viewer, "close").mockImplementationOnce(() => {
		viewer.open = false;
	});

	await page.back();
	expect(viewer.open).toBe(false);
	expect(page.location.pathname).toBe("/merch/alpha");
	await page.forward();
	viewer.dispatch(new FakeEvent("close"));
	await page.settle();
	expect(page.location.pathname).toBe("/away");
	await page.back();
	expect(page.location.pathname).toBe("/merch/alpha");
	expect(page.viewerCount()).toBe(0);
});

it("returns to the item when an entry of an embedded page follows the closed viewer", async () => {
	const page = await openSite();
	page.openItem("Alpha");
	const item = page.index();
	page.openOpener("Open and try it");
	// A link inside the page adds an entry that carries the viewer's state.
	const own = page.entries.at(-1);
	assert.isDefined(own);
	page.entries.push(structuredClone(own));
	page.history.go(1);
	await page.settle();
	page.viewerButton("Close")?.click();
	await page.settle();
	expect(page.index()).toBe(item);
	await page.forward();
	expect(page.index()).toBe(item);
	await page.back();
	expect(page.location.pathname).toBe("/merch");
});
