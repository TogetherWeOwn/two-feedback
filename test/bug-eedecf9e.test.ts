import { Buffer } from "node:buffer";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
// @ts-expect-error The site's browser modules are plain JavaScript.
import { showMedia } from "../public/viewer.js";
import { item, openWorld } from "./world.ts";

// Vite rejects the browser's absolute /viewer.js import. Link the two modules that
// use it here, leaving their functions intact and loading all other modules normally.
vi.mock("/public/model.js", async () => {
	async function load(path: string): Promise<unknown> {
		if (path === "/viewer.js") return vi.importActual("../public/viewer.js");
		if (path === "./panel.js") return link("panel");
		return import(/* @vite-ignore */ path.replace(/^\.\//, "../model/"));
	}
	async function link(module: string) {
		const { default: source } = await vi.importActual<{ default: string }>(
			`../model/${module}.js?raw`,
		);
		const names = [...source.matchAll(/export (?:async )?(?:function|const) (\w+)/g)];
		const code = source
			.replace(/import (\{[^}]+\}) from ("[^"]+");/g, "const $1 = await load($2);")
			.replace(/^export /gm, "");
		return new Function(
			"load",
			`return (async () => {
			${code}
			return { ${names.map((match) => match[1]).join(",")} };
		})()`,
		)(load);
	}
	return link("index");
});

// The worker has no WebGL or animation frames.
vi.mock("../model/loop.js", () => ({
	openRenderer: () => ({ shadowMap: {}, compileAsync() {}, setClearColor() {}, dispose() {} }),
	makeLoop: () => ({ ask() {}, start() {}, dispose() {} }),
}));
vi.mock("../model/light.js", () => ({
	makeLight: () => ({ choose() {}, turn() {}, fit() {} }),
}));

/** Three triangles. The fin and tail shrink to zero, then return when the movement loops. */
function fish() {
	const data = new Float32Array([
		// Triangle vertices
		0, 0, 0, 1, 0, 0, 0, 1, 0,
		// Fin key times in seconds
		0, 0.71875, 0.75,
		// Tail key times in seconds
		0, 0.7265625, 0.75,
		// Scale values for both parts
		1, 1, 1, 0, 0, 0, 1, 1, 1,
	]);
	const json = JSON.stringify({
		asset: { version: "2.0" },
		scene: 0,
		scenes: [{ nodes: [0, 1, 2] }],
		nodes: ["Body", "Fin", "Tail"].map((part, x) => ({
			mesh: 0,
			translation: [x, 0, 0],
			extras: { part },
		})),
		meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
		buffers: [{ byteLength: data.byteLength }],
		bufferViews: [
			{ buffer: 0, byteLength: 36 },
			{ buffer: 0, byteOffset: 36, byteLength: 12 },
			{ buffer: 0, byteOffset: 48, byteLength: 12 },
			{ buffer: 0, byteOffset: 60, byteLength: 36 },
		],
		accessors: [
			{
				bufferView: 0,
				componentType: 5126,
				count: 3,
				type: "VEC3",
				min: [0, 0, 0],
				max: [1, 1, 0],
			},
			...[1, 2].map((bufferView) => ({
				bufferView,
				componentType: 5126,
				count: 3,
				type: "SCALAR",
				min: [0],
				max: [0.75],
			})),
			{ bufferView: 3, componentType: 5126, count: 3, type: "VEC3" },
		],
		animations: [
			{
				name: "Swim",
				samplers: [1, 2].map((input) => ({ input, output: 3, interpolation: "STEP" })),
				channels: [1, 2].map((node, sampler) => ({ sampler, target: { node, path: "scale" } })),
			},
		],
	});
	const padded = Buffer.from(json.padEnd(Math.ceil(json.length / 4) * 4));
	const length = 28 + padded.length + data.byteLength;
	return Buffer.concat([
		Buffer.from("glTF"),
		Buffer.from(new Uint32Array([2, length, padded.length]).buffer),
		Buffer.from("JSON"),
		padded,
		Buffer.from(new Uint32Array([data.byteLength]).buffer),
		Buffer.from("BIN\0"),
		Buffer.from(data.buffer),
	]);
}

async function publishFish() {
	const world = openWorld();
	const work = item("Fish");
	const src = "v1/fish.glb";
	const poster = "v1/poster.webp";
	const [version] = work.versions;
	if (version) version.media = [{ src, alt: "A swimming fish", poster }];
	const files: Record<string, string> = {};
	for (const [path, body] of Object.entries({ [src]: fish(), [poster]: Buffer.from("poster") })) {
		const hash = Buffer.from(await crypto.subtle.digest("SHA-256", body)).toString("hex");
		files[path] = hash;
		const saved = await world.agent(`/files/${hash}?path=${path}`, { method: "PUT", body });
		expect(saved.status).toBe(200);
	}
	const about = {
		title: "Merch",
		description: "Models",
		position: 1,
		options: [
			{ value: "yes", label: "Yes", tone: "good" },
			{ value: "no", label: "No", tone: "bad" },
		],
	};
	const published = await world.agent("/items/merch/fish", {
		method: "PUT",
		body: JSON.stringify({ about, item: work, files }),
	});
	expect(published.status).toBe(200);
	await world.show("public", ["fish"]);
	const device = world.openDevice();
	vi.stubGlobal("fetch", device.go);
	const media = (await device.items()).items[0]?.versions[0]?.media;
	expect(media?.[0]?.kind).toBe("model");
	return media;
}

class Element extends EventTarget {
	children: Element[] = [];
	dataset = {};
	classList = { toggle() {} };
	ariaLabel = "";
	textContent = "";
	onclick?: () => void;
	constructor(readonly tag: string) {
		super();
	}
	append(...children: Element[]) {
		this.children.push(...children);
	}
	replaceChildren(...children: Element[]) {
		this.children = children;
	}
	closest() {
		return this;
	}
	setAttribute() {}
	showModal() {}
	focus() {}
	all(): Element[] {
		return [this, ...this.children.flatMap((child) => child.all())];
	}
}

let buttons: string[];
beforeEach(async () => {
	const media = await publishFish();
	const ready = Promise.withResolvers<void>();
	const body = new Element("body");
	vi.stubGlobal("document", {
		body,
		createElement(tag: string) {
			const element = new Element(tag);
			element.focus = () =>
				tag === "canvas" ? ready.resolve() : ready.reject(new Error("Viewer failed"));
			return element;
		},
	});
	vi.stubGlobal("matchMedia", () => ({ matches: false }));
	vi.stubGlobal("getComputedStyle", () => ({ backgroundColor: "black" }));
	const [figure] = showMedia(media) as Element[];
	const open = figure?.all().find((element) => element.tag === "button");
	if (!open?.onclick) throw new Error("Missing model opener");
	open.onclick();
	await ready.promise;
	const parts = body.all().find((element) => element.ariaLabel === "Parts");
	if (!parts) throw new Error("Missing Parts group");
	buttons = parts
		.all()
		.filter((element) => element.tag === "button")
		.map((button) => button.textContent);
});

afterEach(() => {
	vi.unstubAllGlobals();
});

it("offers the visible body and omits the fin that disappears at 718.75 ms", () => {
	expect(buttons).toContain("Body");
	expect(buttons).not.toContain("Fin");
});

it("bug eedecf9e: a tail that disappears just before the movement loops gets no button", () => {
	expect(buttons).not.toContain("Tail");
});
