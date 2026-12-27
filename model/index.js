// The 3D viewer. It is large, because three.js is in it, so it only loads when someone opens a model.
import { Box3, MathUtils, PerspectiveCamera, Scene, Vector3 } from "three";
import { make, quiet } from "/viewer.js";
import { makeCompare } from "./compare.js";
import { makeLight } from "./light.js";
import { loadModel } from "./load.js";
import { makeLoop, openRenderer } from "./loop.js";
import { makeOrbit, VIEW_ANGLE } from "./orbit.js";
import { choices, makePanel, toggle, viewButtons } from "./panel.js";
import { makePoses } from "./poses.js";
import { makeProbe } from "./probe.js";
import { makeSurface } from "./surface.js";
import { followHands } from "./touch.js";
import { heightInWords } from "./words.ts";

const { degToRad } = MathUtils;

const LIGHTS = ["studio", "daylight", "night"];
const SURFACES = ["finished", "shape", "lines"];
/** The light starts a little to the side, so the shape shows. */
const LIGHT_FROM = -30;
/** Once around in 24 seconds. */
const TURN = (2 * Math.PI) / 24_000;

/** A pose hides a part by shrinking it to almost nothing. A mirrored part has a size below zero. */
function isHidden(node) {
	if (node === null) return false;
	const { x, y, z } = node.scale;
	return Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) < 2e-4 || isHidden(node.parent);
}

/** The box around what these meshes show now. In a very large model it skips some points. */
function measure(meshes, most) {
	const box = new Box3();
	const point = new Vector3();
	meshes = meshes.filter((mesh) => !isHidden(mesh));
	const all = meshes.reduce((sum, { geometry }) => sum + geometry.attributes.position.count, 0);
	const step = Math.ceil(all / most);
	for (const mesh of meshes) {
		if (mesh.isInstancedMesh) {
			mesh.computeBoundingBox();
			box.union(mesh.boundingBox.clone().applyMatrix4(mesh.matrixWorld));
			continue;
		}
		const { count } = mesh.geometry.attributes.position;
		for (let at = 0; at < count; at += step) {
			box.expandByPoint(mesh.getVertexPosition(at, point).applyMatrix4(mesh.matrixWorld));
		}
	}
	return box;
}

/**
 * Opens a model in this element. It throws when that can't be done, and calls `onLost` when the
 * device takes the graphics away later. The signal closes it.
 */
