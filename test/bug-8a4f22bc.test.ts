import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
// @ts-expect-error Three.js ships without declarations.
import { NoToneMapping, PerspectiveCamera, Scene, SRGBColorSpace } from "three";
// @ts-expect-error Three.js ships without declarations.
import { WebGLLights } from "three/src/renderers/webgl/WebGLLights.js";
// @ts-expect-error Three.js ships without declarations.
import { WebGLPrograms } from "three/src/renderers/webgl/WebGLPrograms.js";
import { afterEach, expect, it, vi } from "vitest";
// @ts-expect-error The viewer is JavaScript.
import { loadModel } from "../model/load.js";
// @ts-expect-error The viewer is JavaScript.
import { makeSurface } from "../model/surface.js";
import { item, openWorld } from "./world.ts";

// Two triangles with constant vertex alpha. The left one is fully masked out.
function triangles() {
	const positions = new Float32Array([-1, 0, 0, 0, 0, 0, -1, 1, 0, 0, 0, 0, 1, 0, 0, 1, 1, 0]);
	const colors = Buffer.from([0, 0, 0, 255, 255, 255].flatMap((a) => [255, 0, 0, a]));
	const bin = Buffer.concat([Buffer.from(positions.buffer), colors]);
	const json = JSON.stringify({
		asset: { version: "2.0" },
		scene: 0,
		scenes: [{ nodes: [0] }],
		nodes: [{ mesh: 0 }],
		meshes: [{ primitives: [{ attributes: { POSITION: 0, COLOR_0: 1 }, material: 0 }] }],
		materials: [{ alphaMode: "MASK", alphaCutoff: 0.5 }],
		buffers: [{ byteLength: bin.length }],
		bufferViews: [
			{ buffer: 0, byteLength: positions.byteLength },
			{ buffer: 0, byteOffset: positions.byteLength, byteLength: colors.length },
		],
		accessors: [
			{
				bufferView: 0,
				componentType: 5126,
				count: 6,
				type: "VEC3",
				min: [-1, 0, 0],
				max: [1, 1, 0],
			},
			{ bufferView: 1, componentType: 5121, count: 6, type: "VEC4", normalized: true },
		],
	});
	const padded = Buffer.from(json.padEnd(Math.ceil(json.length / 4) * 4));
	const header = Buffer.alloc(20);
	header.write("glTF");
	header.writeUInt32LE(2, 4);
	header.writeUInt32LE(28 + padded.length + bin.length, 8);
	header.writeUInt32LE(padded.length, 12);
	header.write("JSON", 16);
	const chunk = Buffer.alloc(8);
	chunk.writeUInt32LE(bin.length);
	chunk.write("BIN", 4);
	return Buffer.concat([header, padded, chunk, bin]);
}

async function openModel() {
	const world = openWorld();
	const work = item("Triangles");
	const src = "v1/model.glb";
	const poster = "v1/poster.webp";
	const [version] = work.versions;
	if (version) version.media = [{ src, poster, alt: "Two triangles" }];
	const files: Record<string, string> = {};
	const uploads = { [src]: triangles(), [poster]: Buffer.from("poster") };
	for (const [path, body] of Object.entries(uploads)) {
		const hash = createHash("sha256").update(body).digest("hex");
		files[path] = hash;
		await world.agent(`/files/${hash}?path=${path}`, { method: "PUT", body });
	}
	const options = [
		{ value: "yes", label: "Yes", tone: "good" },
		{ value: "no", label: "No", tone: "bad" },
	];
	const about = { title: "Merch", description: "Models", position: 1, options };
	await world.agent("/items/merch/triangles", {
		method: "PUT",
		body: JSON.stringify({ about, item: work, files }),
	});
	await world.show("public", ["triangles"]);
	const device = world.openDevice();
	const file = (await device.items()).items[0]?.versions[0]?.media[0];
	if (file?.kind !== "model") throw new Error("Missing model");
	vi.stubGlobal("fetch", device.go);
	return loadModel(file.src, new AbortController().signal, () => {});
}

afterEach(() => vi.unstubAllGlobals());

// Capture the shader source Three.js submits, up to the point where a GPU would compile it.
const gl = {
	createProgram: () => ({}),
	createShader: () => ({ source: "" }),
	shaderSource(shader: { source: string }, source: string) {
		shader.source = source;
	},
	compileShader() {},
	attachShader() {},
	bindAttribLocation() {},
	linkProgram() {},
};

async function visibleTriangles() {
	const { scene: model, meshes } = await openModel();
	const [mesh] = meshes;
	const scene = new Scene().add(model);
	const filled: string[][] = [];
	const renderer = {
		shadowMap: {},
		outputColorSpace: SRGBColorSpace,
		toneMapping: NoToneMapping,
		getContext: () => gl,
		getRenderTarget: () => null,
		state: { buffers: { depth: { getReversed: () => false } } },
		render() {
			// Lines draws the wireframe over the filled triangles in a separate pass.
			if (!scene.overrideMaterial) filled.push(visible());
		},
	};
	const programs = WebGLPrograms(renderer, new Map(), new Set(), { precision: "highp" }, {}, {});
	const lights = WebGLLights().state;
	const surface = makeSurface(renderer, scene, new PerspectiveCamera(), meshes);
	surface.wear([mesh.material]);

	function visible() {
		const { material, geometry } = mesh;
		const shader = programs.getParameters(material, lights, [], scene, mesh, []);
		material.onBeforeCompile(shader, renderer);
		const program = programs.acquireProgram(shader, programs.getProgramCacheKey(shader));
		const fragment: string = program.fragmentShader.source;
		// Evaluate only the untextured alpha mask. Each triangle has constant alpha.
		const cutoff = fragment.search(/if\s*\(\s*diffuseColor\.a\s*<\s*alphaTest\s*\)\s*discard/);
		if (cutoff < 0) throw new Error("Unrecognized alpha test in the fragment shader");
		const usesAlpha =
			fragment.includes("#define USE_COLOR_ALPHA") &&
			/diffuseColor(\.a)?\s*\*=\s*vColor(\.a)?\s*;/.test(fragment.slice(0, cutoff));
		const threshold = fragment.includes("#define USE_ALPHATEST") ? material.alphaTest : 0;
		return ["left", "right"].filter((_, i) => {
			const alpha = usesAlpha ? geometry.attributes.color.getW(i * 3) : 1;
			return material.opacity * alpha >= threshold;
		});
	}

	function draw(mode: string) {
		surface.choose(mode);
		surface.draw();
		const basePass = filled.pop();
		if (!basePass) throw new Error(`No base pass for ${mode}`);
		return basePass;
	}
	return { finished: draw("finished"), shape: draw("shape"), lines: draw("lines") };
}

it("Finished shows only the opaque triangle of a vertex-masked model", async () => {
	const { finished } = await visibleTriangles();
	expect(finished).toEqual(["right"]);
});

it("bug 8a4f22bc: Shape only and Lines keep the masked triangle hidden", async () => {
	const { shape, lines } = await visibleTriangles();
	expect({ shape, lines }).toEqual({ shape: ["right"], lines: ["right"] });
});
