import { setImmediate } from "node:timers/promises";
import { runInThisContext } from "node:vm";
import { afterEach, assert, expect, it, vi } from "vitest";
// @ts-expect-error The site's browser scripts are plain JavaScript.
import { showMedia } from "../public/viewer.js";
import { stubViewerHistory } from "./viewer-history.ts";
import { item, openWorld } from "./world.ts";

// Vite rejects the browser-only /viewer.js import in these two modules.
// Resolve their named imports here instead of writing public/model.js.
vi.mock("/public/model.js", async () => {
	async function load(path: string): Promise<unknown> {
		if (path === "/viewer.js") return vi.importActual("../public/viewer.js");
		if (path === "./panel.js") {
			return browserModule("panel.js", "choices, makePanel, toggle, viewButtons");
		}
		return import(/* @vite-ignore */ path.replace("./", "../model/"));
	}
	async function browserModule(path: string, names: string) {
		const { default: source } = await vi.importActual<{ default: string }>(`../model/${path}?raw`);
		const code = source
			.replace(/^import (.+) from (.+);/gm, "const $1 = await load($2);")
			.replace(/^export /gm, "");
		return runInThisContext(`(async load => { ${code}\nreturn { ${names} }; })`, {
			filename: path,
		})(load);
	}
	return browserModule("index.js", "inspect");
});

// No GPU or animation frames in the worker.
vi.mock("../model/loop.js", () => ({
	openRenderer: () => ({ shadowMap: {}, dispose() {}, compileAsync() {}, setClearColor() {} }),
	makeLoop: () => ({ ask() {}, start() {}, dispose() {} }),
}));
vi.mock("../model/light.js", () => ({
	makeLight: () => ({ choose() {}, turn() {}, fit() {} }),
}));

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

/** A self-contained GLB with one triangle, one metre high. */
function triangle() {
	const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
	const json = JSON.stringify({
		asset: { version: "2.0" },
		scene: 0,
		scenes: [{ nodes: [0] }],
		nodes: [{ mesh: 0 }],
		meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
		accessors: [
			{
				bufferView: 0,
				componentType: 5126,
				count: 3,
				type: "VEC3",
				min: [0, 0, 0],
				max: [1, 1, 0],
			},
		],
		bufferViews: [{ buffer: 0, byteLength: positions.byteLength }],
		buffers: [{ byteLength: positions.byteLength }],
	});
	const padded = json.padEnd(Math.ceil(json.length / 4) * 4);
	const length = 12 + 8 + padded.length + 8 + positions.byteLength;
	const header = ["glTF", new Uint32Array([2, length])];
	const metadata = [new Uint32Array([padded.length]), "JSON", padded];
	const binary = [new Uint32Array([positions.byteLength]), "BIN\0", positions];
	return new Response(new Blob([...header, ...metadata, ...binary], { type: "model/gltf-binary" }));
}

class Element extends EventTarget {
	children: Element[] = [];
	textContent = "";
	role = "";
	dataset = {};
	classList = { toggle() {} };
	parent?: Element;
	onclick?: () => void | Promise<void>;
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
	closest(tag: string): Element | undefined {
		return this.tag === tag ? this : this.parent?.closest(tag);
	}
	find(match: (element: Element) => boolean): Element | undefined {
		if (match(this)) return this;
		for (const child of this.children) {
			const found = child.find(match);
			if (found) return found;
		}
	}
	setAttribute() {}
	showModal() {}
	focus() {}
}

async function retry() {
	const world = openWorld();
	const work = item("Triangle");
	const [version] = work.versions;
	if (version) version.media = [{ src: "v1/model.glb", alt: "Triangle", poster: "v1/1.webp" }];
	await world.publish("triangle", work);
	await world.show("public", ["triangle"]);
	const page = await world.openDevice().items();
	const media = page.items[0]?.versions[0]?.media ?? [];
	expect(media[0]).toMatchObject({ kind: "model" });

	const body = new Element("body");
	let canvas: Element | undefined;
	stubViewerHistory("/merch/triangle");
	vi.stubGlobal("document", {
		body,
		createElement(tag: string) {
			const element = new Element(tag);
			if (tag === "canvas") canvas = element;
			return element;
		},
	});
	vi.stubGlobal("matchMedia", () => ({ matches: false }));
	vi.stubGlobal("getComputedStyle", () => ({ backgroundColor: "black" }));

	const started = Promise.withResolvers<void>();
	const first = Promise.withResolvers<Response>();
	const second = Promise.withResolvers<Response>();
	const requests = [first, second];
	vi.stubGlobal("fetch", (src: string, { signal }: RequestInit) => {
		const request = requests.shift();
		if (!request || src !== media[0]?.src) throw new Error(`Unexpected download: ${src}`);
		signal?.throwIfAborted();
		signal?.addEventListener("abort", () => request.reject(signal.reason), { once: true });
		started.resolve();
		return request.promise;
	});

	// Surface errors opening the viewer, then silence the two expected error reports.
	vi.spyOn(console, "error").mockImplementation((error) => started.reject(error));
	body.append(...showMedia(media));
	const open = body.find((el) => el.tag === "button");
	assert.isDefined(open?.onclick);
	void open.onclick();
	await started.promise;
	assert.isDefined(canvas);
	canvas.dispatchEvent(new Event("webglcontextlost"));
	const again = body.find((el) => el.textContent === "Try again");
	assert.isDefined(again?.onclick);
	const finished = again.onclick();
	return {
		async failFirst() {
			first.resolve(new Response(null, { status: 503 }));
			// Let the download rejection reach the dialog before checking the stage.
			await setImmediate();
		},
		async finishRetry() {
			second.resolve(triangle());
			await finished;
		},
		visible() {
			return (
				body.find((el) => el.role === "alert")?.textContent ??
				body.find((el) => el.tag === "canvas")?.tag
			);
		},
	};
}

it("shows the model when the first download fails before the retry finishes", async () => {
	const viewer = await retry();
	await viewer.failFirst();
	await viewer.finishRetry();
	expect(viewer.visible()).toBe("canvas");
});

it("bug 94ee762d: a late failure of the first download leaves the retried model visible", async () => {
	const viewer = await retry();
	await viewer.finishRetry();
	expect(viewer.visible()).toBe("canvas");
	await viewer.failFirst();
	expect(viewer.visible()).toBe("canvas");
});
