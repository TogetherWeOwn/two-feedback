// @ts-expect-error Three.js ships without declarations.
import { Mesh, MeshStandardMaterial, PerspectiveCamera, Scene, Texture } from "three";
import { expect, it } from "vitest";
// @ts-expect-error The viewer is JavaScript.
import { makeSurface } from "../model/surface.js";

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
