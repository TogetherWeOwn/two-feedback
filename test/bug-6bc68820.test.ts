// @ts-expect-error Three.js ships without types.
import { Box3, PerspectiveCamera, Raycaster, Scene, Vector3 } from "three";
import { beforeAll, expect, it, vi } from "vitest";
// @ts-expect-error The browser's files have no types.
import { makeProbe } from "../model/probe.js";
// @ts-expect-error The browser's files have no types.
import { followHands } from "../model/touch.js";

vi.stubGlobal("matchMedia", () => ({ matches: true })); // Reduced motion, one frame per gesture.
// @ts-expect-error The browser's files have no types.
const { makeOrbit, VIEW_ANGLE } = await import("../model/orbit.js");
vi.unstubAllGlobals();

// Zoom toward a recessed wall through the opening, then drag the pillar on its left.
const left = new Box3(new Vector3(-30, 0, -75), new Vector3(-0.04, 80, 0));
const wall = new Box3(new Vector3(-0.04, 0, -75), new Vector3(30, 80, -37.5));
const bounds = left.clone().union(wall);

// Raycast the probe's one pixel and encode its distance as RGB in place of WebGL.
function depthRenderer() {
	const caster = new Raycaster();
	const pixel = new Uint8Array(4);
	return {
		getClearAlpha: vi.fn(),
		getClearColor: vi.fn(),
		setClearColor: vi.fn(),
		setRenderTarget: vi.fn(),
		clear: () => pixel.fill(0),
		render(_: unknown, eye: InstanceType<typeof PerspectiveCamera>) {
			caster.setFromCamera({ x: 0, y: 0 }, eye);
			const hit =
				caster.ray.intersectBox(left, new Vector3()) ??
				caster.ray.intersectBox(wall, new Vector3());
			if (!hit) return;
			const d = Math.round((hit.distanceTo(eye.position) / eye.far) * 255 ** 3);
			pixel.set([Math.floor(d / 255 ** 2), Math.floor(d / 255) % 255, d % 255, 255]);
		},
		readRenderTargetPixels(
			_: unknown,
			_x: number,
			_y: number,
			_w: number,
			_h: number,
			out: Uint8Array,
		) {
			out.set(pixel);
		},
	};
}

function dragAt(depth: number) {
	const stage = Object.assign(new EventTarget(), {
		clientWidth: 512,
		clientHeight: 512,
		getBoundingClientRect: () => ({ left: 0, top: 0 }),
		closest: () => null,
		setPointerCapture: vi.fn(),
	});
	const camera = new PerspectiveCamera(VIEW_ANGLE);
	const probe = makeProbe(depthRenderer(), new Scene(), camera);
	const orbit = makeOrbit(camera, stage, probe, vi.fn());
	followHands(stage, new EventTarget(), orbit, probe, {
		signal: new AbortController().signal,
		onTouch: vi.fn(),
		onReset: vi.fn(),
	});
	orbit.setBox(bounds);
	orbit.showAll();
	orbit.step(16);

	const center = bounds.getCenter(new Vector3());
	const factor = (depth - center.z) / (camera.position.z - center.z);
	stage.dispatchEvent(
		Object.assign(new Event("wheel"), {
			clientX: 256,
			clientY: 256,
			ctrlKey: true,
			deltaY: Math.log(factor) * 100,
		}),
	);
	orbit.step(16);
	expect(camera.position.z).toBeCloseTo(depth);
	expect(camera.near).toBeLessThan(depth);

	const caster = new Raycaster();
	caster.setFromCamera({ x: -0.5, y: 0 }, camera);
	const held = caster.ray.intersectBox(left, new Vector3());
	const screenX = () => ((held.clone().project(camera).x + 1) * stage.clientWidth) / 2;
	const start = screenX();
	expect(start).toBeCloseTo(128);

	const pointer = (type: string, clientX: number) =>
		stage.dispatchEvent(
			Object.assign(new Event(type), { pointerId: 1, button: 2, clientX, clientY: 256 }),
		);
	pointer("pointerdown", 128);
	pointer("pointermove", 256);
	pointer("pointerup", 256);
	orbit.step(16);
	return screenX() - start;
}

// A setup error must fail the suite even when the close-up assertion expects a failure.
let control: number;
let closeUp: number;
beforeAll(() => {
	control = dragAt(0.9);
	closeUp = dragAt(0.6);
});

it("moves the held spot 128 pixels for a 128-pixel right drag at 0.9 m", () => {
	expect(control).toBeCloseTo(128, 1);
});

it("bug 6bc68820: a right drag at 0.6 m keeps the held spot under the pointer", () => {
	expect(closeUp).toBeCloseTo(128, 1);
});
