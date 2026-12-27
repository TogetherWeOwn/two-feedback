// The poses and movements in a model. One blends into the next.
import { AnimationMixer, InterpolateDiscrete, MathUtils } from "three";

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
	function visit(look, { pose = chosen, count = 8, checkVisibility = false } = {}) {
		const before = actions.map(({ weight, time }) => ({ weight, time }));
		for (const [at, action] of actions.entries()) action.setEffectiveWeight(Number(at === pose));
		const action = actions[pose];
		const moments = new Set([0]);
		if (canMove(pose)) {
			const { duration, tracks } = action.getClip();
			for (let at = 1; at < count; at++) moments.add((at / count) * duration);
			if (checkVisibility) {
				for (const track of tracks) {
					if (!track.name.endsWith(".scale") || track.getInterpolation() !== InterpolateDiscrete)
						continue;
					for (const time of track.times) if (time < duration) moments.add(time);
				}
			}
		}
		for (const time of moments) {
			if (action) action.time = time;
			mixer.update(0);
			scene.updateMatrixWorld(true);
			look();
		}
		for (const [at, { weight, time }] of before.entries()) {
			actions[at].setEffectiveWeight(weight).time = time;
		}
		mixer.update(0);
	}

	// The first pose is there from the start.
	step(BLEND);

	return {
		step,
		visit,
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
