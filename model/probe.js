// Finds out what is in front of the camera, by drawing a few pixels that hold distances instead of
// colors. The graphics chip does the work, so it is as quick for a large place as for a coin, and
// it is right for every pose.
import {
	Color,
	DoubleSide,
	FrontSide,
	NearestFilter,
	PerspectiveCamera,
	ShaderMaterial,
	Vector3,
	WebGLRenderTarget,
} from "three";

/** Which meshes a drawing includes. The viewer's own floor and person are on `STAGE`. */
export const LAYERS = { model: 0, stage: 1, oneSided: 2, twoSided: 3, solid: 4 };

const VERTEX = `
#include <common>
#include <batching_pars_vertex>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
varying vec3 vPlace;
void main() {
	#include <batching_vertex>
	#include <skinbase_vertex>
	#include <morphinstance_vertex>
	#include <begin_vertex>
	#include <morphtarget_vertex>
	#include <skinning_vertex>
	#include <project_vertex>
	vPlace = mvPosition.xyz;
}`;

/** The distance goes in red, green and blue. Alpha says whether it is a front or a back. */
const FRAGMENT = `
varying vec3 vPlace;
uniform float reach;
void main() {
	vec3 far = fract(min(length(vPlace) / reach, 0.999999) * vec3(1.0, 255.0, 65025.0));
	far.xy -= far.yz / 255.0;
	gl_FragColor = vec4(far, gl_FrontFacing ? 1.0 : 0.5);
}`;

const WIDE = 8;

export function makeProbe(renderer, scene, camera) {
	const target = new WebGLRenderTarget(WIDE * 2, WIDE, {
		minFilter: NearestFilter,
		magFilter: NearestFilter,
	});
	const pixels = new Uint8Array(WIDE * 2 * WIDE * 4);
	const materialFor = (side) =>
		new ShaderMaterial({
			vertexShader: VERTEX,
			fragmentShader: FRAGMENT,
			uniforms: { reach: { value: 1 } },
			side,
		});
	const front = materialFor(FrontSide);
	const both = materialFor(DoubleSide);
	const eye = new PerspectiveCamera();
	const wide = new PerspectiveCamera(100, 1);
	const color = new Color();

	/** Draws distances instead of the picture, and puts everything back after. */
	function drawing(draw) {
		const alpha = renderer.getClearAlpha();
		renderer.getClearColor(color);
		renderer.setClearColor(0, 0);
		renderer.setRenderTarget(target);
		renderer.clear();
		renderer.autoClear = false;
		draw();
		renderer.readRenderTargetPixels(target, 0, 0, WIDE * 2, WIDE, pixels);
		scene.overrideMaterial = null;
		renderer.autoClear = true;
		renderer.setRenderTarget(null);
		renderer.setClearColor(color, alpha);
	}

	function render(from, material, layer) {
		material.uniforms.reach.value = from.far;
		from.layers.set(layer);
		scene.overrideMaterial = material;
		renderer.setRenderTarget(target);
		renderer.render(scene, from);
	}

	/** The distance in a pixel, and whether it is the inside of something. */
	function read(at, reach) {
		const [r, g, b, alpha] = pixels.subarray(at * 4, at * 4 + 4);
		if (alpha === 0) return null;
		return { away: ((r + g / 255 + b / 65025) / 255) * reach, isInside: alpha < 200 };
	}

	/** The spot on the model at a place in the picture, from 0 to 1 across and down. */
	function spotAt(across, down) {
		// A camera takes the shape of the picture it is told to be a part of.
		const [width, height] = [1000 * camera.aspect, 1000];
		eye.copy(camera);
		eye.setViewOffset(width, height, across * width - 0.5, down * height - 0.5, 1, 1);
		target.viewport.set(0, 0, 1, 1);
		drawing(() => {
			render(eye, front, LAYERS.oneSided);
			render(eye, both, LAYERS.twoSided);
		});
		const hit = read(0, eye.far);
		if (!hit) return null;
		const ray = new Vector3(across * 2 - 1, 1 - down * 2, 0.5).unproject(camera);
		return ray.sub(camera.position).setLength(hit.away).add(camera.position);
	}

	/**
	 * How far it is to get out, going backward, for a camera inside something solid. It is inside when
	 * most of what it sees in front and behind is the inside of a surface. One sheet, such as a cape
	 * or a roof, isn't enough.
	 */
	function wallBehind(place, backward, reach) {
		wide.near = reach * 1e-5;
		wide.far = reach;
		wide.position.copy(place);
		drawing(() => {
			for (const [at, way] of [1, -1].entries()) {
				wide.lookAt(backward.clone().multiplyScalar(way).add(place));
				wide.updateProjectionMatrix();
				wide.updateMatrixWorld();
				target.viewport.set(at * WIDE, 0, WIDE, WIDE);
				render(wide, both, LAYERS.solid);
			}
		});
		const seen = Array.from({ length: WIDE * WIDE * 2 }, (_, at) => read(at, reach));
		if (seen.filter((hit) => hit?.isInside).length < seen.length * 0.6) return 0;
		const straight = seen[(WIDE / 2) * WIDE * 2 + WIDE / 2];
		if (straight?.isInside) return straight.away;
		return Math.max(
			...seen.map((hit, at) => (hit?.isInside && at % (WIDE * 2) < WIDE ? hit.away : 0)),
		);
	}

	return { spotAt, wallBehind };
}