export async function inspect(stage, { src, alt }, { signal, onProgress, onLost }) {
	const canvas = make("canvas", {
		tabIndex: 0,
		role: "application",
		ariaLabel: `${alt}. Arrow keys turn it, plus and minus zoom, 0 goes back to the first view.`,
	});
	const renderer = openRenderer(canvas);
	/** What to clean up in the end. */
	const open = [renderer];
	const life = new AbortController();
	function close() {
		life.abort();
		for (const one of open.splice(0).reverse()) one.dispose();
	}
	signal.addEventListener("abort", close, { once: true });
	const lose = () => {
		close();
		onLost();
	};
	canvas.addEventListener("webglcontextlost", lose, { signal: life.signal });

	try {
		const model = await loadModel(src, signal, onProgress);
		open.push(model);
		signal.throwIfAborted();
		await show(model);
	} catch (error) {
		close();
		throw error;
	}

	async function show(model) {
		const { meshes, parts, looks, view: first } = model;
		const firstSides = { around: degToRad(first.around), up: degToRad(first.up) };
		const scene = new Scene().add(model.scene);
		const camera = new PerspectiveCamera(VIEW_ANGLE);
		const view = make("div", { className: "viewer-stage" }, canvas);
		const poses = makePoses(model.scene, model.poses);
		const surface = makeSurface(renderer, scene, camera, meshes);
		const light = makeLight(renderer, scene);
		const compare = makeCompare(scene);
		const probe = makeProbe(renderer, scene, camera);
		const orbit = makeOrbit(camera, view, probe, () => loop.ask());
		orbit.setBeside(compare.corners);

		let shown = meshes;
		let picked = {};
		let isTurning = false;

		const loop = makeLoop(renderer, view, {
			step(since) {
				const isPosing = poses.step(since);
				if (isPosing) renderer.shadowMap.needsUpdate = true;
				if (isTurning && !hands.isBusy()) orbit.turn(-TURN * since, 0);
				const isGliding = orbit.step(since);
				compare.face(orbit.now);
				return isGliding || isPosing || isTurning;
			},
			paint: surface.draw,
			onShape(aspect) {
				camera.aspect = aspect;
				orbit.refit(0);
			},
		});
		open.push(loop);

		/** Draws a new picture after something changed. */
		const redraw =
			(act) =>
			(...given) => {
				act(...given);
				loop.ask();
			};

		// ---- The buttons ---------------------------------------------------------------------

		const height = make("p", { data: { "aria-live": "polite" } });
		const beside = toggle(
			"",
			redraw((isOn) => {
				compare.show(isOn);
				orbit.showAll();
			}),
		);

		/** Measures what is there to see. Everything else adapts to its size. */
		function focus(most = 100_000) {
			const box = new Box3();
			poses.visit(() => box.union(measure(shown, most)));
			orbit.setBox(box);
			light.fit(box);
			compare.fit(box);
			height.textContent = `${heightInWords(box.max.y - box.min.y)} tall`;
			beside.textContent = compare.isCoin() ? "Next to a coin" : "Next to a person";
		}

		const poseCount = Math.max(model.poses.length, 1);
		/** How much of a box can be seen from its three sides together. */
		const facesOf = ({ x, y, z }) => x * y + y * z + z * x;
		/**
		 * Which poses and movements show these meshes the whole time, and which one to look at them in.
		 * One doesn't count when it hides them, folds them flat, or carries them so far that they are only
		 * a dot.
		 */
		function whereToSee(some) {
			const views = Array.from({ length: poseCount }, (_, pose) => {
				const way = new Box3();
				const sizes = [];
				const look = () => {
					const box = measure(some, 500);
					way.union(box);
					sizes.push(box.getSize(new Vector3()));
				};
				poses.visit(look, { pose, count: 24 });
				const faces = sizes.map(facesOf);
				const reach = way.getSize(new Vector3()).length();
				const isNear = sizes.every((size) => size.length() > reach / 8);
				return { least: Math.min(...faces), most: Math.max(...faces), isNear };
			});
			const best = Math.max(...views.map(({ most }) => most));
			const shows = views.map(({ least, isNear }) => isNear && least > best / 16);
			const still = shows.findIndex((isGood, at) => isGood && model.poses[at]?.isStill);
			const any = shows.indexOf(true);
			return { shows, home: [still, any].find((at) => at >= 0) };
		}

		let posed = 0;
		function takePose(at) {
			posed = at;
			poses.choose(at);
			pause.hidden = !poses.canMove();
		}

		const choosable = [{ name: "Everything", some: meshes }];
		for (const [name, nodes] of parts) {
			const inside = new Set();
			for (const node of nodes) node.traverse((one) => inside.add(one));
			const some = meshes.filter((mesh) => inside.has(mesh));
			const { shows, home } = whereToSee(some);
			if (home !== undefined) choosable.push({ name, some, shows, home });
		}
		function showPart(at) {
			picked = choosable[at];
			shown = picked.some;
			if (picked.shows && !picked.shows[posed]) {
				takePose(picked.home);
				pose.mark(picked.home);
			}
			surface.showOnly(shown);
			focus();
			orbit.showAll(at === 0 ? firstSides : {});
		}
		const part = choices(
			choosable.map(({ name }) => name),
			showPart,
		);

		function reset() {
			if (shown !== meshes) {
				part.mark(0);
				showPart(0);
			} else orbit.showAll(firstSides);
		}

		const pause = toggle("Pause", redraw(poses.pause));
		pause.hidden = !poses.canMove();
		const pose = choices(
			model.poses.map(({ clip }) => clip.name),
			redraw((at) => {
				takePose(at);
				if (!picked.shows || picked.shows[at]) {
					// A crouch is lower than a stand, so the camera follows.
					focus(20_000);
					orbit.refit();
				} else {
					// The chosen part can't be seen for all of it.
					part.mark(0);
					showPart(0);
				}
				if (!pause.hidden) pause.scrollIntoView({ block: "nearest", inline: "nearest" });
			}),
		);
		const moves = model.poses.some(({ isStill }) => !isStill);

		const lookFailed = "This look didn't load. Try it again.";
		let lookAsked = looks.start;
		async function wear(at) {
			lookAsked = at;
			view.dataset.note = "Loading this look";
			const materials = await looks.load(at).catch(() => null);
			if (signal.aborted || lookAsked !== at) return;
			view.dataset.note = materials ? "" : lookFailed;
			if (materials) surface.wear(materials);
			loop.ask();
		}
		const look = choices(looks.names, wear, Math.max(looks.start, 0));

		const lamp = make("input", {
			type: "range",
			min: -180,
			max: 180,
			step: 5,
			value: LIGHT_FROM,
			ariaLabel: "Move the light around the model",
			oninput: redraw(() => light.turn(Number(lamp.value))),
		});
		const firstLight = Math.max(LIGHTS.indexOf(first.light), 0);
		const setLight = (at) => light.choose(LIGHTS[at]);

		function setBack(at) {
			view.classList.toggle("light", at === 1);
			renderer.setClearColor(getComputedStyle(view).backgroundColor);
			compare.color(at === 1 ? "#4a3a30" : "#f6f1ea");
		}

		const hands = followHands(view, stage.closest("dialog"), orbit, probe, {
			signal: life.signal,
			onTouch: () => delete view.dataset.note,
			onReset: reset,
		});

		const panel = makePanel(
			[
				quiet("−", () => hands.zoomBy(1.35), { ariaLabel: "Zoom out" }),
				quiet("+", () => hands.zoomBy(1 / 1.35), { ariaLabel: "Zoom in" }),
				quiet("Reset", reset),
				document.fullscreenEnabled &&
					quiet("Full screen", () => {
						if (document.fullscreenElement) void document.exitFullscreen().catch(console.error);
						else void stage.requestFullscreen().catch(console.error);
					}),
			],
			[
				{
					name: "Pose",
					controls: [...(pose.buttons.length > 1 ? pose.buttons : []), ...(moves ? [pause] : [])],
				},
				{ name: "Look", controls: look.buttons },
				{
					name: "View",
					controls: [
						...viewButtons((sides) => orbit.showAll(sides(orbit.now.around))),
						toggle(
							"Turn by itself",
							redraw((isOn) => {
								isTurning = isOn;
							}),
						),
					],
				},
				{ name: "Parts", controls: choosable.length > 1 ? part.buttons : [] },
				{
					name: "Light",
					controls: [
						...choices(["Studio", "Daylight", "Night"], redraw(setLight), firstLight).buttons,
						lamp,
					],
				},
				{
					name: "Surface",
					controls: choices(
						["Finished", "Shape only", "Lines"],
						redraw((at) => surface.choose(SURFACES[at])),
					).buttons,
				},
				{ name: "Background", controls: choices(["Dark", "Light"], redraw(setBack)).buttons },
				{ name: "Size", controls: [beside, height] },
			],
		);

		// ---- The first picture ---------------------------------------------------------------

		surface.wear(meshes.map(({ material }) => material));
		setLight(firstLight);
		light.turn(LIGHT_FROM);
		focus();
		if (looks.names.length > 0) {
			if (looks.start < 0) await wear(0);
			else if (looks.missingPictures) view.dataset.note = lookFailed;
		}
		await renderer.compileAsync(scene, camera);
		signal.throwIfAborted();
		stage.replaceChildren(view, panel);
		setBack(0);
		orbit.showAll(firstSides, 0);
		loop.start();
		const isTouch = matchMedia("(pointer: coarse)").matches;
		// Safari would draw a frame around it, also for someone who has no keys.
		canvas.focus({ preventScroll: true, ...(isTouch && { focusVisible: false }) });
		view.dataset.note ||= isTouch
			? "Drag, pinch or double tap"
			: "Drag to turn, scroll to zoom, double click to look closely";
	}
}
