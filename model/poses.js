// The poses and movements in a model. One blends into the next.
import { AnimationMixer, Box3, MathUtils } from "three";

/** Thousandths of a second. */
const BLEND = 280;

export function makePoses(scene, poses) {
	const mixer = new AnimationMixer(scene);
	const actions = poses.map(({ clip }) => mixer.clipAction(clip).setEffectiveWeight(0).play());
	let chosen = 0;
	let isPaused = false;
	const canMove = (at = chosen) => poses[at]?.isStill === false;

	/** Moves everything for one picture, and says whether something moved. */
	function step(since) {
		const isBlending = actions.some(({ weight }, at) => weight !== Number(at === chosen));
		if (!isBlending && (isPaused || !canMove())) return false;
		for (const [at, action] of actions.entries()) {
			const change = at === chosen ? since / BLEND : -since / BLEND;
			action.setEffectiveWeight(MathUtils.clamp(action.weight + change, 0, 1));
			action.paused = isPaused || poses[at].isStill;
		}
		mixer.update(since / 1000);
		return true;
	}

	/** Runs `look` at a few moments of a pose or movement, and puts everything back. */
	function room(look, pose = chosen) {
		const before = actions.map(({ weight, time }) => ({ weight, time }));
		for (const [at, action] of actions.entries()) action.setEffectiveWeight(Number(at === pose));
		const box = new Box3();
		const moments = canMove(pose) ? 8 : 1;
		for (let at = 0; at < moments; at++) {
			const action = actions[pose];
			if (action) action.time = (at / moments) * action.getClip().duration;
			mixer.update(0);
			scene.updateMatrixWorld(true);
			box.union(look());
		}
		for (const [at, { weight, time }] of before.entries()) {
			actions[at].setEffectiveWeight(weight).time = time;
		}
		mixer.update(0);
		return box;
	}

	// The first pose is there from the start.
	step(BLEND);

	return {
		step,
		room,
		canMove: () => canMove(),
		choose(at) {
			chosen = at;
			actions[at].time = 0;
		},
		pause(given) {
			isPaused = given;
		},
	};
}
