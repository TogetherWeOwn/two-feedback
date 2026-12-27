import { afterEach, expect, it, vi } from "vitest";
// @ts-expect-error The browser's files have no types.
import { loadModel } from "../model/load.js";
import { item, openWorld } from "./world.ts";

afterEach(() => vi.unstubAllGlobals());

// A red pixel embedded in a triangle's Painted look. Plain has no picture.
const png = Uint8Array.from(
	atob(
		"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC",
	),
	(c) => c.charCodeAt(0),
);

function triangle() {
	const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
	const uv = new Float32Array([0, 0, 1, 0, 0, 1]);
	const bin = new Blob([positions, uv, png, new Uint8Array(3)]);
	const variants = [{ name: "Plain" }, { name: "Painted" }];
	const mappings = [{ material: 0, variants: [1] }];
	const primitive = {
		attributes: { POSITION: 0, TEXCOORD_0: 1 },
		material: 1,
		extensions: { KHR_materials_variants: { mappings } },
	};
	const json = JSON.stringify({
		asset: { version: "2.0" },
		extensionsUsed: ["KHR_materials_variants"],
		extensions: { KHR_materials_variants: { variants } },
		scene: 0,
		scenes: [{ nodes: [0] }],
		nodes: [{ mesh: 0, name: "Triangle" }],
		meshes: [{ primitives: [primitive] }],
		materials: [
			{ name: "Painted", pbrMetallicRoughness: { baseColorTexture: { index: 0 } } },
			{ name: "Plain" },
		],
		textures: [{ source: 0 }],
		images: [{ bufferView: 0, mimeType: "image/png" }],
		buffers: [{ byteLength: bin.size }],
		bufferViews: [
			{ buffer: 0, byteOffset: 60, byteLength: png.length },
			{ buffer: 0, byteLength: 36 },
			{ buffer: 0, byteOffset: 36, byteLength: 24 },
		],
		accessors: [
			{
				bufferView: 1,
				componentType: 5126,
				count: 3,
				type: "VEC3",
				min: [0, 0, 0],
				max: [1, 1, 0],
			},
			{ bufferView: 2, componentType: 5126, count: 3, type: "VEC2" },
		],
	});
	const padded = json.padEnd(Math.ceil(json.length / 4) * 4);
	return new Blob([
		"glTF",
		new Uint32Array([2, 28 + padded.length + bin.size, padded.length]),
		"JSON",
		padded,
		new Uint32Array([bin.size]),
		"BIN\0",
		bin,
	]);
}

// world.publish uses text for all the files. Upload the binary through the same API.
async function guestModel() {
	const world = openWorld();
	const work = item("Triangle");
	const src = "v1/model.glb";
	const poster = "v1/poster.webp";
	const [version] = work.versions;
	if (version) version.media = [{ src, poster, alt: "A triangle" }];
	const files: Record<string, string> = {};
	for (const [path, body] of [
		[src, triangle()],
		[poster, new Blob(["poster"])],
	] as const) {
		const digest = await crypto.subtle.digest("SHA-256", await body.arrayBuffer());
		const hash = [...new Uint8Array(digest)]
			.map((byte) => byte.toString(16).padStart(2, "0"))
			.join("");
		files[path] = hash;
		await world.agent(`/files/${hash}?path=${path}`, { method: "PUT", body });
	}
	const options = [
		{ value: "yes", label: "Yes", tone: "good" },
		{ value: "no", label: "No", tone: "bad" },
	];
	const about = { title: "Merch", description: "Shapes", position: 1, options };
	await world.agent("/items/merch/triangle", {
		method: "PUT",
		body: JSON.stringify({ about, item: work, files }),
	});
	await world.show("public", ["triangle"]);
	const device = world.openDevice();
	const file = (await device.items()).items[0]?.versions[0]?.media[0];
	if (file?.kind !== "model") throw new Error("Missing model on the item page");
	vi.stubGlobal("fetch", device.go);
	return file.src;
}

async function selectPaintedTwice(canDecode: boolean) {
	const src = await guestModel();
	vi.stubGlobal("screen", { width: 800, height: 600 });
	vi.stubGlobal("createImageBitmap", async (blob: Blob) => {
		const bytes = new Uint8Array(await blob.arrayBuffer());
		if (
			!canDecode ||
			blob.type !== "image/png" ||
			bytes.length !== png.length ||
			!bytes.every((byte, at) => byte === png[at])
		) {
			throw new DOMException("Cannot decode picture", "InvalidStateError");
		}
		return { width: 1, height: 1, close() {} };
	});
	const model = await loadModel(src, new AbortController().signal, () => {});
	const { looks } = model;
	const painted = looks.names.indexOf("Painted");
	if (painted < 0 || looks.names[looks.start] !== "Plain") throw new Error("Missing looks");
	async function select() {
		const materials = await looks.load(painted).catch(() => null);
		if (!materials) return "load failed";
		const [material] = materials;
		return { name: material.name, pictureWidth: material.map?.image.width ?? null };
	}
	try {
		const first = await select();
		canDecode = true;
		return { first, second: await select() };
	} finally {
		model.dispose();
	}
}

const painted = { name: "Painted", pictureWidth: 1 };

it("shows the embedded picture both times the guest selects Painted", async () => {
	expect(await selectPaintedTwice(true)).toEqual({ first: painted, second: painted });
});

it("bug 6c239ab0: reports a failed picture and shows it when the guest retries the look", async () => {
	expect(await selectPaintedTwice(false)).toEqual({ first: "load failed", second: painted });
});
