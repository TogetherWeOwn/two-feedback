// Where the camera is: what it looks at, from which side, and from how far away.
import { MathUtils, Vector3 } from "three";

const { clamp, degToRad, euclideanModulo, lerp } = MathUtils;

export const VIEW_ANGLE = 30;

/** Straight up or down, there is no telling which way is north. */
const STEEPEST = degToRad(89.9);
const TALL = Math.tan(degToRad(VIEW_ANGLE / 2));
const NEAR = 0.01;
/** Thousandths of a second to catch up with a finger, and to glide to another view. */
const FOLLOW = 45;
const GLIDE = 130;

const staysStill = matchMedia("(prefers-reduced-motion: reduce)");

/** The directions to the camera, to the right and up, as someone at the camera sees them. */
function axesOf({ around, up }) {
	const front = new Vector3().setFromSphericalCoords(1, Math.PI / 2 - up, around);
	const right = new Vector3(Math.cos(around), 0, -Math.sin(around));
	return { front, right, above: new Vector3().crossVectors(front, right) };
}

const cornersOf = ({ min, max }) =>
	[min.x, max.x].flatMap((x) =>
		[min.y, max.y].flatMap((y) => [min.z, max.z].map((z) => new Vector3(x, y, z))),
	);

export function makeOrbit(camera, stage, probe, onMove) {
	/** `goal` is where the camera is going, and `now` is where it is. */
	const goal = { at: new Vector3(), around: 0, up: 0, away: 1 };
	const now = { at: new Vector3(), around: 0, up: 0, away: 1 };
	/** How much further away the camera has to stay, so it doesn't end up inside the model. */
	let extra = 0;
	let box = null;
	let radius = 1;
	const middle = new Vector3();
	/** What else has to be in the picture, such as a person to compare the size with. */
	let beside = () => [];
	let isWhole = true;
	let pace = 0;
	let isChanged = false;

	const closest = () => radius * 0.012;
	const furthest = () => (radius * 2) / TALL / Math.min(camera.aspect, 1);
	const placeOf = ({ at, away, ...sides }) => axesOf(sides).front.multiplyScalar(away).add(at);

	/** How far away everything fits in the picture, seen from one side. */
	function fitFrom(sides) {
		const { front, right, above } = axesOf(sides);
		const [tall, wide] = [TALL * 0.92, TALL * 0.92 * camera.aspect];
		const needs = [...cornersOf(box), ...beside(sides)].map((corner) => {
			const point = corner.sub(middle);
			const across = Math.abs(point.dot(right)) / wide;
			return point.dot(front) + Math.max(across, Math.abs(point.dot(above)) / tall);
		});
		return Math.max(...needs);
	}

	function change(speed) {
		pace = staysStill.matches ? 0 : speed;
		isChanged = true;
		onMove();
	}

	/** Shows all of the model, from the side someone asks for or from this one. */
	function showAll({ around = goal.around, up = goal.up } = {}, speed = GLIDE) {
		// It turns the short way around.
		const turn = euclideanModulo(around - now.around + Math.PI, 2 * Math.PI) - Math.PI;
		goal.around = now.around + turn;
		goal.up = clamp(up, -STEEPEST, STEEPEST);
		goal.at.copy(middle);
		goal.away = fitFrom(goal);
		isWhole = true;
		change(speed);
	}

	/** Says what "all of the model" is. It is less when someone looks at one part. */
	function setBox(given) {
		box = given;
		box.getCenter(middle);
		radius = Math.max(box.getSize(new Vector3()).length() / 2, 1e-4);
	}

	function setBeside(corners) {
		beside = corners;
	}

	/** Takes over from where the camera is, also in the middle of a glide. */
	function stop() {
		goal.at.copy(now.at);
		Object.assign(goal, { around: now.around, up: now.up, away: now.away });
		extra = 0;
	}

	/**
	 * Gets ready to turn. Up close it turns around the spot in the middle of the picture, so what
	 * someone looks at stays in view. From further away it turns around the model.
	 */
	function grab() {
		stop();
		const spot = probe.spotAt(0.5, 0.5);
		const away = spot ? spot.distanceTo(camera.position) : Number.POSITIVE_INFINITY;
		if (isWhole || away > radius * 0.7) return;
		for (const one of [goal, now]) {
			one.at.copy(spot);
			one.away = away;
		}
		// Turning can bring the camera very close to something else.
		goal.away = Math.max(away, closest());
	}

	function turn(across, down) {
		goal.around -= across;
		goal.up = clamp(goal.up + down, -STEEPEST, STEEPEST);
		if (isWhole) goal.away = Math.max(goal.away, fitFrom(goal));
		change(FOLLOW);
	}

	/** The model can't leave the picture. From far away, it comes back to the middle. */
	function stayNear() {
		const loose = clamp((1.6 - goal.away / fitFrom(goal)) / 0.5, 0, 1);
		const near = box.clone();
		for (const corner of [near.min, near.max]) corner.lerpVectors(middle, corner.clone(), loose);
		near.clampPoint(goal.at, goal.at);
	}

	/** Moves the camera sideways, so the spot someone holds stays under their finger. */
	function move(across, down, spot) {
		const { front, right, above } = axesOf(goal);
		const away = Math.max(goal.away, closest());
		const deep = spot ? Math.max(placeOf(goal).sub(spot).dot(front), away * NEAR) : away;
		const step = (2 * deep * TALL) / stage.clientHeight;
		goal.at.addScaledVector(right, -across * step).addScaledVector(above, down * step);
		stayNear();
		isWhole = false;
		change(FOLLOW);
	}

	/** Goes closer to a spot or away from it, while it stays at the same place in the picture. */
	function zoom(factor, spot = goal.at, speed = FOLLOW) {
		goal.away += extra;
		extra = 0;
		const { front } = axesOf(goal);
		const place = placeOf(goal);
		const reach = place.distanceTo(spot);
		const by =
			factor < 1 ? clamp(closest() / reach, factor, 1) : clamp(furthest() / goal.away, 1, factor);
		place.sub(spot).multiplyScalar(by).add(spot);
		goal.away = Math.max(goal.away * by, closest());
		goal.at.copy(place).addScaledVector(front, -goal.away);
		stayNear();
		isWhole = false;
		change(speed);
	}

	/** Goes to a spot to look at it closely. */
	function lookAt(spot) {
		const reach = Math.min(placeOf(now).distanceTo(spot), radius * 2);
		goal.at.copy(spot);
		goal.away = Math.max(reach * 0.35, closest());
		isWhole = false;
		change(GLIDE);
	}

	/** Someone who turns to the other side of a solid thing would end up inside it. */
	function wayOut() {
		let way = 0;
		const { front } = axesOf(goal);
		for (let tries = 0; tries < 4; tries++) {
			const place = placeOf({ ...goal, away: goal.away + way });
			const wall = box.containsPoint(place) && probe.wallBehind(place, front, radius * 4);
			if (!wall) break;
			way += wall + Math.min(goal.away * 0.5, radius * 0.25);
		}
		return way;
	}

	function put() {
		const { at, away } = now;
		camera.position.copy(placeOf(now));
		camera.near = away * NEAR;
		camera.far = away + at.distanceTo(middle) + radius * 8;
		camera.lookAt(at);
		camera.updateProjectionMatrix();
		camera.updateMatrixWorld();
	}

	/** Moves the camera for one picture, and says whether it still has a way to go. */
	function step(since) {
		if (isChanged) extra = isWhole ? 0 : wayOut();
		isChanged = false;
		const part = pace > 0 ? 1 - Math.exp(-since / pace) : 1;
		const away = goal.away + extra;
		const left = Math.max(
			Math.abs(goal.around - now.around),
			Math.abs(goal.up - now.up),
			Math.abs(away / now.away - 1),
			goal.at.distanceTo(now.at) / away,
		);
		const by = left < 2e-4 ? 1 : part;
		now.at.lerp(goal.at, by);
		now.around = lerp(now.around, goal.around, by);
		now.up = lerp(now.up, goal.up, by);
		now.away = lerp(now.away, away, by);
		put();
		return by < 1;
	}

	return {
		goal,
		now,
		step,
		stop,
		grab,
		turn,
		move,
		zoom,
		lookAt,
		showAll,
		setBox,
		setBeside,
		/** After the picture changes shape, all of the model has to fit in it again. */
		refit: (speed) => (isWhole ? showAll({}, speed) : change(FOLLOW)),
	};
}
