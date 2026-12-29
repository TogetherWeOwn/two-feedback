// @ts-expect-error Three.js ships without types.
import { Box3, MathUtils, PerspectiveCamera, Raycaster, Scene, Vector3 } from "three";
import { expect, it, vi } from "vitest";
// @ts-expect-error The browser's files have no types.
import { makeProbe } from "../model/probe.js";
// @ts-expect-error The browser's files have no types.
import { followHands } from "../model/touch.js";

vi.stubGlobal("matchMedia", () => ({ matches: true })); // Reduced motion, one frame per gesture.
// @ts-expect-error The browser's files have no types.
const { makeOrbit, VIEW_ANGLE } = await import("../model/orbit.js");
vi.unstubAllGlobals();

// PR #23 geometry: near pillar on the left (z = 0), recessed wall behind the opening (z = -37.5).
const left = new Box3(new Vector3(-30, 0, -75), new Vector3(-0.04, 80, 0));
const wall = new Box3(new Vector3(-0.04, 0, -75), new Vector3(30, 80, -37.5));
const room = left.clone().union(wall);

// 1.8 m statue fixture: foreground part (z = 0.45) beside a deeper torso (z = 0.05).
const statueFront = new Box3(new Vector3(-0.45, 0, -0.45), new Vector3(-0.01, 1.8, 0.45));
const statueTorso = new Box3(new Vector3(-0.01, 0, -0.45), new Vector3(0.45, 1.8, 0.05));
const statue = statueFront.clone().union(statueTorso);

// 1.8 m figure standing on a 1 mm thick flat floor.
const flatFloor = new Box3(new Vector3(-2, -0.001, -2), new Vector3(2, 0, 2));
const figure = new Box3(new Vector3(-0.3, 0, -0.4), new Vector3(0.3, 1.8, 0));

