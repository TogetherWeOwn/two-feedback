import { Buffer } from "node:buffer";
import {
	BufferGeometry,
	Float32BufferAttribute,
	Group,
	Line,
	LineBasicMaterial,
	LineLoop,
	Mesh,
	MeshStandardMaterial,
	NoToneMapping,
	PerspectiveCamera,
	Scene,
	SRGBColorSpace,
	Texture,
	// @ts-expect-error Three.js ships without declarations.
} from "three";
// @ts-expect-error Three.js ships without declarations.
import { WebGLLights } from "three/src/renderers/webgl/WebGLLights.js";
// @ts-expect-error Three.js ships without declarations.
import { WebGLPrograms } from "three/src/renderers/webgl/WebGLPrograms.js";
import { afterEach, expect, it, vi } from "vitest";
// @ts-expect-error The viewer is JavaScript.
import { loadModel } from "../model/load.js";
// @ts-expect-error The viewer is JavaScript.
import { LAYERS } from "../model/probe.js";
// @ts-expect-error The viewer is JavaScript.
import { makeSurface } from "../model/surface.js";

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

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

function makeRenderer(onRender: () => void) {
	return {
		shadowMap: {},
		autoClear: true,
		outputColorSpace: SRGBColorSpace,
		toneMapping: NoToneMapping,
		getContext: () => gl,
		getRenderTarget: () => null,
		state: { buffers: { depth: { getReversed: () => false } } },
		render: onRender,
	};
}

function compileFragment(
	renderer: ReturnType<typeof makeRenderer>,
	scene: Scene,
	object: unknown,
	material: { onBeforeCompile: (shader: unknown, renderer: unknown) => void },
) {
	const programs = WebGLPrograms(renderer, new Map(), new Set(), { precision: "highp" }, {}, {});
	const lights = WebGLLights().state;
	const shader = programs.getParameters(material, lights, [], scene, object, []);
	material.onBeforeCompile(shader, renderer);
	const program = programs.acquireProgram(shader, programs.getProgramCacheKey(shader));
	return program.fragmentShader.source as string;
}

