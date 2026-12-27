import { afterEach, expect, it, vi } from "vitest";
// @ts-expect-error The browser's files have no types.
import { loadModel } from "../model/load.js";

afterEach(() => vi.unstubAllGlobals());

// A triangle opens in Painted. Plain replaces its material and needs no picture.
function triangle() {
	const variants = [{ name: "Plain" }, { name: "Painted" }];
	const mappings = [{ material: 1, variants: [0] }];
	const primitive = {
		attributes: { POSITION: 0, TEXCOORD_0: 1 },
		material: 0,
		extensions: { KHR_materials_variants: { mappings } },
	};
	const bin = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1]);
	const json = JSON.stringify({
		asset: { version: "2.0" },
		extensionsUsed: ["KHR_materials_variants"],
		extensions: { KHR_materials_variants: { variants } },
		scenes: [{ nodes: [0] }],
		nodes: [{ mesh: 0 }],
		meshes: [{ primitives: [primitive] }],
		materials: [
			{
				name: "Painted",
				pbrMetallicRoughness: { baseColorFactor: [0, 1, 0, 1], baseColorTexture: { index: 0 } },
			},
			{ name: "Plain" },
		],
		textures: [{ source: 0 }],
		images: [{ bufferView: 2, mimeType: "image/png" }],
		buffers: [{ byteLength: bin.byteLength + 4 }],
		bufferViews: [
			{ buffer: 0, byteLength: 36 },
			{ buffer: 0, byteOffset: 36, byteLength: 24 },
			{ buffer: 0, byteOffset: 60, byteLength: 4 },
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
			{ bufferView: 1, componentType: 5126, count: 3, type: "VEC2" },
		],
	});
	const padded = json.padEnd(Math.ceil(json.length / 4) * 4);
	return new Blob([
		"glTF",
		new Uint32Array([2, 32 + padded.length + bin.byteLength, padded.length]),
		"JSON",
		padded,
		new Uint32Array([bin.byteLength + 4]),
		"BIN\0",
		bin,
		"oops",
	]);
}

it("lets the guest choose Plain when the opening Painted picture fails", async () => {
	vi.stubGlobal("fetch", async () => new Response(triangle()));
	vi.stubGlobal("createImageBitmap", async () => {
		throw new DOMException("Cannot decode picture", "InvalidStateError");
	});
	const model = await loadModel("model.glb", new AbortController().signal, () => {});
	try {
		const { looks } = model;
		expect(looks.names[looks.start]).toBe("Painted");
		expect(model.meshes[0].material.color.getHexString()).toBe("00ff00");
		expect((await looks.load(0))[0].name).toBe("Plain");
	} finally {
		model.dispose();
	}
});