// Raycast the probe's one pixel and encode the closest visible hit as RGB in place of WebGL.
function depthRenderer(boxes: InstanceType<typeof Box3>[]) {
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
			let best = Number.POSITIVE_INFINITY;
			for (const box of boxes) {
				const hit = caster.ray.intersectBox(box, new Vector3());
				if (!hit) continue;
				const distance = hit.distanceTo(eye.position);
				if (distance >= eye.near && distance <= eye.far && distance < best) best = distance;
			}
			if (!Number.isFinite(best)) return;
			const d = Math.round(Math.min(best / eye.far, 0.999999) * 255 ** 3);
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

interface ViewerOptions {
	width?: number;
	height?: number;
	view?: { around?: number; up?: number };
}

function openViewer(
	boxes: InstanceType<typeof Box3>[],
	{ width = 512, height = 512, view = {} }: ViewerOptions = {},
) {
	const bounds = boxes.reduce((all, box) => all.union(box), new Box3());
	const stage = Object.assign(new EventTarget(), {
		clientWidth: width,
		clientHeight: height,
		getBoundingClientRect: () => ({ left: 0, top: 0 }),
		closest: () => null,
		setPointerCapture: vi.fn(),
	});
	const dialog = Object.assign(new EventTarget(), {
		matches: () => false,
	});
	const camera = new PerspectiveCamera(VIEW_ANGLE, width / height);
	const probe = makeProbe(depthRenderer(boxes), new Scene(), camera);
	const orbit = makeOrbit(camera, stage, probe, vi.fn());
	followHands(stage, dialog, orbit, probe, {
		signal: new AbortController().signal,
		onTouch: vi.fn(),
		onReset: vi.fn(),
	});
	orbit.setBox(bounds);
	orbit.showAll(view);
	orbit.step(16);

	const pointer = (
		type: string,
		button: number,
		clientX: number,
		clientY: number,
		pointerId = 1,
	) => {
		stage.dispatchEvent(Object.assign(new Event(type), { pointerId, button, clientX, clientY }));
	};
	const doubleClick = (clientX: number, clientY: number) => {
		pointer("pointerdown", 0, clientX, clientY);
		pointer("pointerup", 0, clientX, clientY);
		pointer("pointerdown", 0, clientX, clientY);
		pointer("pointerup", 0, clientX, clientY);
		orbit.step(16);
	};
	const wheelZoom = (clientX: number, clientY: number, deltas: readonly number[]) => {
		for (const deltaY of deltas) {
			stage.dispatchEvent(
				Object.assign(new Event("wheel"), {
					clientX,
					clientY,
					ctrlKey: true,
					deltaY,
				}),
			);
			orbit.step(16);
		}
	};
	const shiftArrow = (key: string) => {
		dialog.dispatchEvent(Object.assign(new Event("keydown"), { key, shiftKey: true }));
		orbit.step(16);
	};
	const rightDrag = (x1: number, y1: number, x2: number, y2: number) => {
		pointer("pointerdown", 2, x1, y1);
		pointer("pointermove", 2, x2, y2);
		pointer("pointerup", 2, x2, y2);
		orbit.step(16);
	};
	const pinch = (clientX: number, clientY: number, half: number, grow: number) => {
		pointer("pointerdown", 0, clientX - half, clientY, 1);
		pointer("pointerdown", 0, clientX + half, clientY, 2);
		pointer("pointermove", 0, clientX - half - grow, clientY, 1);
		pointer("pointermove", 0, clientX + half + grow, clientY, 2);
		pointer("pointerup", 0, clientX - half - grow, clientY, 1);
		pointer("pointerup", 0, clientX + half + grow, clientY, 2);
		orbit.step(16);
	};
	const screenPos = (point: InstanceType<typeof Vector3>) => {
		const p = point.clone().project(camera);
		return {
			x: ((p.x + 1) * stage.clientWidth) / 2,
			y: ((1 - p.y) * stage.clientHeight) / 2,
		};
	};
	const screenX = (point: InstanceType<typeof Vector3>) => screenPos(point).x;

	return {
		bounds,
		camera,
		probe,
		orbit,
		stage,
		doubleClick,
		wheelZoom,
		shiftArrow,
		rightDrag,
		pinch,
		screenPos,
		screenX,
	};
}

function closestOf(bounds: InstanceType<typeof Box3>) {
	return Math.max(bounds.getSize(new Vector3()).length() / 2, 1e-4) * 0.012;
}

function roomWallShiftControl() {
	const viewer = openViewer([left, wall]);
	viewer.wheelZoom(256, 256, [-600]);
	expect(viewer.camera.position.z).toBeCloseTo(-36.75, 4);
	const wallPoint = new Vector3(viewer.camera.position.x, 40, -37.5);
	const before = viewer.screenX(wallPoint);
	viewer.shiftArrow("ArrowRight");
	return viewer.screenX(wallPoint) - before;
}

const ZOOM_SEQUENCES = [
	["1x -500", [-500]],
	["4x -100", [-100, -100, -100, -100]],
	["5x -100", [-100, -100, -100, -100, -100]],
] as const;

for (const [label, deltas] of ZOOM_SEQUENCES) {
	it(`keeps Shift+ArrowRight at full speed after near-then-far zoom (${label})`, () => {
		const control = roomWallShiftControl();
		expect(control).toBeCloseTo(-60, 1);

		const viewer = openViewer([left, wall]);
		viewer.doubleClick(255, 256);
		for (let i = 0; i < 4; i++) viewer.doubleClick(256, 256);
		expect(viewer.orbit.goal.away).toBeCloseTo(0.75, 4);

		for (let i = 0; i < 10; i++) viewer.shiftArrow("ArrowRight");
		expect(viewer.camera.position.x).toBeGreaterThan(0.1);

		viewer.wheelZoom(256, 256, deltas);
		expect(viewer.camera.position.z).toBeCloseTo(-36.75, 4);

		const wallPoint = new Vector3(viewer.camera.position.x, 40, -37.5);
		const before = viewer.screenX(wallPoint);
		viewer.shiftArrow("ArrowRight");
		const shift = viewer.screenX(wallPoint) - before;
		expect(shift).toBeCloseTo(control, 1);
		expect(shift).toBeCloseTo(-60, 1);
	});
}

it("keeps true-sky background right-drag at full speed after near-then-far zoom", () => {
	const controlViewer = openViewer([left, wall]);
	controlViewer.doubleClick(260, 66);
	controlViewer.wheelZoom(256, 256, [-600]);
	for (let i = 0; i < 6; i++) controlViewer.shiftArrow("ArrowUp");
	expect(controlViewer.probe.spotAt(0.5, 32 / 512)).toBeNull();
	const controlPoint = new Vector3(
		controlViewer.camera.position.x,
		controlViewer.camera.position.y - 0.05,
		-37.5,
	);
	const controlStart = controlViewer.screenX(controlPoint);
	controlViewer.rightDrag(256, 32, 128, 32);
	const controlShift = controlViewer.screenX(controlPoint) - controlStart;
	expect(controlShift).toBeCloseTo(-128, 1);

	const viewer = openViewer([left, wall]);
	viewer.doubleClick(255, 22);
	for (let i = 0; i < 4; i++) viewer.doubleClick(256, 256);
	expect(viewer.orbit.goal.away).toBeCloseTo(0.75, 4);

	for (let i = 0; i < 10; i++) viewer.shiftArrow("ArrowRight");
	for (let i = 0; i < 6; i++) viewer.shiftArrow("ArrowUp");
	expect(viewer.camera.position.x).toBeGreaterThan(0.1);

	viewer.wheelZoom(256, 260, [-500]);
	expect(viewer.probe.spotAt(0.5, 32 / 512)).toBeNull();

	const wallPoint = new Vector3(viewer.camera.position.x, viewer.camera.position.y - 0.05, -37.5);
	const start = viewer.screenX(wallPoint);
	expect(start).toBeGreaterThan(0);
	expect(start).toBeLessThan(viewer.stage.clientWidth);

	viewer.rightDrag(256, 32, 128, 32);
	const shift = viewer.screenX(wallPoint) - start;
	expect(shift).toBeCloseTo(controlShift, 1);
	expect(shift).toBeCloseTo(-128, 1);
});

it("keeps Shift+ArrowRight at full speed after near-then-far zoom on a 1.8 m statue", () => {
	const closest = closestOf(statue);

	const controlViewer = openViewer([statueFront, statueTorso]);
	controlViewer.doubleClick(256, 256);
	controlViewer.wheelZoom(256, 256, [-600]);
	expect(controlViewer.camera.position.z).toBeCloseTo(0.05 + closest, 4);
	const controlPoint = new Vector3(controlViewer.camera.position.x, 0.9, 0.05);
	const controlStart = controlViewer.screenX(controlPoint);
	controlViewer.shiftArrow("ArrowRight");
	const controlShift = controlViewer.screenX(controlPoint) - controlStart;
	expect(controlShift).toBeCloseTo(-60, 1);

	const viewer = openViewer([statueFront, statueTorso]);
	viewer.doubleClick(252, 256);
	for (let i = 0; i < 4; i++) viewer.doubleClick(256, 256);
	expect(viewer.orbit.goal.away).toBeCloseTo(closest, 4);

	for (let i = 0; i < 50 && viewer.camera.position.x <= 0.01; i++) {
		viewer.shiftArrow("ArrowRight");
	}
	expect(viewer.camera.position.x).toBeGreaterThan(0.01);

	viewer.wheelZoom(256, 256, [-500]);
	expect(viewer.camera.position.z).toBeCloseTo(0.05 + closest, 4);

	const torsoPoint = new Vector3(viewer.camera.position.x, 0.9, 0.05);
	const start = viewer.screenX(torsoPoint);
	viewer.shiftArrow("ArrowRight");
	const shift = viewer.screenX(torsoPoint) - start;
	expect(shift).toBeCloseTo(controlShift, 1);
	expect(shift).toBeCloseTo(-60, 1);
});

it("has no sudden drop to zero in direct orbit.move() around deep = 0", () => {
	for (const mode of ["showAll", "closest"] as const) {
		const panAt = (deep: number) => {
			const viewer = openViewer([left, wall]);
			if (mode === "closest") {
				viewer.doubleClick(255, 256);
				for (let i = 0; i < 4; i++) viewer.doubleClick(256, 256);
				expect(viewer.orbit.goal.away).toBeCloseTo(closestOf(room), 4);
			}
			const startX = viewer.orbit.goal.at.x;
			const spot = viewer.camera.position.clone().add(new Vector3(0, 0, -deep));
			viewer.orbit.move(128, 0, spot);
			return viewer.orbit.goal.at.x - startX;
		};
		const neg = panAt(-1e-6);
		const zero = panAt(0);
		const pos = panAt(1e-6);
		expect(Math.abs(pos)).toBeGreaterThan(1e-4);
		expect(pos).toBeCloseTo(zero, 6);
		expect(neg).toBeCloseTo(zero, 6);
	}
});

it("preserves 1:1 close-up right-drag at 0.45 m", () => {
	const viewer = openViewer([left, wall]);
	const center = viewer.bounds.getCenter(new Vector3());
	const factor = (0.45 - center.z) / (viewer.camera.position.z - center.z);
	viewer.wheelZoom(256, 256, [Math.log(factor) * 100]);
	expect(viewer.camera.position.z).toBeCloseTo(0.45);
	expect(viewer.camera.near).toBeLessThan(0.45);

	const caster = new Raycaster();
	caster.setFromCamera({ x: -0.5, y: 0 }, viewer.camera);
	const held = caster.ray.intersectBox(left, new Vector3());
	const start = viewer.screenX(held);
	expect(start).toBeCloseTo(128);

	viewer.rightDrag(128, 256, 256, 256);
	expect(viewer.screenX(held) - start).toBeCloseTo(128, 1);
});

it("keeps an off-center spot on a flat floor under the fingers when pinching close", () => {
	const viewer = openViewer([flatFloor, figure], {
		width: 412,
		height: 840,
		view: { around: 0, up: MathUtils.degToRad(20) },
	});
	viewer.wheelZoom(206, 510, [Math.log(0.02) * 100]);

	const held = viewer.probe.spotAt(90 / 412, 220 / 840);
	expect(held).not.toBeNull();
	const start = viewer.screenPos(held);
	expect(start.x).toBeCloseTo(90, 0);
	expect(start.y).toBeCloseTo(220, 0);

	for (let i = 0; i < 4; i++) viewer.pinch(90, 220, 20, 37);
	const after = viewer.screenPos(held);
	expect(Math.hypot(after.x - start.x, after.y - start.y)).toBeLessThan(1);

	viewer.wheelZoom(90, 220, [-200, -200]);
	const afterExtra = viewer.screenPos(held);
	expect(Math.hypot(afterExtra.x - start.x, afterExtra.y - start.y)).toBeLessThan(1);
});
