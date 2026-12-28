// Three ways to look at a surface: finished, only its shape, and the lines it is made of.
import { DoubleSide, LineBasicMaterial, MeshBasicMaterial, MeshStandardMaterial } from "three";
import { LAYERS } from "./probe.js";

const COLOR = { shape: "#b9aea4", lines: "#2a2523", edges: "#ffb765" };

const isGlass = ({ transparent, transmission }) => transparent || transmission > 0;

function oneColor(material) {
	material.onBeforeCompile = (shader) => {
		shader.fragmentShader = shader.fragmentShader.replace(
			"#include <color_fragment>",
			"#include <color_fragment>\ndiffuseColor.rgb = diffuse;",
		);
	};
	return material;
}

/**
 * The same surface in one color, without its pictures. Leaves and glass keep their outline and stay
 * see-through, because that is part of the shape.
 */
function plain(material, pass) {
	const { side, alphaTest, transparent, opacity, depthWrite, vertexColors } = material;
	const surface = {
		...{ side, alphaTest, transparent, opacity, depthWrite, vertexColors },
		color: COLOR[pass],
		map: transparent || alphaTest > 0 ? material.map : null,
	};
	const clay =
		pass === "edges"
			? new MeshBasicMaterial({ ...surface, wireframe: true })
			: new MeshStandardMaterial({
					...surface,
					flatShading: material.flatShading,
					roughness: 0.75,
					// The lines are drawn over it.
					polygonOffset: true,
					polygonOffsetFactor: 1,
					polygonOffsetUnits: 1,
				});
	return oneColor(clay);
}

function plainLine(material) {
	const { side, alphaTest, transparent, opacity, depthWrite, vertexColors } = material;
	return oneColor(
		new LineBasicMaterial({
			...{ side, alphaTest, transparent, opacity, depthWrite, vertexColors },
			color: COLOR.edges,
		}),
	);
}

export function makeSurface(renderer, scene, camera, meshes) {
	const clays = { shape: new Map(), lines: new Map(), edges: new Map() };
	const edgeLines = new Map();
	const hidden = new Set();
	let look = [];
	let kind = "finished";

	function paint(pass) {
		const clay = clays[pass];
		for (const [at, mesh] of meshes.entries()) {
			const own = look[at];
			if (clay && !clay.has(own)) clay.set(own, plain(own, pass));
			mesh.material = clay?.get(own) ?? own;
		}
	}

	function edgeLine(material) {
		if (!edgeLines.has(material)) edgeLines.set(material, plainLine(material));
		return edgeLines.get(material);
	}

	function paintLines() {
		const swapped = [];
		scene.traverseVisible((object) => {
			if (!object.isLine || !object.layers.isEnabled(LAYERS.model) || !object.material) return;
			const own = object.material;
			swapped.push([object, own]);
			object.material = Array.isArray(own) ? own.map(edgeLine) : edgeLine(own);
		});
		return swapped;
	}

	function dress() {
		paint(kind);
		for (const [at, mesh] of meshes.entries()) {
			const own = look[at];
			mesh.castShadow = !isGlass(own) || own.alphaTest > 0;
			mesh.receiveShadow = true;
			mesh.layers.disableAll();
			if (hidden.has(mesh)) continue;
			mesh.layers.enable(LAYERS.model);
			mesh.layers.enable(own.side === DoubleSide ? LAYERS.twoSided : LAYERS.oneSided);
			const isSolid = own.side === DoubleSide && !isGlass(own) && own.alphaTest === 0;
			if (isSolid) mesh.layers.enable(LAYERS.solid);
		}
		renderer.shadowMap.needsUpdate = true;
	}

	return {
		choose(name) {
			kind = name;
			dress();
		},
		/** Puts on a look: one material for each mesh. */
		wear(materials) {
			look = materials;
			dress();
		},
		/** Leaves only these meshes to see. */
		showOnly(shown) {
			hidden.clear();
			for (const mesh of meshes) if (!shown.includes(mesh)) hidden.add(mesh);
			dress();
		},
		draw() {
			camera.layers.set(LAYERS.model);
			camera.layers.enable(LAYERS.stage);
			renderer.render(scene, camera);
			if (kind !== "lines") return;
			camera.layers.set(LAYERS.model);
			paint("edges");
			const swapped = paintLines();
			renderer.autoClear = false;
			try {
				renderer.render(scene, camera);
			} finally {
				renderer.autoClear = true;
				for (const [object, own] of swapped) object.material = own;
				paint(kind);
			}
		},
	};
}
