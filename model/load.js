// Gets a model file and makes it ready to look at.
import { Texture, TextureSource } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

const PLAIN = { premultiplyAlpha: "none", colorSpaceConversion: "none" };

/** A phone runs out of memory before anyone sees more detail than this. */
const isPhone = () => Math.min(screen.width, screen.height) < 600;
const widest = () => (isPhone() ? 2048 : 4096);

async function readPicture(bytes, type) {
	const picture = await createImageBitmap(new Blob([bytes], { type }), PLAIN);
	const scale = widest() / Math.max(picture.width, picture.height);
	if (scale >= 1) return picture;
	const smaller = await createImageBitmap(picture, {
		...PLAIN,
		resizeWidth: Math.round(picture.width * scale),
		resizeHeight: Math.round(picture.height * scale),
		resizeQuality: "high",
	});
	picture.close();
	return smaller;
}

/**
 * Reads the pictures straight from the file. The loader would give each one a `blob:` address
 * first, and the site's policy would have to allow those.
 */
const ownPictures = (pictures) => (parser) => {
	const { images = [] } = parser.json;
	const sources = [];
	parser.loadImageSource = async (at) => {
		const { bufferView, mimeType } = images[at];
		sources[at] ??= parser
			.getDependency("bufferView", bufferView)
			.then((bytes) => readPicture(bytes, mimeType))
			.then((picture) => {
				pictures.push(picture);
				return new TextureSource(picture);
			});
		const texture = new Texture();
		texture.source = await sources[at];
		texture.needsUpdate = true;
		return texture;
	};
	return { name: "own-pictures" };
};

/** Downloads a file and says how much of it is here, from 0 to 1. */
async function download(src, signal, onProgress) {
	const response = await fetch(src, { signal });
	if (!response.ok) throw new Error(`The model answered ${response.status}`);
	const size = Number(response.headers.get("content-length"));
	let here = 0;
	const counted = response.body.pipeThrough(
		new TransformStream({
			transform(part, to) {
				here += part.length;
				if (size > 0) onProgress(Math.min(here / size, 1));
				to.enqueue(part);
			},
		}),
	);
	return new Response(counted).arrayBuffer();
}

/**
 * The looks in the file, such as "Realistic" and "Painted". A look is a list with one material for
 * each mesh, in the same order.
 */
function looksOf({ parser, userData }, meshes) {
	const variants = userData.gltfExtensions?.KHR_materials_variants?.variants ?? [];
	const worn = meshes.map((mesh) => {
		const { meshes: at, primitives } = parser.associations.get(mesh) ?? {};
		const first = parser.json.meshes[at]?.primitives[primitives].material;
		const { mappings = [] } = mesh.userData.gltfExtensions?.KHR_materials_variants ?? {};
		const inLook = (look) => mappings.find(({ variants }) => variants.includes(look))?.material;
		return { first, own: mesh.material, looks: variants.map((_, look) => inLook(look) ?? first) };
	});
	return {
		names: variants.map(({ name }) => name),
		start: variants.findIndex((_, look) => worn.every(({ first, looks }) => looks[look] === first)),
		/** The pictures of a look only load when someone asks for it. */
		load: (look) =>
			Promise.all(
				meshes.map(async ({ geometry }, at) => {
					const { first, own, looks } = worn[at];
					if (looks[look] === first) return own;
					const wearer = {
						geometry,
						material: await parser.getDependency("material", looks[look]),
					};
					parser.assignFinalMaterial(wearer);
					return wearer.material;
				}),
			),
	};
}

/** Whether a clip only holds a pose. Some programs write the same pose twice instead of once. */
const holdsStill = (clip) =>
	clip.tracks.every(({ values, times }) => {
		const size = values.length / times.length;
		return values.every((value, at) => Math.abs(value - values[at % size]) < 1e-4);
	});

export async function loadModel(src, signal, onProgress) {
	const file = await download(src, signal, onProgress);
	const pictures = [];
	const gltf = await new GLTFLoader().register(ownPictures(pictures)).parseAsync(file, "");
	const { scene, animations, userData } = gltf;
	const meshes = [];
	const extra = [];
	const parts = new Map();
	scene.traverse((object) => {
		if (object.isMesh) meshes.push(object);
		// The viewer has its own lights and camera.
		if (object.isLight || object.isCamera) extra.push(object);
		const { part } = object.userData;
		if (part) parts.set(part, [...(parts.get(part) ?? []), object]);
	});
	for (const object of extra) object.removeFromParent();
	// The loader only knows the size of a body in the pose it was made in, and would hide the rest.
	for (const mesh of meshes) if (mesh.isSkinnedMesh) mesh.frustumCulled = false;
	if (meshes.length === 0) throw new Error("There is nothing to see in this model");
	const { view = {}, light } = scene.userData;
	return {
		scene,
		meshes,
		parts,
		looks: looksOf({ parser: gltf.parser, userData }, meshes),
		poses: animations.map((clip) => ({ clip, isStill: holdsStill(clip) })),
		view: { around: view.around ?? 30, up: view.up ?? 12, light: view.light ?? light },
		dispose() {
			for (const picture of pictures) picture.close();
		},
	};
}