// Left square is masked out by vertex alpha; right square is visible green with black LINES inside.
function modelWithLines() {
	const meshPositions = new Float32Array([
		-1.1, 0, 0, -0.1, 0, 0, -0.1, 1, 0, -1.1, 0, 0, -0.1, 1, 0, -1.1, 1, 0, 0.1, 0, 0, 1.1, 0, 0,
		1.1, 1, 0, 0.1, 0, 0, 1.1, 1, 0, 0.1, 1, 0,
	]);
	const meshColors = Buffer.from(
		[0, 0, 0, 0, 0, 0, 255, 255, 255, 255, 255, 255].flatMap((a) => [0, 200, 80, a]),
	);
	const linePositions = new Float32Array([
		0.22, 0.72, 0.005, 0.56, 0.72, 0.005, 0.22, 0.75, 0.005, 0.56, 0.75, 0.005, 0.22, 0.78, 0.005,
		0.56, 0.78, 0.005,
	]);
	const posBuf = Buffer.from(meshPositions.buffer);
	const lineBuf = Buffer.from(linePositions.buffer);
	const bin = Buffer.concat([posBuf, meshColors, lineBuf]);
	const json = JSON.stringify({
		asset: { version: "2.0" },
		scene: 0,
		scenes: [{ nodes: [0], extras: { view: { around: 0, up: 0 } } }],
		nodes: [{ mesh: 0 }],
		meshes: [
			{
				primitives: [
					{ mode: 4, attributes: { POSITION: 0, COLOR_0: 1 }, material: 0 },
					{ mode: 1, attributes: { POSITION: 2 }, material: 1 },
				],
			},
		],
		materials: [
			{ alphaMode: "MASK", alphaCutoff: 0.5 },
			{ pbrMetallicRoughness: { baseColorFactor: [0, 0, 0, 1] } },
		],
		buffers: [{ byteLength: bin.length }],
		bufferViews: [
			{ buffer: 0, byteOffset: 0, byteLength: posBuf.length },
			{ buffer: 0, byteOffset: posBuf.length, byteLength: meshColors.length },
			{ buffer: 0, byteOffset: posBuf.length + meshColors.length, byteLength: lineBuf.length },
		],
		accessors: [
			{
				bufferView: 0,
				componentType: 5126,
				count: 12,
				type: "VEC3",
				min: [-1.1, 0, 0],
				max: [1.1, 1, 0],
			},
			{ bufferView: 1, componentType: 5121, count: 12, type: "VEC4", normalized: true },
			{
				bufferView: 2,
				componentType: 5126,
				count: 6,
				type: "VEC3",
				min: [0.22, 0.72, 0.005],
				max: [0.56, 0.78, 0.005],
			},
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

function lineGeometry() {
	const geometry = new BufferGeometry();
	geometry.setAttribute("position", new Float32BufferAttribute([0, 0, 0, 1, 0, 0], 3));
	return geometry;
}

it("Lines gives the renderer each mesh's mask for both the fill and the edges", () => {
	const map = new Texture();
	const meshes = [new Mesh(), new Mesh()];
	const scene = new Scene().add(...meshes);
	const draws: unknown[] = [];
	const renderer = {
		shadowMap: {},
		render() {
			for (const mesh of meshes) {
				const { wireframe, vertexColors, map, alphaTest } = scene.overrideMaterial ?? mesh.material;
				draws.push({ wireframe, vertexColors, map, alphaTest });
			}
		},
	};
	const surface = makeSurface(renderer, scene, new PerspectiveCamera(), meshes);
	surface.wear([
		new MeshStandardMaterial({ vertexColors: true, alphaTest: 0.5 }),
		new MeshStandardMaterial({ map, alphaTest: 0.25 }),
	]);
	surface.choose("lines");
	surface.draw();

	const vertexMask = { vertexColors: true, map: null, alphaTest: 0.5 };
	const textureMask = { vertexColors: false, map, alphaTest: 0.25 };
	expect(draws).toEqual([
		{ ...vertexMask, wireframe: false },
		{ ...textureMask, wireframe: false },
		{ ...vertexMask, wireframe: true },
		{ ...textureMask, wireframe: true },
	]);
});

it("Lines paints visible standalone lines orange, keeps mesh masks, and restores original materials", async () => {
	const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
	const glb = modelWithLines();
	vi.stubGlobal(
		"fetch",
		async () => new Response(glb, { headers: { "content-type": "model/gltf-binary" } }),
	);
	const { scene: model, meshes } = await loadModel(
		"https://example.test/lines.glb",
		new AbortController().signal,
		() => {},
	);
	expect(meshes).toHaveLength(1);
	const [mesh] = meshes;
	const lines: { isLine?: boolean; material: LineBasicMaterial }[] = [];
	model.traverse((object: { isLine?: boolean; material: LineBasicMaterial }) => {
		if (object.isLine) lines.push(object);
	});
	expect(lines).toHaveLength(1);
	const [line] = lines;
	if (!line) throw new Error("Missing standalone line");
	const ownMesh = mesh.material;
	const ownLine = line.material;
	expect(ownLine.color.getHexString()).toBe("000000");

	const scene = new Scene().add(model);
	const passes: {
		meshColor: string;
		meshWireframe: boolean;
		meshVertexColors: boolean;
		meshAlphaTest: number;
		lineColor: string;
		lineMat: LineBasicMaterial;
		lineIsBasic: boolean;
	}[] = [];
	const renderer = makeRenderer(() => {
		const meshMat = scene.overrideMaterial ?? mesh.material;
		const lineMat = scene.overrideMaterial ?? line.material;
		passes.push({
			meshColor: meshMat.color.getHexString(),
			meshWireframe: Boolean(meshMat.wireframe),
			meshVertexColors: Boolean(meshMat.vertexColors),
			meshAlphaTest: meshMat.alphaTest,
			lineColor: lineMat.color.getHexString(),
			lineMat,
			lineIsBasic: Boolean(lineMat.isLineBasicMaterial),
		});
	});
	const surface = makeSurface(renderer, scene, new PerspectiveCamera(), meshes);
	surface.wear([ownMesh]);

	surface.choose("finished");
	surface.draw();
	expect(passes.at(-1)).toMatchObject({
		meshWireframe: false,
		meshVertexColors: true,
		meshAlphaTest: 0.5,
		lineColor: "000000",
		lineMat: ownLine,
	});

	surface.choose("shape");
	surface.draw();
	expect(passes.at(-1)).toMatchObject({
		meshColor: "b9aea4",
		meshWireframe: false,
		meshVertexColors: true,
		meshAlphaTest: 0.5,
		lineColor: "000000",
		lineMat: ownLine,
	});

	passes.length = 0;
	surface.choose("lines");
	surface.draw();
	expect(passes).toHaveLength(2);
	const [fillPass, edgePass] = passes;
	if (!fillPass || !edgePass) throw new Error("Expected fill and edge passes");
	expect(fillPass).toMatchObject({
		meshColor: "2a2523",
		meshWireframe: false,
		meshVertexColors: true,
		meshAlphaTest: 0.5,
	});
	expect(edgePass).toMatchObject({
		meshColor: "ffb765",
		meshWireframe: true,
		meshVertexColors: true,
		meshAlphaTest: 0.5,
		lineColor: "ffb765",
		lineIsBasic: true,
	});
	const firstOrange = edgePass.lineMat;
	const fragment = compileFragment(renderer, scene, line, firstOrange);
	const colorInclude = fragment.indexOf("#include <color_fragment>");
	const override = fragment.indexOf("diffuseColor.rgb = diffuse;");
	expect(override).toBeGreaterThan(-1);
	if (colorInclude >= 0) expect(override).toBeGreaterThan(colorInclude);
	expect(line.material).toBe(ownLine);

	passes.length = 0;
	surface.draw();
	expect(passes[1]?.lineMat).toBe(firstOrange);

	surface.choose("finished");
	surface.draw();
	expect(line.material).toBe(ownLine);
	expect(mesh.material).toBe(ownMesh);
	expect(warn).not.toHaveBeenCalled();
});

it("Lines skips hidden and stage lines, keeps line masks, and restores on render error", () => {
	const mesh = new Mesh();
	const ownMesh = new MeshStandardMaterial({ vertexColors: true, alphaTest: 0.5 });
	const ownVisibleLine = new LineBasicMaterial({ color: "#000000" });
	const ownLoop = new LineBasicMaterial({ color: "#000000" });
	const ownMasked = new LineBasicMaterial({
		color: "#000000",
		vertexColors: true,
		alphaTest: 0.5,
		transparent: true,
		opacity: 0.25,
		depthWrite: false,
	});
	const ownHidden = new LineBasicMaterial({ color: "#000000" });
	const ownGrouped = new LineBasicMaterial({ color: "#000000" });
	const ownStage = new LineBasicMaterial({ color: "#000000" });

	const visibleLine = new Line(lineGeometry(), ownVisibleLine);
	visibleLine.layers.set(LAYERS.model);
	const loop = new LineLoop(lineGeometry(), ownLoop);
	loop.layers.set(LAYERS.model);
	const maskedLine = new Line(lineGeometry(), ownMasked);
	maskedLine.layers.set(LAYERS.model);
	const hiddenLine = new Line(lineGeometry(), ownHidden);
	hiddenLine.layers.set(LAYERS.model);
	hiddenLine.visible = false;
	const hiddenGroup = new Group();
	hiddenGroup.visible = false;
	const groupedLine = new Line(lineGeometry(), ownGrouped);
	groupedLine.layers.set(LAYERS.model);
	hiddenGroup.add(groupedLine);
	const stageLine = new Line(lineGeometry(), ownStage);
	stageLine.layers.set(LAYERS.stage);

	const scene = new Scene().add(
		mesh,
		visibleLine,
		loop,
		maskedLine,
		hiddenLine,
		hiddenGroup,
		stageLine,
	);
	let renderCount = 0;
	let shouldThrow = false;
	const snapshots: {
		visible: LineBasicMaterial;
		loop: LineBasicMaterial;
		masked: LineBasicMaterial;
		hidden: LineBasicMaterial;
		grouped: LineBasicMaterial;
		stage: LineBasicMaterial;
	}[] = [];
	const renderer = makeRenderer(() => {
		renderCount++;
		if (renderCount === 2) {
			snapshots.push({
				visible: visibleLine.material,
				loop: loop.material,
				masked: maskedLine.material,
				hidden: hiddenLine.material,
				grouped: groupedLine.material,
				stage: stageLine.material,
			});
			if (shouldThrow) throw new Error("draw failed");
		}
	});
	const surface = makeSurface(renderer, scene, new PerspectiveCamera(), [mesh]);
	surface.wear([ownMesh]);
	surface.choose("lines");
	surface.draw();

	const [snapshot] = snapshots;
	if (!snapshot) throw new Error("Missing edge snapshot");
	expect(snapshot.visible.color.getHexString()).toBe("ffb765");
	expect(snapshot.loop.color.getHexString()).toBe("ffb765");
	expect(snapshot.masked).toMatchObject({
		vertexColors: true,
		alphaTest: 0.5,
		transparent: true,
		opacity: 0.25,
		depthWrite: false,
	});
	expect(snapshot.masked.color.getHexString()).toBe("ffb765");
	const fragment = compileFragment(renderer, scene, maskedLine, snapshot.masked);
	const override = fragment.indexOf("diffuseColor.rgb = diffuse;");
	const cutoff = fragment.search(/if\s*\(\s*diffuseColor\.a\s*<\s*alphaTest\s*\)\s*discard/);
	expect(override).toBeGreaterThan(-1);
	expect(cutoff).toBeGreaterThan(override);
	expect(snapshot.hidden).toBe(ownHidden);
	expect(snapshot.grouped).toBe(ownGrouped);
	expect(snapshot.stage).toBe(ownStage);
	expect(visibleLine.material).toBe(ownVisibleLine);
	expect(loop.material).toBe(ownLoop);
	expect(maskedLine.material).toBe(ownMasked);

	renderCount = 0;
	shouldThrow = true;
	expect(() => surface.draw()).toThrow("draw failed");
	expect(renderer.autoClear).toBe(true);
	expect(visibleLine.material).toBe(ownVisibleLine);
	expect(loop.material).toBe(ownLoop);
	expect(maskedLine.material).toBe(ownMasked);
	expect(mesh.material.color.getHexString()).toBe("2a2523");
});
